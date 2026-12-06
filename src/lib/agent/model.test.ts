import { describe, expect, it } from "vitest";
import { modelFromEnv } from "./model";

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
});
