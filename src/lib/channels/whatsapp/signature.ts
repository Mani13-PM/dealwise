import { createHmac, timingSafeEqual } from "node:crypto";

/** Compares two strings in constant time. Different lengths, or an empty expected value, never match. */
export function safeEqual(expected: string, actual: string | null | undefined): boolean {
  if (!expected || typeof actual !== "string") return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Checks Meta's X-Hub-Signature-256 header: "sha256=" + hex HMAC-SHA256 of the raw body with the app secret. */
export function verifySignature(rawBody: string, header: string | null | undefined, appSecret: string): boolean {
  if (!appSecret) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
  return safeEqual(expected, header?.trim().toLowerCase());
}

/** Meta's one-time webhook verification (GET with hub.mode, hub.verify_token and hub.challenge). */
export function verifyChallenge(url: URL, verifyToken: string): { status: 200 | 403; body: string } {
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (mode === "subscribe" && safeEqual(verifyToken, token) && challenge) return { status: 200, body: challenge };
  return { status: 403, body: "Forbidden" };
}
