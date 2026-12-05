import { describe, expect, it } from "vitest";
import { assertSessionSecret, passwordMatches, safeNextPath, signSession, verifySession, SESSION_TTL_SECONDS } from "./session";

const SECRET = "test-secret-that-is-at-least-32-characters";

describe("session tokens", () => {
  it("round-trips a valid token", async () => {
    const token = await signSession(SECRET, 1000);
    expect(await verifySession(token, SECRET, 1001)).toEqual({ sub: "demo-merchant", exp: 1000 + SESSION_TTL_SECONDS });
  });

  it("rejects expired, tampered and wrongly signed tokens", async () => {
    const token = await signSession(SECRET, 1000);
    expect(await verifySession(token, SECRET, 1000 + SESSION_TTL_SECONDS)).toBeNull();
    const [body, sig] = token.split(".");
    const forged = btoa(JSON.stringify({ sub: "demo-merchant", exp: 9_999_999_999 })).replace(/=+$/, "");
    expect(await verifySession(`${forged}.${sig}`, SECRET, 1001)).toBeNull();
    expect(await verifySession(`${body}.${sig}x`, SECRET, 1001)).toBeNull();
    expect(await verifySession(token, `${SECRET}-other`, 1001)).toBeNull();
    expect(await verifySession("garbage", SECRET, 1001)).toBeNull();
    expect(await verifySession(undefined, SECRET, 1001)).toBeNull();
  });
});

describe("session token edge cases", () => {
  async function signRaw(payload: unknown): Promise<string> {
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const body = b64(new TextEncoder().encode(JSON.stringify(payload)));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
    return `${body}.${b64(signature)}`;
  }

  it("requires a session secret of at least 32 characters", () => {
    expect(() => assertSessionSecret(undefined)).toThrow(/SESSION_SECRET/);
    expect(() => assertSessionSecret("x".repeat(31))).toThrow(/SESSION_SECRET/);
    expect(assertSessionSecret(SECRET)).toBe(SECRET);
  });

  it("rejects correctly signed tokens with the wrong subject or a missing expiry", async () => {
    expect(await verifySession(await signRaw({ sub: "demo-merchant", exp: 2000 }), SECRET, 1001)).toEqual({ sub: "demo-merchant", exp: 2000 });
    expect(await verifySession(await signRaw({ sub: "buyer:someone", exp: 2000 }), SECRET, 1001)).toBeNull();
    expect(await verifySession(await signRaw({ sub: "demo-merchant", exp: "2000" }), SECRET, 1001)).toBeNull();
  });

  it("rejects oversized tokens, extra segments and undecodable signatures", async () => {
    const token = await signSession(SECRET, 1000);
    expect(await verifySession(`${token}.extra`, SECRET, 1001)).toBeNull();
    expect(await verifySession("a".repeat(1025), SECRET, 1001)).toBeNull();
    expect(await verifySession(`${token.split(".")[0]}.!!!`, SECRET, 1001)).toBeNull();
  });
});

describe("passwordMatches", () => {
  it("matches only the exact password", async () => {
    expect(await passwordMatches("open sesame", "open sesame", SECRET)).toBe(true);
    expect(await passwordMatches("open sesam", "open sesame", SECRET)).toBe(false);
    expect(await passwordMatches("", "", SECRET)).toBe(false);
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/dashboard/catalogue", "/dashboard/catalogue"],
    ["//evil.example", "/dashboard"],
    ["https://evil.example", "/dashboard"],
    ["/\\evil.example", "/dashboard"],
    ["/pay/abc", "/dashboard"],
    [null, "/dashboard"],
  ])("%s -> %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});
