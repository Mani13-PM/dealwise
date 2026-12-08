import { after } from "next/server";
import { handleWebhook, verifyChallenge, whatsappConfigFromEnv } from "@/lib/channels/whatsapp";
import { demoSellerEnv } from "@/server/keys";
import { whatsappDeps } from "@/server/whatsapp";

// Route handlers run on the Node.js runtime by default; with cacheComponents the
// `runtime` segment option is not allowed, so it is not set here.

/** Meta's one-time webhook verification. */
export async function GET(request: Request) {
  const { status, body } = verifyChallenge(new URL(request.url), whatsappConfigFromEnv(await demoSellerEnv()).verifyToken);
  return new Response(body, { status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}

/**
 * Inbound WhatsApp messages: verify, store, answer 200 at once, reply after
 * the response. A reply lost after the response is retried by the next
 * webhook's retryStaleRuns, because the buyer message is already stored.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  const result = await handleWebhook(await whatsappDeps(request), raw, request.headers.get("x-hub-signature-256"));
  if (result.status === 200) after(result.afterResponse);
  return new Response(result.status === 200 ? "OK" : "Rejected", { status: result.status, headers: { "Cache-Control": "no-store" } });
}
