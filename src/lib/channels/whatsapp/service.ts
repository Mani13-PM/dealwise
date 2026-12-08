import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { getAssistantSettings, isGreeting, runAssistant, STALE_RUN_MS, type ModelClient } from "@/lib/agent";
import type { SearchReranker } from "@/lib/pim";
import { appendMessage, getConversation, getOrCreateConversation, linkCustomer, MAX_MESSAGE_LENGTH, type Message } from "@/lib/conversations";
import { maskPhone, normalisePhone, upsertCustomerByPhone } from "@/lib/crm";
import type { Db } from "@/lib/db/client";
import { agentRuns, conversations, messages, productImages, type MessageCard } from "@/lib/db/schema";
import { getProductDetail } from "@/lib/pim";
import type { WhatsAppAdapter } from "./adapter";
import { parseInbound, UNSUPPORTED_TEXT } from "./payload";
import { verifySignature } from "./signature";

/**
 * The WhatsApp channel: store verified inbound messages, answer them with the
 * same assistant as the website, and deliver replies within Meta's rules.
 * The webhook route stays thin and calls these functions.
 */

export interface WhatsAppConfig {
  appSecret: string;
  verifyToken: string;
  phoneNumberId: string;
}

export interface WhatsAppDeps {
  db: Db;
  merchantId: string;
  config: WhatsAppConfig;
  adapter: WhatsAppAdapter;
  /** Claude, or null for scripted mode. */
  model: ModelClient | null;
  /** Re-orders product search results (DW-19); null or absent keeps the lexical order. */
  reranker?: SearchReranker | null;
  /** The shop's public origin (APP_BASE_URL), used for product and image links. */
  appOrigin: string | null;
  now?: Date;
}

/** Pass `sellerEnv(...)` (DW-15) so keys saved in Settings win. */
export function whatsappConfigFromEnv(env: Record<string, string | undefined>): WhatsAppConfig {
  return {
    appSecret: env.WHATSAPP_APP_SECRET?.trim() ?? "",
    verifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim() ?? "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "",
  };
}

/** Meta's customer-service window (G19). Outside it only approved templates may be sent. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Failed runs for one buyer message before the assistant gives up. */
export const MAX_ATTEMPTS = 3;
/** A buyer message this recent is left to the webhook that stored it. */
export const RETRY_GRACE_MS = 30 * 1000;
export const RETRY_LIMIT = 3;

export const TEXT_ONLY_REPLY = "I can read text messages only for now. Please type your question and I'll help.";
export const GAVE_UP_NOTE = "The assistant couldn't answer the buyer's last WhatsApp message after 3 tries. Please reply yourself.";
const CAPTION_LIMIT = 1024;
const TEXT_LIMIT = 4096;

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

export interface WebhookResult {
  status: 200 | 400 | 401;
  /** Work to run after the response (replies and retries). Never throws. */
  afterResponse: () => Promise<void>;
}

const nothing = async () => {};

/**
 * Verifies and stores a webhook delivery. Every buyer message is persisted
 * before the 200, so a reply lost after the response is found again by
 * retryStaleRuns.
 */
export async function handleWebhook(deps: WhatsAppDeps, rawBody: string, signature: string | null): Promise<WebhookResult> {
  if (!verifySignature(rawBody, signature, deps.config.appSecret)) return { status: 401, afterResponse: nothing };
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { status: 400, afterResponse: nothing };
  }

  const { db, merchantId } = deps;
  const pending = new Set<string>();
  for (const m of parseInbound(payload, deps.config.phoneNumberId)) {
    const phone = normalisePhone(`+${m.from}`);
    if (!phone) continue;
    const customer = await upsertCustomerByPhone(db, merchantId, phone, m.profileName);
    let conversation = await getOrCreateConversation(db, merchantId, { channel: "whatsapp", externalId: phone, customerId: customer.id });
    // The sender number is a verified identity, so it may link the customer.
    if (conversation.customerId !== customer.id) conversation = await linkCustomer(db, merchantId, conversation.id, customer.id);
    const { duplicate } = await appendMessage(db, merchantId, conversation.id, {
      role: "buyer",
      text: m.text.slice(0, MAX_MESSAGE_LENGTH),
      channelMessageId: m.id,
    });
    if (!duplicate) pending.add(conversation.id);
  }

  return {
    status: 200,
    afterResponse: async () => {
      for (const conversationId of pending) await safely(() => processWhatsApp(deps, conversationId));
      await safely(() => retryStaleRuns(deps));
    },
  };
}

async function safely(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.warn(`[whatsapp] background work failed: ${error instanceof Error ? error.name : "unknown"}`);
  }
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

