import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The storefront visitor id: a random 128-bit id in a signed, HTTP-only
 * cookie. It keys the visitor's web chat (and, from DW-09, their bag). It is
 * not an identity: it never links a visitor to a customer record.
 */

export const VISITOR_COOKIE = "dw_visitor";
export const VISITOR_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

const ID = /^[A-Za-z0-9_-]{22}$/;

function mac(id: string, secret: string): string {
  return createHmac("sha256", secret).update(`visitor:${id}`).digest("base64url");
}

export function newVisitorId(): string {
  return randomBytes(16).toString("base64url");
}

export function signVisitorId(id: string, secret: string): string {
  return `${id}.${mac(id, secret)}`;
}

/** The visitor id from a cookie value, or null when it is missing, malformed or not signed by us. */
export function readVisitorId(token: string | undefined | null, secret: string): string | null {
  if (!token || token.length > 200) return null;
  const [id, signature, extra] = token.split(".");
  if (!id || !signature || extra !== undefined || !ID.test(id)) return null;
  const expected = Buffer.from(mac(id, secret));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}

/** The visitor cookie's value from a Cookie header. */
export function visitorCookieFrom(request: Request): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === VISITOR_COOKIE) return rest.join("=");
  }
  return undefined;
}

export function visitorCookieHeader(token: string, secure: boolean): string {
  return [`${VISITOR_COOKIE}=${token}`, "Path=/", `Max-Age=${VISITOR_MAX_AGE_SECONDS}`, "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
}
