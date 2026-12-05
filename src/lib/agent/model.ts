import Anthropic from "@anthropic-ai/sdk";

/**
 * The one place that talks to Claude. Tests pass a fake ModelClient, so the
 * tool loop, guardrails and database effects are tested without the network.
 */

export interface ModelTurnRequest {
  system: string;
  messages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
  /** Called with each piece of text as it streams. */
  onText?: (delta: string) => void;
}

export interface ModelTurnResponse {
  content: Anthropic.ContentBlock[];
  stopReason: Anthropic.Message["stop_reason"];
  inputTokens: number;
  outputTokens: number;
}

export interface ModelClient {
  turn(request: ModelTurnRequest): Promise<ModelTurnResponse>;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Returns a Claude client, or null when no key is set (the app then runs in scripted mode). */
export function modelFromEnv(env: Record<string, string | undefined> = process.env): ModelClient | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  return anthropicModel(apiKey, env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL);
}

export function anthropicModel(apiKey: string, model: string): ModelClient {
  const client = new Anthropic({ apiKey, timeout: 25_000, maxRetries: 1 });
  return {
    async turn({ system, messages, tools, onText }) {
      const stream = client.messages.stream({
        model,
        max_tokens: 2048,
        system,
        messages,
        tools,
        // A chat reply needs little deliberation; low effort keeps it quick.
        output_config: { effort: "low" },
      });
      if (onText) stream.on("text", onText);
      const message = await stream.finalMessage();
      return {
        content: message.content,
        stopReason: message.stop_reason,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      };
    },
  };
}
