import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { runAssistant, type AssistantMode, type ModelClient } from "@/lib/agent";
import type { SearchReranker } from "@/lib/pim/smart-search";
import { BUYER_COOKIE, cookieFrom, readBuyerSession, type BuyerSession } from "@/lib/buyers";
import { appendMessage, getOrCreateConversation, linkCustomer, listMessages, type Message } from "@/lib/conversations";
import type { Db } from "@/lib/db/client";
import { conversations, messages, orderLineItems, orders, quoteLineItems, quotes, type MessageCard } from "@/lib/db/schema";
import { jsonError, json } from "@/lib/http/json";
import { formatMoney, isCurrency } from "@/lib/money";
import { listProducts, sanitiseReason, toProductCard } from "@/lib/pim";
import { BUYER_QUOTE_STATUS } from "@/lib/quotes";
import { newVisitorId, readVisitorId, signVisitorId, visitorCookieFrom, visitorCookieHeader } from "./visitor";

/**
 * Website chat: the HTTP side of the chat widget. The route files only build a
 * ChatContext and call these handlers, so tests exercise the same code with
 * real Request objects.
 */

export const CHAT_TEXT_MAX = 2000;
export const CHAT_HISTORY_LIMIT = 30;
export const CHAT_POLL_LIMIT = 50;

export interface ChatContext {
  db: Db;
  merchantId: string;
  /** Claude, or null for the labelled scripted mode. */
  model: ModelClient | null;
  /** Re-orders product search results (DW-19); null keeps the lexical order. */
  reranker?: SearchReranker | null;
  /** Signs the visitor cookie (SESSION_SECRET). */
  secret: string;
  /** The shop's own origin; POSTs from anywhere else are refused. */
  appOrigin: string;
}

/** A card as the widget shows it: everything resolved, nothing for the browser to look up. */
export type ChatCard =
  | { type: "product"; sku: string; name: string; priceFormatted: string; imageUrl: string | null; href: string; reason?: string }
  | { type: "payment"; href: string }
  | { type: "cart"; href: string; totalFormatted: string; itemCount: number }
  /** A quote: the total only once the seller has approved it (DW-10). */
  | { type: "quote"; number: string; status: string; statusLabel: string; itemCount: number; totalFormatted: string | null };

export interface ChatMessage {
  seq: number;
  role: Message["role"];
  text: string;
  cards: ChatCard[];
  createdAt: string;
}

export type ChatMode = "ai" | "scripted";

export interface WebConversationResolution {
  conversation: Awaited<ReturnType<typeof getOrCreateConversation>> | null;
  buyer: BuyerSession | null;
  visitorId: string;
  issueCookie: boolean;
}

/** One line of the POST /api/chat stream (newline-delimited JSON). */
export type ChatEvent =
  | { type: "buyer"; message: ChatMessage }
  | { type: "text"; delta: string }
  | { type: "reply"; message: ChatMessage | null; mode: AssistantMode }
  | { type: "handed_off" }
  | { type: "error" };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** True only when the Origin header is exactly the shop's origin. */
export function isSameOrigin(originHeader: string | null, appOrigin: string): boolean {
  if (!originHeader) return false;
  try {
    return new URL(originHeader).origin === new URL(appOrigin).origin;
  } catch {
    return false;
  }
}

