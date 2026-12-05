import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findCustomerByVerifiedIdentity } from "@/lib/crm";
import type { DbHandle } from "@/lib/db/client";
import { buyerAccounts, conversations, customers } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { handleChatMessages, handleChatPost, newVisitorId, readVisitorId, signVisitorId, VISITOR_COOKIE, type ChatContext, type ChatEvent, type ChatMessage } from "@/lib/storefront";
import { createTestDb } from "@/test/db";
import {
  attachBuyerToVisitor,
  BUYER_COOKIE,
  BuyerError,
  buyerCookieHeader,
  clearBuyerCookieHeader,
  hashPassword,
  readBuyerSession,
  seedDemoBuyers,
  SIGN_IN_LIMIT,
  signBuyerToken,
  signIn,
  signUp,
  verifyPassword,
} from "./index";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const ORIGIN = "https://shop.example";
const DEMO_PASSWORD = "demo-buyer-password-1";

let handle: DbHandle;
let merchantId: string;
let ctx: ChatContext;
let ipCounter = 0;
/** A fresh client IP per test, so rate limits from one test don't leak into another. */
const freshIp = () => `203.0.113.${++ipCounter}`;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  await seedDemoBuyers(handle.db, merchantId, DEMO_PASSWORD);
  ctx = { db: handle.db, merchantId, model: null, secret: SECRET, appOrigin: ORIGIN };
});
afterAll(async () => handle.close());

/** A browser holding a visitor cookie and, once signed in, a buyer cookie. */
function browser() {
  const jar: Record<string, string> = {};
  const remember = (res: Response) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, ...value] = pair.split("=");
      jar[name] = value.join("=");
    }
  };
  const headers = (extra: Record<string, string> = {}) => {
    const cookie = Object.entries(jar)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    return { ...(cookie ? { cookie } : {}), ...extra };
  };
  return {
    jar,
    async say(text: string) {
      const res = await handleChatPost(
        new Request(`${ORIGIN}/api/chat`, { method: "POST", headers: headers({ origin: ORIGIN, "content-type": "application/json" }), body: JSON.stringify({ text }) }),
        ctx,
      );
      remember(res);
      const events = (await res.text())
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as ChatEvent);
      const reply = events.find((e) => e.type === "reply");
      return reply?.type === "reply" ? (reply.message?.text ?? "") : "";
    },
    async messages(): Promise<ChatMessage[]> {
      const res = await handleChatMessages(new Request(`${ORIGIN}/api/chat/messages`, { headers: headers() }), ctx);
      remember(res);
      return ((await res.json()) as { messages: ChatMessage[] }).messages;
    },
    /** What the sign-in action does: buyer cookie, plus a new visitor id when the old chat belongs to someone else. */
    async signInAs(account: { id: string; customerId: string; sessionVersion: number }) {
      jar[BUYER_COOKIE] = signBuyerToken({ accountId: account.id, version: account.sessionVersion }, SECRET);
      const visitor = readVisitorId(jar[VISITOR_COOKIE], SECRET);
      const next = await attachBuyerToVisitor(handle.db, merchantId, visitor, account.customerId);
      if (next) jar[VISITOR_COOKIE] = signVisitorId(next, SECRET);
    },
    /** What the sign-out action does (G1). */
    signOut() {
      delete jar[BUYER_COOKIE];
      jar[VISITOR_COOKIE] = signVisitorId(newVisitorId(), SECRET);
    },
  };
}

const email = (name: string) => `${name}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@mail.example`;

describe("DW-20 passwords", () => {
  it("hashes with scrypt and a random salt, and verifies only the right password", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("correct horse batterY", a)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
  });
});

