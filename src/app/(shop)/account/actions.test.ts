import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUYER_COOKIE, BUYER_SESSION_SECONDS, verifyBuyerToken } from "@/lib/buyers";
import { newVisitorId, readVisitorId, signVisitorId, VISITOR_COOKIE, VISITOR_MAX_AGE_SECONDS } from "@/lib/storefront";

/**
 * The buyer account server actions (DW-20) with cookies, the database and
 * the buyer service replaced by fakes. Sign-in rules, rate limits and
 * passwords are tested against PGlite in the buyers tests; these prove the
 * glue: errors become form state, the session and visitor cookies are set as
 * agreed (G1), and "next" can only send the buyer to a shop page.
 */

const SECRET = "account-actions-test-session-secret-0123456789";

const m = vi.hoisted(() => ({
  jar: new Map<string, { value: string; options?: Record<string, unknown> }>(),
  deleted: [] as string[],
  forwardedFor: "203.0.113.7, 10.0.0.1",
  signIn: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  signUp: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  attachBuyerToVisitor: vi.fn<(...args: unknown[]) => Promise<string | null>>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (m.jar.has(name) ? { name, value: m.jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => m.jar.set(name, { value, options }),
    delete: (name: string) => {
      m.deleted.push(name);
      m.jar.delete(name);
    },
  }),
  headers: async () => new Headers({ "x-forwarded-for": m.forwardedFor }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/server/db", () => ({ getDb: () => ({ fake: "db" }), getDemoMerchant: async () => ({ id: "merchant-1" }) }));
vi.mock("@/lib/buyers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/buyers")>()),
  signIn: m.signIn,
  signUp: m.signUp,
  attachBuyerToVisitor: m.attachBuyerToVisitor,
}));

const { BuyerError } = await import("@/lib/buyers");
const actions = await import("./actions");

const ACCOUNT = { id: "00000000-0000-4000-8000-0000000000a1", sessionVersion: 3, customerId: "customer-1" };

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  m.jar.clear();
  m.deleted.length = 0;
  m.signIn.mockReset();
  m.signUp.mockReset();
  m.attachBuyerToVisitor.mockReset().mockResolvedValue(null);
  vi.stubEnv("SESSION_SECRET", SECRET);
});

describe("buyer account actions", () => {
  it("signs in with the first forwarded address, sets the session cookie and keeps the guest chat", async () => {
    const visitor = newVisitorId();
    m.jar.set(VISITOR_COOKIE, { value: signVisitorId(visitor, SECRET) });
    m.signIn.mockResolvedValue(ACCOUNT);

    await expect(actions.signInAction({}, form({ email: "priya.shah@mail.example", password: "fictional-pass", next: "/bag" }))).rejects.toThrow("redirect:/bag");

    expect(m.signIn.mock.calls[0][2]).toEqual({ email: "priya.shah@mail.example", password: "fictional-pass" });
    expect(m.signIn.mock.calls[0][3]).toBe("203.0.113.7");
    const session = m.jar.get(BUYER_COOKIE)!;
    expect(verifyBuyerToken(session.value, SECRET)).toEqual({ accountId: ACCOUNT.id, version: 3 });
    expect(session.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: BUYER_SESSION_SECONDS });
    expect(m.attachBuyerToVisitor).toHaveBeenCalledWith({ fake: "db" }, "merchant-1", visitor, "customer-1");
    expect(readVisitorId(m.jar.get(VISITOR_COOKIE)!.value, SECRET)).toBe(visitor);
  });

  it.each(["/dashboard", "//elsewhere.example", "/\\elsewhere.example", "/api/chat", "https://elsewhere.example"])("never follows next=%j out of the shop", async (next) => {
    m.signIn.mockResolvedValue(ACCOUNT);
    await expect(actions.signInAction({}, form({ email: "priya.shah@mail.example", password: "fictional-pass", next }))).rejects.toThrow("redirect:/account");
  });

  it("returns a sign-in error as form state, keeping the email and setting no cookie", async () => {
    m.signIn.mockRejectedValue(new BuyerError("bad_credentials"));
    const state = await actions.signInAction({}, form({ email: "priya.shah@mail.example", password: "nope" }));
    expect(state).toEqual({ error: "That email and password don't match an account.", email: "priya.shah@mail.example" });
    expect(m.jar.has(BUYER_COOKIE)).toBe(false);
  });

  it("rethrows anything that isn't a buyer error", async () => {
    m.signIn.mockRejectedValue(new Error("database down"));
    await expect(actions.signInAction({}, form({ email: "a@mail.example", password: "x" }))).rejects.toThrow("database down");
  });

  it("signs up, and starts a new chat when the browser's chat belongs to someone else", async () => {
    const fresh = newVisitorId();
    m.signUp.mockResolvedValue(ACCOUNT);
    m.attachBuyerToVisitor.mockResolvedValue(fresh);

    await expect(actions.signUpAction({}, form({ name: "Asha Rao", email: "asha.rao@mail.example", password: "fictional-pass" }))).rejects.toThrow("redirect:/account");

    expect(m.signUp.mock.calls[0][2]).toEqual({ name: "Asha Rao", email: "asha.rao@mail.example", password: "fictional-pass" });
    expect(readVisitorId(m.jar.get(VISITOR_COOKIE)!.value, SECRET)).toBe(fresh);
    expect(m.jar.get(VISITOR_COOKIE)!.options).toMatchObject({ maxAge: VISITOR_MAX_AGE_SECONDS });
  });

  it("returns a sign-up error with the name and email kept", async () => {
    m.signUp.mockRejectedValue(new BuyerError("account_exists"));
    expect(await actions.signUpAction({}, form({ name: "Asha Rao", email: "asha.rao@mail.example", password: "short" }))).toEqual({
      error: "There's already an account for this email. Sign in instead.",
      name: "Asha Rao",
      email: "asha.rao@mail.example",
    });
  });

  it("signs out: drops the session and gives the browser a new visitor id (G1)", async () => {
    const old = newVisitorId();
    m.jar.set(BUYER_COOKIE, { value: "session" });
    m.jar.set(VISITOR_COOKIE, { value: signVisitorId(old, SECRET) });

    await expect(actions.signOutAction()).rejects.toThrow("redirect:/");

    expect(m.deleted).toEqual([BUYER_COOKIE]);
    const fresh = readVisitorId(m.jar.get(VISITOR_COOKIE)!.value, SECRET);
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(old);
  });
});
