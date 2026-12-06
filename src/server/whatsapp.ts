import "server-only";
import { modelFromEnv, rerankerFromEnv } from "@/lib/agent";
import { adapterFromEnv, whatsappConfigFromEnv, type WhatsAppDeps } from "@/lib/channels/whatsapp";
import { getDb, getDemoMerchant } from "./db";

/**
 * The WhatsApp context for this request: the demo shop, the adapter
 * WHATSAPP_MODE asks for, Claude or scripted mode, and the shop's public
 * origin for links (APP_BASE_URL, else the request's own origin).
 */
export async function whatsappDeps(request?: Request): Promise<WhatsAppDeps> {
  const merchant = await getDemoMerchant();
  const configured = process.env.APP_BASE_URL?.trim();
  return {
    db: getDb(),
    merchantId: merchant.id,
    config: whatsappConfigFromEnv(),
    adapter: adapterFromEnv(),
    model: modelFromEnv(),
    reranker: rerankerFromEnv(),
    appOrigin: configured ? new URL(configured).origin : request ? new URL(request.url).origin : null,
  };
}
