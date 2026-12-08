import "server-only";
import { sellerEnv, type Env } from "@/lib/settings";
import { getDb, getDemoMerchant } from "./db";

/**
 * The environment for the demo shop's Stripe and WhatsApp clients: the keys
 * saved in Settings in place of the server's (DW-15, G22).
 */
export async function demoSellerEnv(): Promise<Env> {
  const merchant = await getDemoMerchant();
  return sellerEnv(getDb(), merchant.id);
}
