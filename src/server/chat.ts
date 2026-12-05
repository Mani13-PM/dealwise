import "server-only";
import { modelFromEnv, rerankerFromEnv } from "@/lib/agent";
import { assertSessionSecret } from "@/lib/auth/session";
import type { ChatContext } from "@/lib/storefront";
import { getDb, getDemoMerchant } from "./db";

/** The chat context for this request: the demo shop, Claude or scripted mode, and the shop's origin. */
export async function chatContext(request: Request): Promise<ChatContext> {
  const merchant = await getDemoMerchant();
  const configured = process.env.APP_BASE_URL?.trim();
  return {
    db: getDb(),
    merchantId: merchant.id,
    model: modelFromEnv(),
    reranker: rerankerFromEnv(),
    secret: assertSessionSecret(process.env.SESSION_SECRET),
    appOrigin: configured ? new URL(configured).origin : new URL(request.url).origin,
  };
}