describe("DW-20 sign up, sign in, sign out", () => {
  it("signs up, then signs in with the same email in any case; the cookie is HttpOnly, Secure and SameSite=Lax", async () => {
    const address = email("nina");
    const account = await signUp(handle.db, merchantId, { name: "Nina Rao", email: address.toUpperCase(), password: "a long enough password" });
    expect(account.email).toBe(address);
    const customer = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: address });
    expect(customer?.id).toBe(account.customerId);
    expect(customer?.name).toBe("Nina Rao");

    const signedIn = await signIn(handle.db, merchantId, { email: ` ${address} `, password: "a long enough password" }, freshIp());
    expect(signedIn.id).toBe(account.id);

    const token = signBuyerToken({ accountId: account.id, version: account.sessionVersion }, SECRET);
    const session = await readBuyerSession(handle.db, merchantId, token, SECRET);
    expect(session).toMatchObject({ accountId: account.id, customerId: account.customerId, name: "Nina Rao", email: address });

    const cookie = buyerCookieHeader(token, true);
    expect(cookie).toMatch(new RegExp(`^${BUYER_COOKIE}=`));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(clearBuyerCookieHeader(true)).toMatch(/Max-Age=0/);
  });

  it("refuses a second account for the same email, a short password and a bad email", async () => {
    const address = email("dup");
    await signUp(handle.db, merchantId, { name: "Dup", email: address, password: "a long enough password" });
    await expect(signUp(handle.db, merchantId, { name: "Dup", email: address, password: "a long enough password" })).rejects.toMatchObject({ code: "account_exists" });
    await expect(signUp(handle.db, merchantId, { name: "X", email: email("short"), password: "short" })).rejects.toMatchObject({ code: "weak_password" });
    await expect(signUp(handle.db, merchantId, { name: "X", email: "not-an-email", password: "a long enough password" })).rejects.toMatchObject({ code: "invalid_email" });
    await expect(signUp(handle.db, merchantId, { name: "", email: email("noname"), password: "a long enough password" })).rejects.toMatchObject({ code: "invalid_name" });
  });

  it("gives the same error for a wrong password and an unknown email, in similar time", async () => {
    const address = email("timing");
    await signUp(handle.db, merchantId, { name: "Timing", email: address, password: "a long enough password" });
    const attempt = async (input: { email: string; password: string }) => {
      const started = performance.now();
      const error = await signIn(handle.db, merchantId, input, freshIp()).catch((e: unknown) => e);
      return { error, ms: performance.now() - started };
    };
    const wrong = await attempt({ email: address, password: "the wrong password" });
    const unknown = await attempt({ email: email("nobody"), password: "the wrong password" });
    expect(wrong.error).toBeInstanceOf(BuyerError);
    expect(unknown.error).toBeInstanceOf(BuyerError);
    expect((wrong.error as BuyerError).code).toBe("bad_credentials");
    expect((unknown.error as BuyerError).code).toBe("bad_credentials");
    expect((unknown.error as BuyerError).message).toBe((wrong.error as BuyerError).message);
    // Both paths run scrypt, so an unknown email isn't noticeably faster.
    expect(unknown.ms).toBeGreaterThan(wrong.ms * 0.3);
  });

  it(`refuses attempt ${SIGN_IN_LIMIT.count + 1} within 15 minutes, even with the right password`, async () => {
    const address = email("limit");
    await signUp(handle.db, merchantId, { name: "Limit", email: address, password: "a long enough password" });
    const ip = freshIp();
    for (let i = 0; i < SIGN_IN_LIMIT.count; i++) {
      await expect(signIn(handle.db, merchantId, { email: address, password: "wrong password!!" }, ip)).rejects.toMatchObject({ code: "bad_credentials" });
    }
    await expect(signIn(handle.db, merchantId, { email: address, password: "a long enough password" }, ip)).rejects.toMatchObject({ code: "too_many_attempts" });
    // Another network is not affected.
    await expect(signIn(handle.db, merchantId, { email: address, password: "a long enough password" }, freshIp())).resolves.toMatchObject({ email: address });
  });
});

