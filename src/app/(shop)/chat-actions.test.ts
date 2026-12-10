import { beforeEach, describe, expect, it, vi } from "vitest";
import { newVisitorId, readVisitorId, signVisitorId, VISITOR_COOKIE, VISITOR_MAX_AGE_SECONDS } from "@/lib/storefront";

/**
 * "Start a new chat" in the shop's chat widget. It gives the browser a new
 * visitor id, the same way signing out does (G1), so the next message opens a
 * new conversation and a refresh no longer brings the old one back. The old
 * conversation stays in the seller's inbox untouched.
 */

const SECRET = "chat-actions-test-session-secret-0123456789";

const m = vi.hoisted(() => ({
  set: vi.fn(),
  current: undefined as string | undefined,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "dw_visitor" && m.current ? { name, value: m.current } : undefined),
    set: m.set,
  }),
}));

const { startNewChatAction } = await import("./chat-actions");

beforeEach(() => {
  m.set.mockReset();
  m.current = undefined;
  vi.stubEnv("SESSION_SECRET", SECRET);
});

describe("start a new chat", () => {
  it("replaces the visitor cookie with a new signed visitor id", async () => {
    const old = newVisitorId();
    m.current = signVisitorId(old, SECRET);

    await startNewChatAction();

    expect(m.set).toHaveBeenCalledTimes(1);
    const [name, value, options] = m.set.mock.calls[0];
    expect(name).toBe(VISITOR_COOKIE);
    const fresh = readVisitorId(value, SECRET);
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(old);
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: VISITOR_MAX_AGE_SECONDS });
  });

  it("works for a browser that has no chat yet", async () => {
    await startNewChatAction();
    expect(readVisitorId(m.set.mock.calls[0][1], SECRET)).toBeTruthy();
  });

  it("refuses to run without a session secret", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    await expect(startNewChatAction()).rejects.toThrow();
    expect(m.set).not.toHaveBeenCalled();
  });
});
