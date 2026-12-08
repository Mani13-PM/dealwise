import { and, eq } from "drizzle-orm";
import { appendMessage, getOrCreateConversation, listMessages, type Message } from "@/lib/conversations";
import { conversations } from "@/lib/db/schema";
import { runAssistant, type AssistantDeps } from "./assistant";

/**
 * The seller's test chat on the assistant setup page (DW-17, G21). It runs
 * the same assistant as the website, in a conversation flagged `is_test`:
 * its tools check the shop's rules but save nothing and call no Stripe API,
 * and the inbox hides it unless the test-chat filter is on.
 */

/** The one test thread per shop; a web visitor id is a signed random id, so it can never be this. */
export const TEST_CHAT_ID = "test:seller";
export const TEST_CHAT_HISTORY = 50;

async function findTestChat(db: AssistantDeps["db"], merchantId: string) {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.channel, "web"), eq(conversations.externalId, TEST_CHAT_ID), eq(conversations.isTest, true)));
  return row ?? null;
}

/** The test chat's messages, oldest first; empty before the first message or after a reset. */
export async function listTestChat(db: AssistantDeps["db"], merchantId: string): Promise<Message[]> {
  const conversation = await findTestChat(db, merchantId);
  return conversation ? listMessages(db, merchantId, conversation.id, { limit: TEST_CHAT_HISTORY }) : [];
}

/** Sends the seller's message as the buyer and runs the assistant on it. Returns the whole test chat. */
export async function testChat(deps: AssistantDeps, merchantId: string, text: string): Promise<Message[]> {
  const conversation = await getOrCreateConversation(deps.db, merchantId, { channel: "web", externalId: TEST_CHAT_ID, isTest: true });
  if (!conversation.isTest) throw new Error("The test chat thread is not marked as a test");
  const { message } = await appendMessage(deps.db, merchantId, conversation.id, { role: "buyer", text });
  await runAssistant(deps, merchantId, conversation.id, message.seq);
  return listTestChat(deps.db, merchantId);
}

/** "Reset test chat": deletes the test conversation with its messages, lead and runs. */
export async function resetTestChat(db: AssistantDeps["db"], merchantId: string): Promise<void> {
  await db
    .delete(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.externalId, TEST_CHAT_ID), eq(conversations.isTest, true)));
}
