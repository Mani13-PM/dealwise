import "server-only";
import { cookies } from "next/headers";
import { assertSessionSecret } from "@/lib/auth/session";
import { BUYER_COOKIE, readBuyerSession, type BuyerSession } from "@/lib/buyers";
import { getDb, getDemoMerchant } from "./db";

/** The signed-in buyer for this request, or null for a guest. */
export async function getBuyer(): Promise<BuyerSession | null> {
  const merchant = await getDemoMerchant();
  const token = (await cookies()).get(BUYER_COOKIE)?.value;
  return readBuyerSession(getDb(), merchant.id, token, assertSessionSecret(process.env.SESSION_SECRET));
}
