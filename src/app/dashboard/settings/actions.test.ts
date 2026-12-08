import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Settings page's server actions (DW-15) with the session, database and
 * secrets module replaced by fakes. Encryption, masking and the saved-versus-
 * environment rule are tested against PGlite in secrets.integration.test.ts;
 * these prove the glue: the session is checked first, only known kinds and
 * targets reach the module, a format error becomes a message, and the pasted
 * key never comes back in the state.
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
    saveSecret: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    deleteSecret: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    testConnection: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@/server/session", () => ({ requireSession: m.requireSession }));
vi.mock("@/server/db", () => ({ getDb: () => m.db, getDemoMerchant: m.getDemoMerchant }));
vi.mock("@/lib/settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/settings")>()),
  saveSecret: m.saveSecret,
  deleteSecret: m.deleteSecret,
  testConnection: m.testConnection,
}));

const { SecretError, TEST_KEYS_ONLY } = await import("@/lib/settings");
const actions = await import("./actions");

const KEY = `sk_test_${"Fict10nal".repeat(4)}`;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.log.length = 0;
  m.saveSecret.mockImplementation(async () => {
    m.log.push("save");
    return { last4: "onal" };
  });
  m.deleteSecret.mockImplementation(async () => {
    m.log.push("delete");
    return true;
  });
  m.testConnection.mockImplementation(async () => {
    m.log.push("test");
    return { ok: true, message: "Connected to a Stripe sandbox account in IN." };
  });
});

describe("DW-15 settings actions", () => {
  it("saves a key for the demo shop after checking the session, and never returns it", async () => {
    const state = await actions.saveKeyAction({ errors: [] }, form({ kind: "stripe_secret_key", value: KEY }));
    expect(state).toEqual({ errors: [], saved: true });
    expect(JSON.stringify(state)).not.toContain(KEY);
    expect(m.log).toEqual(["session", "save"]);
    expect(m.saveSecret).toHaveBeenCalledWith(m.db, "merchant-1", "stripe_secret_key", KEY);
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/settings");
  });

  it("shows format errors, refuses unknown kinds, and doesn't swallow other errors", async () => {
    m.saveSecret.mockRejectedValueOnce(new SecretError([TEST_KEYS_ONLY]));
    expect(await actions.saveKeyAction({ errors: [] }, form({ kind: "stripe_secret_key", value: "sk_live_x" }))).toEqual({ errors: [TEST_KEYS_ONLY] });
    expect(m.revalidatePath).not.toHaveBeenCalled();

    expect(await actions.saveKeyAction({ errors: [] }, form({ kind: "anthropic_api_key", value: "x" }))).toEqual({ errors: ["Unknown key type."] });
    expect(m.saveSecret).toHaveBeenCalledTimes(1);

    m.saveSecret.mockRejectedValueOnce(new Error("database down"));
    await expect(actions.saveKeyAction({ errors: [] }, form({ kind: "whatsapp_verify_token", value: "fictional-verify-token" }))).rejects.toThrow("database down");
  });

  it("removes a saved key, ignoring unknown kinds", async () => {
    await actions.removeKeyAction(form({ kind: "whatsapp_app_secret" }));
    expect(m.log).toEqual(["session", "delete"]);
    expect(m.deleteSecret).toHaveBeenCalledWith(m.db, "merchant-1", "whatsapp_app_secret");
    await actions.removeKeyAction(form({ kind: "../../etc" }));
    expect(m.deleteSecret).toHaveBeenCalledTimes(1);
    expect(m.revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("tests a known connection only", async () => {
    expect(await actions.testConnectionAction({}, form({ target: "stripe" }))).toEqual({ result: { ok: true, message: "Connected to a Stripe sandbox account in IN." } });
    expect(m.log).toEqual(["session", "test"]);
    expect(m.testConnection).toHaveBeenCalledWith(m.db, "merchant-1", "stripe");
    expect(await actions.testConnectionAction({}, form({ target: "anthropic" }))).toEqual({ result: { ok: false, message: "Unknown connection." } });
    expect(m.testConnection).toHaveBeenCalledTimes(1);
  });

  it("refuses everything when the session check fails", async () => {
    for (const run of [
      () => actions.saveKeyAction({ errors: [] }, form({ kind: "stripe_secret_key", value: KEY })),
      () => actions.removeKeyAction(form({ kind: "stripe_secret_key" })),
      () => actions.testConnectionAction({}, form({ target: "stripe" })),
    ]) {
      m.requireSession.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
      await expect(run()).rejects.toThrow("NEXT_REDIRECT");
    }
    expect(m.saveSecret).not.toHaveBeenCalled();
    expect(m.deleteSecret).not.toHaveBeenCalled();
    expect(m.testConnection).not.toHaveBeenCalled();
  });
});
