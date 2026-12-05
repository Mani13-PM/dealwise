import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The buyer session cookie: base64url(JSON payload) + "." + base64url(HMAC-SHA256),
 * the same format as the seller session but a different cookie and `sub`
 * prefix, so one can never be used as the other.
 */

export const BUYER_COOKIE = "dw_buyer";
export const BUYER_SESSION_SECONDS = 30 * 24 * 60 * 60;

interface BuyerTokenPayload {
  sub: string;
  v: number;
  exp: number;
}

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signBuyerToken(session: { accountId: string; version: number }, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const payload: BuyerTokenPayload = { sub: `buyer:${session.accountId}`, v: session.version, exp: nowSeconds + BUYER_SESSION_SECONDS };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** The account id and session version from a valid, unexpired token; otherwise null. */
export function verifyBuyerToken(token: string | undefined | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): { accountId: string; version: number } | null {
  if (!token || token.length > 1024) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as BuyerTokenPayload;
    const match = /^buyer:([0-9a-f-]{36})$/i.exec(payload.sub ?? "");
    if (!match || !Number.isInteger(payload.v) || typeof payload.exp !== "number" || payload.exp <= nowSeconds) return null;
    return { accountId: match[1], version: payload.v };
  } catch {
    return null;
  }
}

export function buyerCookieHeader(token: string, secure: boolean): string {
  return [`${BUYER_COOKIE}=${token}`, "Path=/", `Max-Age=${BUYER_SESSION_SECONDS}`, "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
}

export function clearBuyerCookieHeader(secure: boolean): string {
  return [`${BUYER_COOKIE}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
}

/** A named cookie's value from a Cookie header. */
export function cookieFrom(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}
