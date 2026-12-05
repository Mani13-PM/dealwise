import "server-only";
import { getMerchantBySlug, type PublicMerchant } from "@/lib/merchant";
import { listShopCategories } from "@/lib/pim";
import { getSalesPolicy } from "@/lib/rules/policy";
import { getDb, getDemoMerchant } from "./db";

/** What every shop page needs: the public merchant profile, transit days and categories. */
export interface Shop {
  merchant: PublicMerchant;
  transitDays: number;
  categories: string[];
}

export async function getShop(): Promise<Shop> {
  const row = await getDemoMerchant();
  const db = getDb();
  const [merchant, policy, categories] = await Promise.all([getMerchantBySlug(db, row.slug), getSalesPolicy(db, row.id), listShopCategories(db, row.id)]);
  if (!merchant) throw new Error("The demo merchant has an unsupported currency.");
  return { merchant, transitDays: policy.transitDays, categories };
}