async function lastBuyerMessage(db: Db, conversationId: string): Promise<Message | null> {
  const [row] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.role, "buyer")))
    .orderBy(desc(messages.seq))
    .limit(1);
  return row ?? null;
}

/** True when the assistant already replied (or a note was left) after this buyer message. */
async function answeredAfter(db: Db, conversationId: string, seq: number): Promise<boolean> {
  const [row] = await db
    .select({ seq: messages.seq })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), gt(messages.seq, seq), inArray(messages.role, ["assistant", "system", "seller"])))
    .limit(1);
  return !!row;
}

/** True when nothing came before this message: the buyer's first-ever message in the chat. */
async function isFirstMessage(db: Db, conversationId: string, seq: number): Promise<boolean> {
  const [row] = await db.select({ seq: messages.seq }).from(messages).where(and(eq(messages.conversationId, conversationId), lt(messages.seq, seq))).limit(1);
  return !row;
}

async function failedRuns(db: Db, conversationId: string, triggerSeq: number): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentRuns)
    .where(and(eq(agentRuns.conversationId, conversationId), eq(agentRuns.triggerSeq, triggerSeq), eq(agentRuns.status, "failed")));
  return row.n;
}

/**
 * Answers the conversation's newest buyer message, if nobody has yet. One run
 * answers several quick messages: it reads the whole history.
 */
export async function processWhatsApp(deps: WhatsAppDeps, conversationId: string): Promise<void> {
  const { db, merchantId } = deps;
  const conversation = await getConversation(db, merchantId, conversationId);
  if (conversation.channel !== "whatsapp" || conversation.status !== "assistant") return;
  const buyer = await lastBuyerMessage(db, conversationId);
  if (!buyer || (await answeredAfter(db, conversationId, buyer.seq))) return;

  if (UNSUPPORTED_TEXT.test(buyer.text)) {
    const { message } = await appendMessage(db, merchantId, conversationId, { role: "assistant", text: TEXT_ONLY_REPLY });
    await deliver(deps, conversationId, message);
    return;
  }

  // A first-ever "hi" gets the seller's first message (DW-17); with none set, the assistant greets as usual.
  if (isGreeting(buyer.text) && (await isFirstMessage(db, conversationId, buyer.seq))) {
    const { firstMessage } = await getAssistantSettings(db, merchantId);
    if (firstMessage) {
      const { message } = await appendMessage(db, merchantId, conversationId, { role: "assistant", text: firstMessage });
      await deliver(deps, conversationId, message);
      return;
    }
  }

  try {
    const reply = await runAssistant({ db, model: deps.model, reranker: deps.reranker, appOrigin: deps.appOrigin, now: deps.now }, merchantId, conversationId, buyer.seq);
    if (reply) await deliver(deps, conversationId, reply.message);
  } catch (error) {
    // runAssistant stored the failed run; retryStaleRuns tries again, up to MAX_ATTEMPTS.
    console.warn(`[whatsapp] assistant run failed for ${maskPhone(conversation.externalId)}: ${error instanceof Error ? error.name : "unknown"}`);
    if ((await failedRuns(db, conversationId, buyer.seq)) >= MAX_ATTEMPTS) {
      await appendMessage(db, merchantId, conversationId, { role: "system", text: GAVE_UP_NOTE });
    }
  }
}

/** The reply as WhatsApp text: the message, then one line per card. Also the image to show, if any. */
export async function renderForWhatsApp(deps: WhatsAppDeps, text: string, cards: MessageCard[]): Promise<{ body: string; imageLink: string | null }> {
  const origin = deps.appOrigin?.replace(/\/+$/, "") ?? "";
  const lines: string[] = [];
  let imageLink: string | null = null;
  for (const [i, card] of cards.entries()) {
    if (card.type === "product") {
      const product = await getProductDetail(deps.db, deps.merchantId, card.sku);
      if (!product) continue;
      lines.push(`${product.name} · ${product.priceFormatted} · ${origin}/p/${encodeURIComponent(product.sku)}`);
      if (i === 0 && origin) imageLink = await whatsappImageLink(deps, product.imageUrls[0], origin);
    } else if (card.type === "payment") {
      // The chat stores the shop's own /pay/<code> path; WhatsApp needs the full address.
      lines.push(`Pay securely: ${card.url.startsWith("/") ? `${origin}${card.url}` : card.url}`);
    }
  }
  const body = [text, ...lines].join("\n").slice(0, TEXT_LIMIT);
  return { body, imageLink };
}

