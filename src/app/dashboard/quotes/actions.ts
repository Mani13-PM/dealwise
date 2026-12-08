"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { deliver } from "@/lib/channels/whatsapp";
import { approveQuote, editQuote, QuoteError, rejectQuote, sendQuoteLink, type WhatsAppSend } from "@/lib/quotes";
import { sellerEnv } from "@/lib/settings";
import { shopCheckoutGateway } from "@/lib/stripe";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";
import { whatsappDeps } from "@/server/whatsapp";

/**
 * The seller's quote decisions (DW-10). Approvals only ever come from here,
 * behind the seller's session; never from chat.
 */

export interface QuoteActionState {
  errors: string[];
  message?: string;
}

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

async function appBaseUrl(): Promise<string> {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured;
  return (await headers()).get("origin") ?? "http://localhost:3000";
}

/** Approved-quote and rejection messages keep their cards on WhatsApp: the payment line is the point. */
const sendWhatsApp: WhatsAppSend = async (conversationId, message) => deliver(await whatsappDeps(), conversationId, message);

function refresh(quoteId: string) {
  revalidatePath(`/dashboard/quotes/${quoteId}`);
  revalidatePath("/dashboard/quotes");
  revalidatePath("/dashboard");
}

async function run(quoteId: string, action: (merchantId: string) => Promise<string | undefined>): Promise<QuoteActionState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  let message: string | undefined;
  try {
    message = await action(merchant.id);
  } catch (error) {
    if (error instanceof QuoteError) {
      // "changed" saved the new figures: the page must show them.
      if (error.code === "changed") refresh(quoteId);
      return { errors: error.issues };
    }
    throw error;
  }
  refresh(quoteId);
  return { errors: [], message };
}

/** Quantities come as qty_<lineId>; an empty discount keeps each line's own. */
export async function saveQuoteAction(_prev: QuoteActionState, formData: FormData): Promise<QuoteActionState> {
  const id = field(formData, "quoteId");
  const quantities: Record<string, number> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("qty_") && typeof value === "string") quantities[key.slice(4)] = value.trim() === "" ? Number.NaN : Number(value);
  }
  const discount = field(formData, "discountPercent").trim();
  return run(id, async (merchantId) => {
    await editQuote(getDb(), merchantId, id, {
      quantities,
      discountPercent: discount === "" ? undefined : Number(discount),
      sellerNote: field(formData, "sellerNote"),
    });
    return "Saved. The buyer sees nothing until you approve.";
  });
}

export async function approveQuoteAction(_prev: QuoteActionState, formData: FormData): Promise<QuoteActionState> {
  const id = field(formData, "quoteId");
  return run(id, async (merchantId) => {
    const db = getDb();
    const result = await approveQuote(db, merchantId, id, { gateway: shopCheckoutGateway(await sellerEnv(db, merchantId)), appBaseUrl: await appBaseUrl(), sendWhatsApp });
    return result.linked ? "Approved. The payment link is in the buyer's chat." : "Approved, but Stripe didn't create the payment link. Use Send payment link to try again.";
  });
}

export async function sendLinkAction(_prev: QuoteActionState, formData: FormData): Promise<QuoteActionState> {
  const id = field(formData, "quoteId");
  return run(id, async (merchantId) => {
    const db = getDb();
    await sendQuoteLink(db, merchantId, id, { gateway: shopCheckoutGateway(await sellerEnv(db, merchantId)), appBaseUrl: await appBaseUrl(), sendWhatsApp });
    return "The payment link is in the buyer's chat.";
  });
}

export async function rejectQuoteAction(_prev: QuoteActionState, formData: FormData): Promise<QuoteActionState> {
  const id = field(formData, "quoteId");
  return run(id, async (merchantId) => {
    await rejectQuote(getDb(), merchantId, id, { message: field(formData, "message"), sendWhatsApp });
    return "Rejected. The buyer got your message, not the quote.";
  });
}
