"use server";

import { revalidatePath } from "next/cache";
import { AssistantSettingsError, type AssistantSettingsInput, modelFromEnv, rerankerFromEnv, resetTestChat, saveAssistantSettings, testChat } from "@/lib/agent";
import { ConversationError } from "@/lib/conversations";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface SettingsFormState {
  errors: string[];
  saved?: boolean;
}

export interface TestChatState {
  errors: string[];
}

const PAGE = "/dashboard/assistant";
const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

export async function saveAssistantAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  try {
    await saveAssistantSettings(getDb(), merchant.id, {
      tone: text(formData, "tone") as AssistantSettingsInput["tone"],
      firstMessage: text(formData, "firstMessage"),
      shopNotes: text(formData, "shopNotes"),
      sellerInstructions: text(formData, "sellerInstructions"),
    });
  } catch (error) {
    if (error instanceof AssistantSettingsError) return { errors: error.issues };
    throw error;
  }
  revalidatePath(PAGE);
  return { errors: [], saved: true };
}

/** Sends one message to the test chat. Its tools check the rules but save nothing (G21). */
export async function sendTestMessageAction(_prev: TestChatState, formData: FormData): Promise<TestChatState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const message = text(formData, "text").trim();
  if (!message) return { errors: ["Type a message to try."] };
  const configured = process.env.APP_BASE_URL?.trim();
  try {
    await testChat({ db: getDb(), model: modelFromEnv(), reranker: rerankerFromEnv(), appOrigin: configured ? new URL(configured).origin : undefined }, merchant.id, message);
  } catch (error) {
    if (error instanceof ConversationError) return { errors: error.issues };
    console.warn(`[assistant] test chat failed: ${error instanceof Error ? error.name : "unknown"}`);
    return { errors: ["The assistant couldn't reply just now. Try again."] };
  } finally {
    revalidatePath(PAGE);
  }
  return { errors: [] };
}

export async function resetTestChatAction(): Promise<void> {
  await requireSession();
  const merchant = await getDemoMerchant();
  await resetTestChat(getDb(), merchant.id);
  revalidatePath(PAGE);
}
