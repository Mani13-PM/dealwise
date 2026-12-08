"use server";

import { revalidatePath } from "next/cache";
import { cancelUnpaidOrder, InboxError } from "@/lib/inbox";
import { deactivateClosedLinks, expireQuotes } from "@/lib/quotes";
import { shopCheckoutGateway } from "@/lib/stripe";
import { sellerEnv } from "@/lib/settings";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface CancelState {
  errors: string[];
  cancelled?: boolean;
}

export async function cancelOrderAction(_prev: CancelState, formData: FormData): Promise<CancelState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const orderId = formData.get("orderId");
  const db = getDb();
  const gateway = shopCheckoutGateway(await sellerEnv(db, merchant.id));
  try {
    await cancelUnpaidOrder(db, merchant.id, typeof orderId === "string" ? orderId : "", { gateway });
  } catch (error) {
    if (error instanceof InboxError) return { errors: error.issues };
    throw error;
  }
  // An order from a quote: cancel the quote and switch its Payment Link off now (DW-10).
  // A failure is retried on the Quotes page and after the next Stripe webhook.
  try {
    await expireQuotes(db, merchant.id);
    await deactivateClosedLinks(db, gateway, { merchantId: merchant.id });
  } catch (error) {
    console.warn(`[orders] quote link not switched off yet: ${error instanceof Error ? error.name : "unknown"}`);
  }
  revalidatePath("/dashboard/quotes");
  revalidatePath("/dashboard/orders");
  revalidatePath("/dashboard");
  return { errors: [], cancelled: true };
}