/** WhatsApp shows only JPEG and PNG images, so other types (such as the seeded SVG illustrations) are sent as text. */
async function whatsappImageLink(deps: WhatsAppDeps, imagePath: string | undefined, origin: string): Promise<string | null> {
  const id = imagePath?.match(/\/api\/images\/([0-9a-f-]{36})$/i)?.[1];
  if (!id) return null;
  const [row] = await deps.db
    .select({ contentType: productImages.contentType })
    .from(productImages)
    .where(and(eq(productImages.merchantId, deps.merchantId), eq(productImages.id, id)));
  return row && (row.contentType === "image/jpeg" || row.contentType === "image/png") ? `${origin}${imagePath}` : null;
}

/**
 * Sends a stored assistant message. Outside the 24-hour window, or when Meta
 * refuses, nothing is sent and a system note tells the seller (G19).
 */
export async function deliver(deps: WhatsAppDeps, conversationId: string, message: Message): Promise<boolean> {
  const { db, merchantId } = deps;
  const conversation = await getConversation(db, merchantId, conversationId);
  const now = deps.now ?? new Date();
  const buyer = await lastBuyerMessage(db, conversationId);
  if (!buyer || now.getTime() - buyer.createdAt.getTime() > SERVICE_WINDOW_MS) {
    await appendMessage(db, merchantId, conversationId, { role: "system", text: "Not delivered on WhatsApp: outside the 24-hour window" });
    return false;
  }

  const { body, imageLink } = await renderForWhatsApp(deps, message.text, message.cards);
  const result =
    imageLink && body.length <= CAPTION_LIMIT
      ? await deps.adapter.sendImage(conversation.externalId, imageLink, body)
      : await deps.adapter.sendText(conversation.externalId, body);
  if (!result.ok) {
    await appendMessage(db, merchantId, conversationId, { role: "system", text: `Not delivered on WhatsApp: ${result.errorCode}` });
    return false;
  }
  await db.update(messages).set({ channelMessageId: result.wamid }).where(and(eq(messages.merchantId, merchantId), eq(messages.id, message.id)));
  return true;
}

/** Sends plain text to a WhatsApp conversation, e.g. a seller's reply (DW-14). Same window and note rules as deliver. */
export async function sendText(deps: WhatsAppDeps, conversationId: string, message: Message): Promise<boolean> {
  return deliver(deps, conversationId, { ...message, cards: [] });
}

// ---------------------------------------------------------------------------
// Retries
// ---------------------------------------------------------------------------

/**
 * Answers WhatsApp messages whose reply was lost: the conversation is with the
 * assistant, its last message is from the buyer (inside the 24-hour window and
 * older than the grace period), fewer than MAX_ATTEMPTS runs failed for it and
 * none is running. Returns how many conversations it tried.
 */
export async function retryStaleRuns(deps: WhatsAppDeps, limit = RETRY_LIMIT): Promise<number> {
  const { db, merchantId } = deps;
  const now = deps.now ?? new Date();
  const lastMessage = db
    .select({ conversationId: messages.conversationId, seq: sql<number>`max(${messages.seq})`.as("last_seq") })
    .from(messages)
    .where(eq(messages.merchantId, merchantId))
    .groupBy(messages.conversationId)
    .as("last_message");

  const candidates = await db
    .select({ id: conversations.id, seq: messages.seq })
    .from(conversations)
    .innerJoin(lastMessage, eq(lastMessage.conversationId, conversations.id))
    .innerJoin(messages, eq(messages.seq, lastMessage.seq))
    .where(
      and(
        eq(conversations.merchantId, merchantId),
        eq(conversations.channel, "whatsapp"),
        eq(conversations.status, "assistant"),
        eq(messages.role, "buyer"),
        gt(messages.createdAt, new Date(now.getTime() - SERVICE_WINDOW_MS)),
        lt(messages.createdAt, new Date(now.getTime() - RETRY_GRACE_MS)),
        sql`(select count(*) from ${agentRuns} where ${agentRuns.conversationId} = ${conversations.id} and ${agentRuns.triggerSeq} = ${messages.seq} and ${agentRuns.status} = 'failed') < ${MAX_ATTEMPTS}`,
        sql`not exists (select 1 from ${agentRuns} where ${agentRuns.conversationId} = ${conversations.id} and ${agentRuns.status} = 'running' and ${agentRuns.startedAt} > ${new Date(now.getTime() - STALE_RUN_MS)})`,
      ),
    )
    .orderBy(messages.createdAt)
    .limit(limit);

  for (const c of candidates) await safely(() => processWhatsApp(deps, c.id));
  return candidates.length;
}