function secureCookie(appOrigin: string): boolean {
  const url = new URL(appOrigin);
  // Browsers treat http://localhost as secure, so Secure cookies still work in development.
  return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

const isPayLink = (url: string) => /^\/pay\/[A-Za-z0-9]{1,64}$/.test(url);

/** Resolves stored cards to what the widget shows. Cards for products that are no longer for sale are dropped. */
export async function toChatMessages(db: Db, merchantId: string, rows: Message[]): Promise<ChatMessage[]> {
  const needsProducts = rows.some((m) => m.cards.some((c) => c.type === "product"));
  const products = needsProducts ? new Map((await listProducts(db, merchantId)).map((p) => [p.sku, toProductCard(p)])) : new Map();
  const cartIds = [...new Set(rows.flatMap((m) => m.cards.flatMap((card) => (card.type === "cart" ? [card.orderId] : []))))];
  const carts = new Map<string, ChatCard>();
  if (cartIds.length) {
    const cartRows = await db.select().from(orders).where(and(eq(orders.merchantId, merchantId), inArray(orders.id, cartIds)));
    const lineRows = await db.select().from(orderLineItems).where(inArray(orderLineItems.orderId, cartRows.map((row) => row.id)));
    for (const order of cartRows) {
      const lines = lineRows.filter((line) => line.orderId === order.id);
      if (isCurrency(order.currency)) carts.set(order.id, { type: "cart", href: "/bag", totalFormatted: formatMoney(order.total, order.currency, "en-US"), itemCount: lines.reduce((sum, line) => sum + line.quantity, 0) });
    }
  }
  const quoteIds = [...new Set(rows.flatMap((m) => m.cards.flatMap((card) => (card.type === "quote" ? [card.quoteId] : []))))];
  const quoteCards = new Map<string, { conversationId: string; card: ChatCard }>();
  if (quoteIds.length) {
    const quoteRows = await db.select().from(quotes).where(and(eq(quotes.merchantId, merchantId), inArray(quotes.id, quoteIds)));
    const quoteLines = quoteRows.length ? await db.select().from(quoteLineItems).where(inArray(quoteLineItems.quoteId, quoteRows.map((q) => q.id))) : [];
    for (const quote of quoteRows) {
      const priced = quote.status === "approved" || quote.status === "sent" || quote.status === "paid";
      quoteCards.set(quote.id, {
        conversationId: quote.conversationId,
        card: {
          type: "quote",
          number: quote.number,
          status: quote.status,
          statusLabel: BUYER_QUOTE_STATUS[quote.status],
          itemCount: quoteLines.filter((line) => line.quoteId === quote.id).reduce((sum, line) => sum + line.quantity, 0),
          totalFormatted: priced && isCurrency(quote.currency) ? formatMoney(quote.total, quote.currency, "en-US") : null,
        },
      });
    }
  }
  const resolve = (card: MessageCard, conversationId: string): ChatCard | null => {
    if (card.type === "product") {
      const p = products.get(card.sku);
      if (!p) return null;
      const reason = sanitiseReason(card.reason);
      return { type: "product", sku: p.sku, name: p.name, priceFormatted: p.priceFormatted, imageUrl: p.imageUrl, href: `/p/${p.sku}`, ...(reason ? { reason } : {}) };
    }
    if (card.type === "payment") return isPayLink(card.url) ? { type: "payment", href: card.url } : null;
    if (card.type === "cart") return carts.get(card.orderId) ?? null;
    if (card.type === "quote") {
      const quote = quoteCards.get(card.quoteId);
      return quote && quote.conversationId === conversationId ? quote.card : null;
    }
    return null;
  };
  return rows.map((m) => ({
    seq: m.seq,
    role: m.role,
    text: m.text,
    cards: m.cards.map((card) => resolve(card, m.conversationId)).filter((c): c is ChatCard => c !== null),
    createdAt: m.createdAt.toISOString(),
  }));
}

/** The visitor's web conversation, without creating one. */
async function findWebConversation(db: Db, merchantId: string, visitorId: string) {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.channel, "web"), eq(conversations.externalId, visitorId)));
  return row ?? null;
}

const postBody = z.object({ text: z.string() });

/** A chat linked to a customer belongs only to that customer's signed-in session; a guest chat to whoever holds the cookie. */
function ownedBy(conversation: { customerId: string | null }, buyer: BuyerSession | null): boolean {
  return !conversation.customerId || conversation.customerId === buyer?.customerId;
}

/** Resolves the signed visitor and buyer cookies to their own web conversation. */
export async function resolveWebConversation(db: Db, merchantId: string, request: Request, secret: string, options: { create?: boolean } = {}): Promise<WebConversationResolution> {
  const buyer = await readBuyerSession(db, merchantId, cookieFrom(request, BUYER_COOKIE), secret);
  const existing = readVisitorId(visitorCookieFrom(request), secret);
  let visitorId = existing ?? newVisitorId();
  let issueCookie = !existing;
  let conversation = existing
    ? await findWebConversation(db, merchantId, visitorId)
    : null;
  if (!conversation && options.create !== false) {
    conversation = await getOrCreateConversation(db, merchantId, { channel: "web", externalId: visitorId });
  }
  if (conversation && !ownedBy(conversation, buyer)) {
    visitorId = newVisitorId();
    issueCookie = true;
    conversation = options.create === false ? null : await getOrCreateConversation(db, merchantId, { channel: "web", externalId: visitorId });
  }
  if (conversation && buyer && !conversation.customerId) {
    conversation = await linkCustomer(db, merchantId, conversation.id, buyer.customerId);
  }
  return { conversation, buyer, visitorId, issueCookie };
}