describe("DW-20 attaching a buyer to a browser's chat", () => {
  it("does nothing without a visitor id or a chat, and keeps a buyer's own chat on the same visitor id", async () => {
    const account = await signUp(handle.db, merchantId, { name: "Ira", email: email("ira"), password: "a long enough password" });
    expect(await attachBuyerToVisitor(handle.db, merchantId, null, account.customerId)).toBeNull();
    expect(await attachBuyerToVisitor(handle.db, merchantId, newVisitorId(), account.customerId)).toBeNull();

    const visitor = newVisitorId();
    const [conversation] = await handle.db.insert(conversations).values({ merchantId, channel: "web", externalId: visitor }).returning();
    // First sign-in links the guest chat; signing in again on the same browser keeps it.
    expect(await attachBuyerToVisitor(handle.db, merchantId, visitor, account.customerId)).toBeNull();
    expect((await handle.db.select().from(conversations).where(eq(conversations.id, conversation.id)))[0].customerId).toBe(account.customerId);
    expect(await attachBuyerToVisitor(handle.db, merchantId, visitor, account.customerId)).toBeNull();
  });
});

describe("DW-20 sessions", () => {
  it("treats a tampered, foreign, expired or revoked cookie as a guest", async () => {
    const account = await signUp(handle.db, merchantId, { name: "Sam", email: email("sam"), password: "a long enough password" });
    const token = signBuyerToken({ accountId: account.id, version: account.sessionVersion }, SECRET);
    expect(await readBuyerSession(handle.db, merchantId, token, SECRET)).not.toBeNull();

    const [body, sig] = token.split(".");
    expect(await readBuyerSession(handle.db, merchantId, `${body}.${sig.slice(0, -2)}xx`, SECRET)).toBeNull();
    expect(await readBuyerSession(handle.db, merchantId, token, "another-secret-that-is-at-least-32-chars")).toBeNull();
    expect(await readBuyerSession(handle.db, merchantId, undefined, SECRET)).toBeNull();
    const expired = signBuyerToken({ accountId: account.id, version: account.sessionVersion }, SECRET, Math.floor(Date.now() / 1000) - 31 * 24 * 3600);
    expect(await readBuyerSession(handle.db, merchantId, expired, SECRET)).toBeNull();

    // Bumping the version signs the account out everywhere.
    await handle.db.update(buyerAccounts).set({ sessionVersion: account.sessionVersion + 1 }).where(eq(buyerAccounts.id, account.id));
    expect(await readBuyerSession(handle.db, merchantId, token, SECRET)).toBeNull();
  });
});

