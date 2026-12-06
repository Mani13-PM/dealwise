import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The assistant setup page's server actions (DW-17) with the session,
 * database and assistant replaced by fakes. The settings rules and the test
 * chat are tested against PGlite in assistant-setup.integration.test.ts;
 * these prove the glue: the seller's session is checked first, the demo
 * merchant scopes every call, a validation error becomes a message on the
 * page, and a failed reply is reported without leaking the error.
 */

const m = vi.hoisted(() => {
  const log: string[] = [];
  return {
    log,
    requireSession: vi.fn(async () => {
      log.push("session");
    }),
    getDemoMerchant: vi.fn(async () => ({ id: "merchant-1" })),
    db: { fake: "db" },
    revalidatePath: vi.fn(),
    model: { fake: "model" } as unknown,
    saveAssistantSettings: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    testChat: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    resetTestChat: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@/server/session", () => ({ requireSession: m.requireSession }));
vi.mock("@/server/db", () => ({ getDb: () => m.db, getDemoMerchant: m.getDemoMerchant }));
vi.mock("@/lib/agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent")>()),
  modelFromEnv: () => m.model,
  rerankerFromEnv: () => null,
  saveAssistantSettings: m.saveAssistantSettings,
  testChat: m.testChat,
  resetTestChat: m.resetTestChat,
}));

const { AssistantSettingsError } = await import("@/lib/agent");
const { ConversationError } = await import("@/lib/conversations");
const actions = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.log.length = 0;
  m.saveAssistantSettings.mockImplementation(async () => {
    m.log.push("save");
    return {};
  });
  m.testChat.mockImplementation(async () => {
    m.log.push("chat");
    return [];
  });
  m.resetTestChat.mockImplementation(async () => {
    m.log.push("reset");
  });
  delete process.env.APP_BASE_URL;
});

describe("DW-17 assistant setup actions", () => {
  it("saves the settings for the demo merchant after checking the session", async () => {
    const state = await actions.saveAssistantAction({ errors: [] }, form({ tone: "formal", firstMessage: "Hi", shopNotes: "Notes", sellerInstructions: "Be brief" }));
    expect(state).toEqual({ errors: [], saved: true });
    expect(m.log).toEqual(["session", "save"]);
    expect(m.saveAssistantSettings).toHaveBeenCalledWith(m.db, "merchant-1", { tone: "formal", firstMessage: "Hi", shopNotes: "Notes", sellerInstructions: "Be brief" });
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/assistant");
  });

  it("shows validation errors, sends missing fields as empty text, and doesn't swallow other errors", async () => {
    m.saveAssistantSettings.mockRejectedValueOnce(new AssistantSettingsError(["Shop notes: at most 2000 characters"]));
    expect(await actions.saveAssistantAction({ errors: [] }, form({ tone: "warm" }))).toEqual({ errors: ["Shop notes: at most 2000 characters"] });
    expect(m.saveAssistantSettings).toHaveBeenCalledWith(m.db, "merchant-1", { tone: "warm", firstMessage: "", shopNotes: "", sellerInstructions: "" });
    expect(m.revalidatePath).not.toHaveBeenCalled();

    m.saveAssistantSettings.mockRejectedValueOnce(new Error("database down"));
    await expect(actions.saveAssistantAction({ errors: [] }, form({ tone: "warm" }))).rejects.toThrow("database down");
  });

  it("refuses everything when the session check fails", async () => {
    m.requireSession.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(actions.sendTestMessageAction({ errors: [] }, form({ text: "Hi" }))).rejects.toThrow("NEXT_REDIRECT");
    m.requireSession.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(actions.resetTestChatAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(m.testChat).not.toHaveBeenCalled();
    expect(m.resetTestChat).not.toHaveBeenCalled();
  });

  it("sends a test message through the assistant with the shop's origin", async () => {
    process.env.APP_BASE_URL = "https://shop.example/some/path";
    expect(await actions.sendTestMessageAction({ errors: [] }, form({ text: "  Anything in blue?  " }))).toEqual({ errors: [] });
    expect(m.log).toEqual(["session", "chat"]);
    expect(m.testChat).toHaveBeenCalledWith({ db: m.db, model: m.model, reranker: null, appOrigin: "https://shop.example" }, "merchant-1", "Anything in blue?");
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/assistant");
  });

  it("asks for a message when it's empty, and reports a failed reply without its details", async () => {
    expect(await actions.sendTestMessageAction({ errors: [] }, form({ text: "   " }))).toEqual({ errors: ["Type a message to try."] });
    expect(m.testChat).not.toHaveBeenCalled();

    m.testChat.mockRejectedValueOnce(new ConversationError("validation", ["text: at most 4000 characters"]));
    expect(await actions.sendTestMessageAction({ errors: [] }, form({ text: "x" }))).toEqual({ errors: ["text: at most 4000 characters"] });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.testChat.mockRejectedValueOnce(new Error("model down: secret detail"));
    expect(await actions.sendTestMessageAction({ errors: [] }, form({ text: "x" }))).toEqual({ errors: ["The assistant couldn't reply just now. Try again."] });
    expect(warn).toHaveBeenCalledWith("[assistant] test chat failed: Error");
    expect(m.testChat).toHaveBeenLastCalledWith(expect.objectContaining({ appOrigin: undefined }), "merchant-1", "x");
    expect(m.revalidatePath).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("resets the test chat", async () => {
    await actions.resetTestChatAction();
    expect(m.log).toEqual(["session", "reset"]);
    expect(m.resetTestChat).toHaveBeenCalledWith(m.db, "merchant-1");
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/assistant");
  });
});
