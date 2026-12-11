import { describe, expect, it } from "vitest";
import { aiName, modelFromEnv } from "./model";

describe("modelFromEnv", () => {
  it("returns no client without a key, so the assistant is scripted and translation says it needs the key", () => {
    expect(modelFromEnv({})).toBeNull();
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "   " })).toBeNull();
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBeNull();
  });

  it("returns a client when a key is set, with or without a model override (no request is made)", () => {
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "sk-ant-test" })?.turn).toBeTypeOf("function");
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "sk-ant-test", ANTHROPIC_MODEL: " claude-sonnet-5-5 " })?.turn).toBeTypeOf("function");
  });

  it("uses Gemini when only a Google key is set, and Claude when both are", () => {
    expect(modelFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "fictional-google-key" })?.provider).toBe("gemini");
    expect(modelFromEnv({ GEMINI_API_KEY: "fictional-google-key" })?.provider).toBe("gemini");
    expect(modelFromEnv({ ANTHROPIC_API_KEY: " ", GOOGLE_GENERATIVE_AI_API_KEY: "fictional-google-key" })?.provider).toBe("gemini");
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "sk-ant-test", GOOGLE_GENERATIVE_AI_API_KEY: "fictional-google-key" })?.provider).toBe("claude");
    expect(modelFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "  " })).toBeNull();
  });

  it("names the AI for the seller's screens", () => {
    expect(aiName(modelFromEnv({ ANTHROPIC_API_KEY: "sk-ant-test" }))).toBe("Claude");
    expect(aiName(modelFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "k" }))).toBe("Gemini");
    expect(aiName(modelFromEnv({}))).toBeNull();
  });

  it("reads the Gemini model from GEMINI_MODEL, defaulting to a stable Flash model", () => {
    expect(modelFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "k" })?.model).toBe("gemini-3.8-flash");
    expect(modelFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "k", GEMINI_MODEL: " gemini-4-hydrogen " })?.model).toBe("gemini-4-hydrogen");
    expect(modelFromEnv({ ANTHROPIC_API_KEY: "sk-ant-test" })?.model).toBe("claude-opus-5-5");
  });
});
