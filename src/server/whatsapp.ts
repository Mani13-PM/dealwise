import "server-only";
import { modelFromEnv, rerankerFromEnv } from "@/lib/agent";
import { adapterFromEnv, whatsappConfigFromEnv, type WhatsAppDeps } from "@/lib/channels/whatsapp";
import { sellerEnv } from "@/lib/settings";
import { getDb, getDemoMerchant } from "./db";

/**
 * The WhatsApp context for this request: the demo shop, its keys (saved in
 * Settings, else the environment), the adapter WHATSAPP_MODE asks for, Claude or scripted mode, and the shop's public
 * origin for links (APP_BASE_URL, else the request's own origin).
 */
export async function whatsappDeps(request?: Request): Promise<WhatsAppDeps> {
  const merchant = await getDemoMerchant();
  const db = getDb();
  const env = await sellerEnv(db, merchant.id);
  const configured = process.env.APP_BASE_URL?.trim();
  return {
    db,
    merchantId: merchant.id,
    config: whatsappConfigFromEnv(env),
    adapter: adapterFromEnv(env),
    model: modelFromEnv(),
    reranker: rerankerFromEnv(),
    appOrigin: configured ? new URL(configured).origin : request ? new URL(request.url).origin : null,
  };
}
