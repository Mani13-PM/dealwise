"use server";

import { revalidatePath } from "next/cache";
import { cancelUnpaidOrder, InboxError } from "@/lib/inbox";
import { shopCheckoutGateway } from "@/lib/stripe";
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
  try {
    await cancelUnpaidOrder(getDb(), merchant.id, typeof orderId === "string" ? orderId : "", { gateway: shopCheckoutGateway() });
  } catch (error) {
    if (error instanceof InboxError) return { errors: error.issues };
    throw error;
  }
  revalidatePath("/dashboard/orders");
  revalidatePath("/dashboard");
  return { errors: [], cancelled: true };
}
