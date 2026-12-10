import type Anthropic from "@anthropic-ai/sdk";
import { FinishReason, GoogleGenAI, ThinkingLevel, type Content, type GenerateContentParameters, type GenerateContentResponse, type Part } from "@google/genai";
import type { ModelClient, ModelTurnResponse } from "./model";

/**
 * Google Gemini behind the assistant's ModelClient, for a deployment that has
 * a Gemini key and no Claude key. The tool loop, the tools, the reply guard and
 * every rule stay the same: this file only translates the conversation and the
 * tool calls between the Anthropic shapes the loop uses and Gemini's.
 *
 * Gemini 3 and later attach a "thought signature" to a function call and
 * reject the next request (400) unless it comes back on that same part. The
 * loop sends the model's own turn back as Anthropic tool_use blocks, so this
 * client remembers each call's signature by its tool_use id and puts it back.
 * Docs: https://ai.google.dev/gemini-api/docs/generate-content/function-calling
 * and https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures
 */

/** A stable (GA) Flash model; GEMINI_MODEL overrides it. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

/** Google's documented value for a function call the API didn't produce in this session. */
export const SKIP_SIGNATURE = "skip_thought_signature_validator";

/** The one SDK method the client uses; tests pass a fake. */
export interface GeminiModels {
  generateContentStream(params: GenerateContentParameters): Promise<AsyncGenerator<GenerateContentResponse>>;
}

const REFUSALS = new Set<string>([FinishReason.SAFETY, FinishReason.PROHIBITED_CONTENT, FinishReason.BLOCKLIST, FinishReason.SPII, FinishReason.RECITATION]);
/** Calls remembered per client; a reply needs only its own few. */
const REMEMBERED_CALLS = 200;

interface CallMemory {
  name: string;
  /** Gemini's own call id, sent back with the call and its response. */
  geminiId?: string;
  signature?: string;
}

/** A tool result's text, as JSON when it is JSON. */
function resultValue(content: Anthropic.ToolResultBlockParam["content"]): unknown {
  const text = typeof content === "string" ? content : (content ?? []).map((b) => (b.type === "text" ? b.text : "")).join("");
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toContents(messages: Anthropic.MessageParam[], calls: Map<string, CallMemory>): Content[] {
  const names = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_use") names.set(b.id, b.name);
  }
  const contents: Content[] = [];
  for (const m of messages) {
    const role = m.role === "assistant" ? "model" : "user";
    if (typeof m.content === "string") {
      contents.push({ role, parts: [{ text: m.content }] });
      continue;
    }
    const parts: Part[] = [];
    let firstCall = true;
    for (const block of m.content) {
      if (block.type === "text") {
        if (block.text) parts.push({ text: block.text });
      } else if (block.type === "tool_use") {
        const known = calls.get(block.id);
        const part: Part = { functionCall: { ...(known?.geminiId ? { id: known.geminiId } : {}), name: block.name, args: block.input as Record<string, unknown> } };
        // Only the first call of a turn carries the signature (parallel calls).
        if (known?.signature) part.thoughtSignature = known.signature;
        else if (!known && firstCall) part.thoughtSignature = SKIP_SIGNATURE;
        firstCall = false;
        parts.push(part);
      } else if (block.type === "tool_result") {
        const known = calls.get(block.tool_use_id);
        const value = resultValue(block.content);
        parts.push({
          functionResponse: {
            ...(known?.geminiId ? { id: known.geminiId } : {}),
            name: names.get(block.tool_use_id) ?? known?.name ?? "unknown_tool",
            response: block.is_error ? { error: value } : { output: value },
          },
        });
      }
    }
    if (parts.length) contents.push({ role, parts });
  }
  return contents;
}

export function geminiModel(apiKey: string, model: string, injected?: GeminiModels): ModelClient {
  // One retry and a 25 s timeout keep a reply inside the chat route's 60 s limit
  // (the SDK's default is 5 attempts with up to 60 s between them).
  const models: GeminiModels = injected ?? new GoogleGenAI({ apiKey, httpOptions: { timeout: 25_000, retryOptions: { attempts: 2 } } }).models;
  const calls = new Map<string, CallMemory>();
  let counter = 0;

  return {
    provider: "gemini",
    model,
    async turn({ system, messages, tools, onText }): Promise<ModelTurnResponse> {
      const stream = await models.generateContentStream({
        model,
        contents: toContents(messages, calls),
        config: {
          systemInstruction: system,
          ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) }] } : {}),
          maxOutputTokens: 2048,
          // A chat reply needs little deliberation; Gemini 3 models take a thinking level.
          ...(model.startsWith("gemini-3") ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        },
      });

      let text = "";
      const uses: Anthropic.ToolUseBlock[] = [];
      let finish: string | undefined;
      let inputTokens = 0;
      let outputTokens = 0;
      for await (const chunk of stream) {
        const candidate = chunk.candidates?.[0];
        for (const part of candidate?.content?.parts ?? []) {
          if (part.thought) continue;
          if (part.functionCall) {
            const id = `toolu_gemini_${++counter}`;
            calls.set(id, { name: part.functionCall.name ?? "", geminiId: part.functionCall.id, signature: part.thoughtSignature });
            uses.push({ type: "tool_use", id, name: part.functionCall.name ?? "", input: part.functionCall.args ?? {} } as Anthropic.ToolUseBlock);
          } else if (part.text) {
            text += part.text;
            onText?.(part.text);
          }
        }
        if (candidate?.finishReason) finish = candidate.finishReason;
        if (chunk.usageMetadata) {
          inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
          outputTokens = (chunk.usageMetadata.candidatesTokenCount ?? 0) + (chunk.usageMetadata.thoughtsTokenCount ?? 0);
        }
      }
      while (calls.size > REMEMBERED_CALLS) calls.delete(calls.keys().next().value as string);

      const content: Anthropic.ContentBlock[] = [...(text ? [{ type: "text", text, citations: null } as Anthropic.TextBlock] : []), ...uses];
      const stopReason: ModelTurnResponse["stopReason"] = uses.length ? "tool_use" : finish === FinishReason.MAX_TOKENS ? "max_tokens" : finish && REFUSALS.has(finish) ? "refusal" : "end_turn";
      return { content, stopReason, inputTokens, outputTokens };
    },
  };
}