// ---------------------------------------------------------------------------
// POST /api/chat
// ---------------------------------------------------------------------------

/**
 * Stores the buyer's message, then streams the assistant's reply as
 * newline-delimited JSON: `buyer`, any `text` deltas (AI mode), then `reply`
 * with the stored, guarded message. When the seller has taken over, the
 * stream ends with `handed_off` and no assistant run.
 */
export async function handleChatPost(request: Request, ctx: ChatContext): Promise<Response> {
  if (!isSameOrigin(request.headers.get("origin"), ctx.appOrigin)) return jsonError(403, "Forbidden");

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError(400, "Send JSON: {\"text\": \"…\"}");
  }
  const parsed = postBody.safeParse(raw);
  if (!parsed.success) return jsonError(400, "Send JSON: {\"text\": \"…\"}");
  const text = parsed.data.text.trim();
  if (!text) return jsonError(400, "Type a message first.");
  if (text.length > CHAT_TEXT_MAX) return jsonError(400, `Messages can be up to ${CHAT_TEXT_MAX} characters.`);

  const identity = await resolveWebConversation(ctx.db, ctx.merchantId, request, ctx.secret, { create: true });
  const { conversation, visitorId, issueCookie } = identity;
  if (!conversation) return jsonError(500, "The conversation could not be created.");
  const { message } = await appendMessage(ctx.db, ctx.merchantId, conversation.id, { role: "buyer", text });
  const [buyerMessage] = await toChatMessages(ctx.db, ctx.merchantId, [message]);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      send({ type: "buyer", message: buyerMessage });
      try {
        if (conversation.status !== "assistant") {
          send({ type: "handed_off" });
          return;
        }
        const reply = await runAssistant(
          { db: ctx.db, model: ctx.model, reranker: ctx.reranker, appOrigin: ctx.appOrigin, onText: (delta) => send({ type: "text", delta }) },
          ctx.merchantId,
          conversation.id,
          message.seq,
        );
        if (!reply) {
          // Taken over meanwhile, or another run will answer: the widget's polling picks it up.
          send({ type: "reply", message: null, mode: ctx.model ? "ai" : "scripted" });
          return;
        }
        const [stored] = await toChatMessages(ctx.db, ctx.merchantId, [reply.message]);
        send({ type: "reply", message: stored, mode: reply.mode });
      } catch (error) {
        console.error("chat: assistant run failed", error instanceof Error ? error.name : "unknown");
        send({ type: "error" });
      } finally {
        controller.close();
      }
    },
  });

  const headers = new Headers({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (issueCookie) headers.append("Set-Cookie", visitorCookieHeader(signVisitorId(visitorId, ctx.secret), secureCookie(ctx.appOrigin)));
  return new Response(stream, { status: 200, headers });
}

// ---------------------------------------------------------------------------
// GET /api/chat/messages?after=<seq>
// ---------------------------------------------------------------------------

/**
 * Without `after`: the last 30 messages, for when the widget opens. With
 * `after`: up to 50 messages newer than that seq, for polling (seller
 * replies and payment confirmations). Only the visitor's own conversation.
 */
export async function handleChatMessages(request: Request, ctx: ChatContext): Promise<Response> {
  const afterParam = new URL(request.url).searchParams.get("after");
  let after: number | null = null;
  if (afterParam !== null) {
    if (!/^\d{1,15}$/.test(afterParam)) return jsonError(400, "after must be a message number");
    after = Number(afterParam);
  }
  const mode: ChatMode = ctx.model ? "ai" : "scripted";

  const visitorId = readVisitorId(visitorCookieFrom(request), ctx.secret);
  const conversation = visitorId ? await findWebConversation(ctx.db, ctx.merchantId, visitorId) : null;
  if (!conversation) return json({ mode, messages: [] });
  if (conversation.customerId) {
    const buyer = await readBuyerSession(ctx.db, ctx.merchantId, cookieFrom(request, BUYER_COOKIE), ctx.secret);
    if (!ownedBy(conversation, buyer)) return json({ mode, messages: [] });
  }

  const rows =
    after === null
      ? await listMessages(ctx.db, ctx.merchantId, conversation.id, { limit: CHAT_HISTORY_LIMIT })
      : await ctx.db
          .select()
          .from(messages)
          .where(and(eq(messages.conversationId, conversation.id), gt(messages.seq, after)))
          .orderBy(asc(messages.seq))
          .limit(CHAT_POLL_LIMIT);
  return json({ mode, messages: await toChatMessages(ctx.db, ctx.merchantId, rows) });
}
