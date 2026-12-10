import type Anthropic from "@anthropic-ai/sdk";
import { FinishReason, type GenerateContentParameters, type GenerateContentResponse, type Part } from "@google/genai";
import { describe, expect, it } from "vitest";
import { DEFAULT_GEMINI_MODEL, geminiModel, SKIP_SIGNATURE, type GeminiModels } from "./gemini";

/**
 * The Gemini adapter behind the assistant's ModelClient. A fake stands in for
 * the SDK's `models.generateContentStream`, so these run without the network:
 * they check what is sent to Gemini and how its answer comes back in the shape
 * the tool loop already uses.
 */

interface Chunk {
  parts?: Part[];
  finishReason?: FinishReason;
  usage?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

function fakeGemini(turns: Chunk[][]) {
  const requests: GenerateContentParameters[] = [];
  let i = 0;
  const models: GeminiModels = {
    async generateContentStream(params) {
      requests.push(structuredClone(params));
      const chunks = turns[Math.min(i++, turns.length - 1)];
      return (async function* () {
        for (const c of chunks) {
          yield {
            candidates: [{ content: { role: "model", parts: c.parts ?? [] }, finishReason: c.finishReason }],
            usageMetadata: c.usage,
          } as unknown as GenerateContentResponse;
        }
      })();
    },
  };
  return { models, requests };
}

const TOOLS: Anthropic.Tool[] = [
  { name: "search_products", description: "Search the catalogue", input_schema: { type: "object", properties: { size: { type: "string" } }, required: [] } },
  { name: "get_product", description: "One product", input_schema: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"] } },
];

const user = (text: string): Anthropic.MessageParam => ({ role: "user", content: text });

describe("Gemini model client", () => {
  it("sends the system prompt, the tools as JSON-schema declarations and the conversation", async () => {
    const { models, requests } = fakeGemini([[{ parts: [{ text: "Hello!" }], finishReason: FinishReason.STOP }]]);
    await geminiModel("key", "gemini-3.8-flash", models).turn({
      system: "You are the shop's assistant.",
      messages: [user("Hi"), { role: "assistant", content: "Hello! How can I help?" }, user("A wedding outfit")],
      tools: TOOLS,
    });

    const [req] = requests;
    expect(req.model).toBe("gemini-3.8-flash");
    expect(req.config?.systemInstruction).toBe("You are the shop's assistant.");
    expect(req.config?.maxOutputTokens).toBe(2048);
    expect(req.config?.tools).toEqual([
      {
        functionDeclarations: [
          { name: "search_products", description: "Search the catalogue", parametersJsonSchema: TOOLS[0].input_schema },
          { name: "get_product", description: "One product", parametersJsonSchema: TOOLS[1].input_schema },
        ],
      },
    ]);
    expect(req.contents).toEqual([
      { role: "user", parts: [{ text: "Hi" }] },
      { role: "model", parts: [{ text: "Hello! How can I help?" }] },
      { role: "user", parts: [{ text: "A wedding outfit" }] },
    ]);
  });

  it("asks Gemini 3 models to think little, for a quick chat reply, and leaves other models alone", async () => {
    const three = fakeGemini([[{ parts: [{ text: "ok" }] }]]);
    await geminiModel("key", "gemini-3.8-flash", three.models).turn({ system: "s", messages: [user("Hi")], tools: [] });
    expect(three.requests[0].config?.thinkingConfig).toEqual({ thinkingLevel: "LOW" });

    const other = fakeGemini([[{ parts: [{ text: "ok" }] }]]);
    await geminiModel("key", "gemini-4-hydrogen", other.models).turn({ system: "s", messages: [user("Hi")], tools: [] });
    expect(other.requests[0].config?.thinkingConfig).toBeUndefined();
  });

  it("streams text as it arrives and returns it with the token counts", async () => {
    const { models } = fakeGemini([
      [
        { parts: [{ text: "Here are " }] },
        { parts: [{ text: "three outfits." }], finishReason: FinishReason.STOP, usage: { promptTokenCount: 120, candidatesTokenCount: 15, thoughtsTokenCount: 5 } },
      ],
    ]);
    const deltas: string[] = [];
    const res = await geminiModel("key", "gemini-3.8-flash", models).turn({ system: "s", messages: [user("Hi")], tools: TOOLS, onText: (d) => deltas.push(d) });

    expect(deltas).toEqual(["Here are ", "three outfits."]);
    expect(res.content).toEqual([{ type: "text", text: "Here are three outfits.", citations: null }]);
    expect(res.stopReason).toBe("end_turn");
    expect(res.inputTokens).toBe(120);
    expect(res.outputTokens).toBe(20);
  });

  it("never shows the model's thought summaries to the buyer", async () => {
    const { models } = fakeGemini([[{ parts: [{ text: "Let me think about sizes…", thought: true }, { text: "Which size?" }] }]]);
    const deltas: string[] = [];
    const res = await geminiModel("key", "gemini-3.8-flash", models).turn({ system: "s", messages: [user("Hi")], tools: [], onText: (d) => deltas.push(d) });
    expect(deltas).toEqual(["Which size?"]);
    expect(res.content).toEqual([{ type: "text", text: "Which size?", citations: null }]);
  });

  it("returns function calls as tool uses, and sends them back with their thought signature and the results", async () => {
    const { models, requests } = fakeGemini([
      [{ parts: [{ functionCall: { id: "fc-1", name: "get_product", args: { sku: "LG-130" } }, thoughtSignature: "sig-A" }], finishReason: FinishReason.STOP }],
      [{ parts: [{ text: "LG-130 is $210." }], finishReason: FinishReason.STOP }],
    ]);
    const client = geminiModel("key", "gemini-3.8-flash", models);

    const first = await client.turn({ system: "s", messages: [user("Tell me about LG-130")], tools: TOOLS });
    expect(first.stopReason).toBe("tool_use");
    const use = first.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")!;
    expect(use).toMatchObject({ type: "tool_use", name: "get_product", input: { sku: "LG-130" } });

    // The tool loop sends the model's own turn back, then the result.
    await client.turn({
      system: "s",
      tools: TOOLS,
      messages: [
        user("Tell me about LG-130"),
        { role: "assistant", content: first.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: use.id, content: JSON.stringify({ found: true, price: "$210.00" }) }] },
      ],
    });
    expect(requests[1].contents).toEqual([
      { role: "user", parts: [{ text: "Tell me about LG-130" }] },
      { role: "model", parts: [{ functionCall: { id: "fc-1", name: "get_product", args: { sku: "LG-130" } }, thoughtSignature: "sig-A" }] },
      { role: "user", parts: [{ functionResponse: { id: "fc-1", name: "get_product", response: { output: { found: true, price: "$210.00" } } } }] },
    ]);
  });

  it("keeps the signature only on the first of parallel calls, as Gemini sent it, and reports tool errors as errors", async () => {
    const { models, requests } = fakeGemini([
      [
        {
          parts: [
            { functionCall: { id: "a", name: "get_product", args: { sku: "LG-130" } }, thoughtSignature: "sig-P" },
            { functionCall: { id: "b", name: "get_product", args: { sku: "ZZ-999" } } },
          ],
        },
      ],
      [{ parts: [{ text: "done" }] }],
    ]);
    const client = geminiModel("key", "gemini-3.8-flash", models);
    const first = await client.turn({ system: "s", messages: [user("Compare")], tools: TOOLS });
    const uses = first.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    expect(uses).toHaveLength(2);

    await client.turn({
      system: "s",
      tools: TOOLS,
      messages: [
        user("Compare"),
        { role: "assistant", content: first.content },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: uses[0].id, content: JSON.stringify({ found: true }) },
            { type: "tool_result", tool_use_id: uses[1].id, is_error: true, content: "Unknown product" },
          ],
        },
      ],
    });
    const [, model, results] = requests[1].contents as { role: string; parts: Part[] }[];
    expect(model.parts.map((p) => p.thoughtSignature)).toEqual(["sig-P", undefined]);
    expect(results.parts.map((p) => p.functionResponse?.response)).toEqual([{ output: { found: true } }, { error: "Unknown product" }]);
  });

  it("marks a function call it didn't receive itself, so Gemini doesn't reject the history", async () => {
    const { models, requests } = fakeGemini([[{ parts: [{ text: "ok" }] }]]);
    await geminiModel("key", "gemini-3.8-flash", models).turn({
      system: "s",
      tools: TOOLS,
      messages: [
        user("Hi"),
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_elsewhere", name: "get_product", input: { sku: "LG-130" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_elsewhere", content: "{}" }] },
      ],
    });
    const [, model, results] = requests[0].contents as { role: string; parts: Part[] }[];
    expect(model.parts[0]).toEqual({ functionCall: { name: "get_product", args: { sku: "LG-130" } }, thoughtSignature: SKIP_SIGNATURE });
    expect(results.parts[0].functionResponse).toEqual({ name: "get_product", response: { output: {} } });
  });

  it.each([
    [FinishReason.MAX_TOKENS, "max_tokens"],
    [FinishReason.SAFETY, "refusal"],
    [FinishReason.PROHIBITED_CONTENT, "refusal"],
    [FinishReason.BLOCKLIST, "refusal"],
    [FinishReason.SPII, "refusal"],
    [FinishReason.RECITATION, "refusal"],
    [FinishReason.MALFORMED_FUNCTION_CALL, "end_turn"],
  ])("maps finish reason %s to %s", async (finishReason, stopReason) => {
    const { models } = fakeGemini([[{ parts: [{ text: "partial" }], finishReason }]]);
    const res = await geminiModel("key", "gemini-3.8-flash", models).turn({ system: "s", messages: [user("Hi")], tools: [] });
    expect(res.stopReason).toBe(stopReason);
  });

  it("passes Gemini's errors on, so the assistant answers with its safe message", async () => {
    const models: GeminiModels = {
      generateContentStream: async () => {
        throw new Error("400 INVALID_ARGUMENT");
      },
    };
    await expect(geminiModel("key", "gemini-3.8-flash", models).turn({ system: "s", messages: [user("Hi")], tools: [] })).rejects.toThrow("400");
  });

  it("uses a stable Flash model by default", () => {
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.8-flash");
  });
});
