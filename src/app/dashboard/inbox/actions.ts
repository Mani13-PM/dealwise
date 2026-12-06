"use server";

import { revalidatePath } from "next/cache";
import { modelFromEnv } from "@/lib/agent";
import { sendText } from "@/lib/channels/whatsapp";
import { handBack, InboxError, sellerReply, takeOver, translateMessage, type WhatsAppSend } from "@/lib/inbox";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";
import { whatsappDeps } from "@/server/whatsapp";

export interface InboxActionState {
  errors: string[];
  sent?: number;
}

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

function refresh(conversationId: string) {
  revalidatePath(`/dashboard/inbox/${conversationId}`);
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard");
}

async function run(conversationId: string, action: (merchantId: string) => Promise<unknown>): Promise<string[]> {
  await requireSession();
  const merchant = await getDemoMerchant();
  try {
    await action(merchant.id);
  } catch (error) {
    if (error instanceof InboxError) return error.issues;
    throw error;
  }
  refresh(conversationId);
  return [];
}

export async function takeOverAction(formData: FormData): Promise<void> {
  const id = field(formData, "conversationId");
  await run(id, (merchantId) => takeOver(getDb(), merchantId, id));
}

export async function handBackAction(formData: FormData): Promise<void> {
  const id = field(formData, "conversationId");
  await run(id, (merchantId) => handBack(getDb(), merchantId, id));
}

/** Sends a seller's reply to a WhatsApp buyer (DW-13): 24-hour window, mock or Meta adapter, "not delivered" notes. */
const sendWhatsAppReply: WhatsAppSend = async (conversationId, message) => sendText(await whatsappDeps(), conversationId, message);

export async function replyAction(prev: InboxActionState, formData: FormData): Promise<InboxActionState> {
  const id = field(formData, "conversationId");
  const errors = await run(id, (merchantId) => sellerReply(getDb(), merchantId, id, field(formData, "text"), { sendWhatsApp: sendWhatsAppReply }));
  return errors.length ? { errors } : { errors: [], sent: (prev.sent ?? 0) + 1 };
}

export async function translateAction(formData: FormData): Promise<void> {
  const id = field(formData, "conversationId");
  // Failures and a missing key are shown on the page as "Translation unavailable"; nothing is cached for them.
  await run(id, (merchantId) => translateMessage(getDb(), merchantId, field(formData, "messageId"), modelFromEnv()));
}
