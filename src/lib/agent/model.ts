import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_GEMINI_MODEL, geminiModel } from "./gemini";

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
  /** Which AI answers; absent on test fakes. */
  readonly provider?: "claude" | "gemini";
  readonly model?: string;
  turn(request: ModelTurnRequest): Promise<ModelTurnResponse>;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * The AI for this deployment: Claude when ANTHROPIC_API_KEY is set, otherwise
 * Gemini when GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) is set,
 * otherwise null and the app runs in scripted mode.
 */
export function modelFromEnv(env: Record<string, string | undefined> = process.env): ModelClient | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (apiKey) return anthropicModel(apiKey, env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL);
  const googleKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || env.GEMINI_API_KEY?.trim();
  if (googleKey) return geminiModel(googleKey, env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL);
  return null;
}

/** The AI's name for the seller's screens, or null in scripted mode. */
export function aiName(client: ModelClient | null): "Claude" | "Gemini" | null {
  if (!client) return null;
  return client.provider === "gemini" ? "Gemini" : "Claude";
}

export function anthropicModel(apiKey: string, model: string): ModelClient {
  const client = new Anthropic({ apiKey, timeout: 25_000, maxRetries: 1 });
  return {
    provider: "claude",
    model,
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
