import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";
import { BUYER_COOKIE, buyerCookieHeader, clearBuyerCookieHeader, cookieFrom, signBuyerToken, verifyBuyerToken } from "./session";

const SECRET = "buyer-test-secret-that-is-at-least-32-characters";
const ACCOUNT = "0b7f6c1e-2d4a-4c8e-9f10-123456789abc";

/** A token with any payload, signed with the real key: proves checks after the signature run. */
function signRaw(body: string): string {
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
}
const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString("base64url");

describe("buyer session token", () => {
  it("round-trips the account id and session version until it expires", () => {
    const token = signBuyerToken({ accountId: ACCOUNT, version: 3 }, SECRET, 1000);
    expect(verifyBuyerToken(token, SECRET, 1001)).toEqual({ accountId: ACCOUNT, version: 3 });
    expect(verifyBuyerToken(token, SECRET, 1000 + 30 * 24 * 60 * 60)).toBeNull();
    expect(verifyBuyerToken(token, `${SECRET}-other`, 1001)).toBeNull();
  });

  it("rejects signed payloads that are not buyer sessions", () => {
    expect(verifyBuyerToken(signRaw(encode({ sub: "demo-merchant", v: 1, exp: 2000 })), SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(signRaw(encode({ sub: "buyer:not-a-uuid", v: 1, exp: 2000 })), SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(signRaw(encode({ sub: `buyer:${ACCOUNT}`, v: 1.5, exp: 2000 })), SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(signRaw(encode({ sub: `buyer:${ACCOUNT}`, v: 1 })), SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(signRaw(encode({ v: 1, exp: 2000 })), SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(signRaw(Buffer.from("not json").toString("base64url")), SECRET, 1001)).toBeNull();
  });

  it("rejects missing, oversized, malformed and tampered tokens", () => {
    const token = signBuyerToken({ accountId: ACCOUNT, version: 1 }, SECRET, 1000);
    expect(verifyBuyerToken(undefined, SECRET)).toBeNull();
    expect(verifyBuyerToken(null, SECRET)).toBeNull();
    expect(verifyBuyerToken("x".repeat(1025), SECRET)).toBeNull();
    expect(verifyBuyerToken(`${token}.extra`, SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(token.split(".")[0], SECRET, 1001)).toBeNull();
    expect(verifyBuyerToken(`${token}x`, SECRET, 1001)).toBeNull();
    const [, signature] = token.split(".");
    expect(verifyBuyerToken(`${encode({ sub: `buyer:${ACCOUNT}`, v: 1, exp: 9_999_999_999 })}.${signature}`, SECRET, 1001)).toBeNull();
  });
});

describe("buyer cookies", () => {
  it("sets and clears an HTTP-only, SameSite=Lax cookie, Secure only when asked", () => {
    expect(buyerCookieHeader("abc", true)).toBe(`${BUYER_COOKIE}=abc; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`);
    expect(buyerCookieHeader("abc", false)).not.toContain("Secure");
    expect(clearBuyerCookieHeader(true)).toBe(`${BUYER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`);
    expect(clearBuyerCookieHeader(false)).not.toContain("Secure");
  });

  it("reads one named cookie, keeping '=' inside its value", () => {
    const request = (cookie?: string) => new Request("https://shop.example/", cookie ? { headers: { cookie } } : {});
    expect(cookieFrom(request(), BUYER_COOKIE)).toBeUndefined();
    expect(cookieFrom(request("other=1"), BUYER_COOKIE)).toBeUndefined();
    expect(cookieFrom(request(`other=1; ${BUYER_COOKIE}=a=b.c`), BUYER_COOKIE)).toBe("a=b.c");
  });
});

describe("buyer password hashes", () => {
  it("verifies the right password and never matches a malformed or tampered hash", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("correct horse batter", stored)).toBe(false);

    const parts = stored.split("$");
    const variant = (index: number, value: string) => parts.map((part, i) => (i === index ? value : part)).join("$");
    expect(await verifyPassword("correct horse battery", "")).toBe(false);
    expect(await verifyPassword("correct horse battery", parts.slice(0, 5).join("$"))).toBe(false);
    expect(await verifyPassword("correct horse battery", variant(0, "bcrypt"))).toBe(false);
    // Parameters other than our own are refused before any expensive work.
    expect(await verifyPassword("correct horse battery", variant(1, String(2 ** 20)))).toBe(false);
    expect(await verifyPassword("correct horse battery", variant(4, Buffer.alloc(8).toString("base64")))).toBe(false);
    expect(await verifyPassword("correct horse battery", variant(5, Buffer.alloc(32).toString("base64")))).toBe(false);
  });
});