describe("DW-20 identity in chat", () => {
  it("sign-up with an existing customer's email gets a fresh record, and chat shows none of that customer's history", async () => {
    const priya = (await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "priya.shah@mail.example" }))!;
    // Priya's own demo account was seeded, so use another seeded customer without one: drop it first.
    const aisha = (await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "aisha.khan@mail.example" }))!;
    await handle.db.delete(buyerAccounts).where(eq(buyerAccounts.customerId, aisha.id));

    const impostor = await signUp(handle.db, merchantId, { name: "Pat", email: "Aisha.Khan@mail.example", password: "a long enough password" });
    expect(impostor.customerId).not.toBe(aisha.id);
    expect(impostor.customerId).not.toBe(priya.id);
    const [fresh] = await handle.db.select().from(customers).where(eq(customers.id, impostor.customerId));
    expect(fresh.email).toBeNull();
    expect(fresh.type).toBe("new");
    // The real customer record is untouched and still found by its email.
    expect((await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "aisha.khan@mail.example" }))?.id).toBe(aisha.id);

    const b = browser();
    await b.signInAs(impostor);
    const reply = await b.say("What size am I and what was my last order?");
    expect(reply).not.toContain("Aisha");
    expect(reply).not.toMatch(/last order was/i);
  });

  it("a signed-in demo buyer is greeted by name and the assistant uses her saved size", async () => {
    const account = await signIn(handle.db, merchantId, { email: "priya.shah@mail.example", password: DEMO_PASSWORD }, freshIp());
    const b = browser();
    await b.say("Hi"); // a guest chat first, then sign in: the same chat is linked
    await b.signInAs(account);
    const reply = await b.say("What's my size?");
    expect(reply).toContain("Priya");
    expect(reply).toContain("M");
    expect((await b.messages()).length).toBe(4);
  });

  it("a name or email typed in chat by a guest links nothing", async () => {
    const b = browser();
    const reply = await b.say("I'm Priya Shah, priya.shah@mail.example. What's my size and my last order?");
    expect(reply).not.toContain("Priya");
    expect(reply).toMatch(/signed in/i);
  });

  it("sign-out rotates the visitor cookie; the old chat isn't visible any more, even with the old cookie", async () => {
    const account = await signIn(handle.db, merchantId, { email: "priya.shah@mail.example", password: DEMO_PASSWORD }, freshIp());
    const b = browser();
    await b.signInAs(account);
    await b.say("Something for a sangeet");
    const oldVisitor = b.jar[VISITOR_COOKIE];
    expect((await b.messages()).length).toBeGreaterThan(0);

    b.signOut();
    expect(b.jar[VISITOR_COOKIE]).not.toBe(oldVisitor);
    expect(await b.messages()).toEqual([]);

    // Someone who kept the old visitor cookie but isn't signed in as Priya sees nothing either.
    const thief = browser();
    thief.jar[VISITOR_COOKIE] = oldVisitor;
    expect(await thief.messages()).toEqual([]);
    const reply = await thief.say("What was my last order?");
    expect(reply).not.toContain("Priya");
    expect(thief.jar[VISITOR_COOKIE]).not.toBe(oldVisitor);
  });

  it("signing in as someone else on a browser whose chat belongs to another buyer starts a new chat", async () => {
    const priya = await signIn(handle.db, merchantId, { email: "priya.shah@mail.example", password: DEMO_PASSWORD }, freshIp());
    const b = browser();
    await b.signInAs(priya);
    await b.say("Hello");
    const other = await signUp(handle.db, merchantId, { name: "Leo", email: email("leo"), password: "a long enough password" });
    await b.signInAs(other);
    expect(await b.messages()).toEqual([]);
  });
});

describe("DW-20 demo buyers", () => {
  it("seeds a sign-in for each fictional demo customer with an email, linked to that customer, and is idempotent", async () => {
    await seedDemoBuyers(handle.db, merchantId, DEMO_PASSWORD);
    const rows = await handle.db.select().from(buyerAccounts).where(eq(buyerAccounts.fictional, true));
    const priya = rows.find((r) => r.email === "priya.shah@mail.example");
    expect(priya).toBeDefined();
    expect(priya?.customerId).toBe((await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "priya.shah@mail.example" }))?.id);
    expect(rows.every((r) => r.email.endsWith(".example"))).toBe(true);
  });

  it("does nothing without a demo password", async () => {
    await expect(seedDemoBuyers(handle.db, merchantId, undefined)).resolves.toBe(0);
  });

  it("refuses a demo password that is too short", async () => {
    await expect(seedDemoBuyers(handle.db, merchantId, "short")).rejects.toThrow(/DEMO_BUYER_PASSWORD/);
  });

  it("gives no demo sign-in to a real (non-fictional) customer with a demo email", async () => {
    const [demo] = await handle.db.select().from(customers).where(eq(customers.email, "priya.shah@mail.example"));
    await handle.db.delete(buyerAccounts).where(eq(buyerAccounts.customerId, demo.id));
    await handle.db.update(customers).set({ fictional: false }).where(eq(customers.id, demo.id));
    try {
      await seedDemoBuyers(handle.db, merchantId, DEMO_PASSWORD);
      expect(await handle.db.select().from(buyerAccounts).where(eq(buyerAccounts.customerId, demo.id))).toHaveLength(0);
    } finally {
      await handle.db.update(customers).set({ fictional: true }).where(eq(customers.id, demo.id));
      await seedDemoBuyers(handle.db, merchantId, DEMO_PASSWORD);
    }
  });
});
