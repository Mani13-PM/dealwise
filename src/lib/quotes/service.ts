import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { CartError, evaluateRequest, getCart, nextNumber, randomPayCode, type DealFlags, type RequestedLine } from "@/lib/commerce";
import { appendMessage, setConversationStatus, setLeadStage, type Conversation, type Message } from "@/lib/conversations";
import type { Db } from "@/lib/db/client";
import {
  buyerAccounts,
  conversations,
  customers,
  leads,
  merchants,
  orderLineItems,
  orders,
  quoteLineItems,
  quotes,
  type Quote,
  type QuoteFlags,
  type QuoteLine,
  type QuoteReason,
} from "@/lib/db/schema";
import { formatMoney, isCurrency } from "@/lib/money";
import { listProducts, type Executor } from "@/lib/pim/service";
import { addDays, type DealDecision } from "@/lib/rules/engine";
import { getSalesPolicy } from "@/lib/rules/policy";
import type { CheckoutGateway, PaymentLinkGateway, PaymentLinkParams } from "@/lib/stripe";
import type Stripe from "stripe";

/**
 * Quotes (DW-10). Anything the shop's rules say needs the seller's approval
 * becomes a quote, priced only by the rules engine. The seller edits,
 * approves or rejects it in the dashboard; approvals never come from chat.
 * An approved quote becomes an order and a Stripe Payment Link limited to one
 * payment. A rejected quote's terms never reach the buyer (G18).
 */

export class QuoteError extends Error {
  constructor(
    public readonly code: "not_found" | "validation" | "refused" | "not_needed" | "already_pending" | "already_decided" | "changed" | "link_failed",
    public readonly issues: string[],
  ) {
    super(issues.join("; "));
    this.name = "QuoteError";
  }
}

export const QUOTE_NOTE_MAX = 1000;
/** Payment Links take at most 20 line items. */
export const QUOTE_MAX_LINES = 20;
export const QUOTE_MAX_QUANTITY = 500;
/** G18: what the buyer hears when the seller rejects without a message. Never the quote's terms. */
export const REJECT_DEFAULT_MESSAGE = "The shop can't offer that one. Everything in the shop is still available at the standard price, and I'm happy to help you choose.";
export const LINK_INACTIVE_MESSAGE = "This quote is closed: it has been paid or has expired. Ask the shop for a new one.";
/** Left in a WhatsApp chat when an approval or rejection couldn't be handed to the WhatsApp sender. */
export const QUOTE_WHATSAPP_FAILED_NOTE = "Not delivered on WhatsApp. Ask the buyer to message the shop to see it.";

export type WhatsAppSend = (conversationId: string, message: Message) => Promise<boolean>;
export type QuoteGateway = PaymentLinkGateway & Pick<CheckoutGateway, "freeShippingRateId">;

export interface QuoteLineInput {
  sku: string;
  size: string;
  colour: string;
  quantity: number;
}

export interface CreateQuoteInput {
  /** Defaults to the lines in the buyer's bag ("this, but 20 of them" is done by passing lines). */
  lines?: QuoteLineInput[];
  /** The discount the buyer asked for, in percent. */
  requestedPercent?: number;
  /** Customisation the buyer wants; makes the quote a custom order. */
  buyerNote?: string;
  /** Defaults to "at least the shop's bulk quantity". */
  bulk?: boolean;
  /** The buyer asked for a lower price without a number. */
  specialPrice?: boolean;
}

const today = (now: Date) => now.toISOString().slice(0, 10);
const endOfDay = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

function money(minor: number, currency: string) {
  return isCurrency(currency) ? formatMoney(minor, currency, "en-US") : `${currency} ${(minor / 100).toFixed(2)}`;
}

function reasonsOf(decision: DealDecision): QuoteReason[] {
  return decision.reasons.map((r) => ({ code: r.code, outcome: r.outcome, message: r.message, ...(r.sku ? { sku: r.sku } : {}) }));
}

function refusals(decision: DealDecision): string[] {
  const messages = decision.reasons.filter((r) => r.outcome === "refused").map((r) => r.message);
  return messages.length ? messages : [decision.primaryReason?.message ?? "The shop's rules don't allow this."];
}

function percentToBps(percent: number | undefined): number | undefined {
  if (percent === undefined) return undefined;
  if (!Number.isFinite(percent) || percent < 0 || percent > 90) throw new QuoteError("validation", ["Discount must be between 0% and 90%"]);
  return Math.round(percent * 100);
}

function cleanNote(note: string | undefined | null, field: string): string | null {
  const value = note?.trim() ?? "";
  if (value.length > QUOTE_NOTE_MAX) throw new QuoteError("validation", [`${field} can be at most ${QUOTE_NOTE_MAX} characters`]);
  return value || null;
}

/** The priced lines as stored rows, for quote_line_items and order_line_items alike. */
function pricedRows(decision: DealDecision) {
  return decision.lines.map((line, position) => ({
    productId: line.productId,
    productVersion: line.productVersion,
    variantId: line.variantId,
    sku: line.sku,
    name: line.name,
    size: line.size,
    colour: line.colour,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountBps: line.discountBps,
    lineTotal: line.lineTotal,
    position,
  }));
}

function lineRows(decision: DealDecision, quoteId: string) {
  return pricedRows(decision).map((row) => ({ ...row, quoteId }));
}

async function findConversation(db: Executor, merchantId: string, conversationId: string): Promise<Conversation> {
  const [row] = /^[0-9a-f-]{36}$/i.test(conversationId)
    ? await db.select().from(conversations).where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, conversationId)))
    : [];
  if (!row) throw new QuoteError("not_found", ["Conversation not found"]);
  return row;
}

async function lockQuote(db: Executor, merchantId: string, quoteId: string): Promise<Quote> {
  const [row] = /^[0-9a-f-]{36}$/i.test(quoteId) ? await db.select().from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.id, quoteId))).for("update") : [];
  if (!row) throw new QuoteError("not_found", ["Quote not found"]);
  return row;
}

async function quoteLines(db: Executor, quoteId: string): Promise<QuoteLine[]> {
  return db.select().from(quoteLineItems).where(eq(quoteLineItems.quoteId, quoteId)).orderBy(asc(quoteLineItems.position));
}

/** Stored lines back to requests against the current catalogue (product SKU from the product id). */
async function requestsFor(db: Executor, merchantId: string, lines: QuoteLine[], discountBps?: number): Promise<RequestedLine[]> {
  const skuById = new Map((await listProducts(db, merchantId, { includeInactive: true })).map((p) => [p.id, p.sku]));
  return lines.map((line) => {
    const sku = line.productId ? skuById.get(line.productId) : undefined;
    if (!sku) throw new QuoteError("refused", [`${line.name} is no longer in the catalogue.`]);
    return { sku, size: line.size, colour: line.colour, quantity: line.quantity, discountBps: discountBps ?? line.discountBps };
  });
}

/** The rules check for quotes: a product or size that has gone is a refusal with its reason, not a crash. */
async function evaluate(db: Executor, merchantId: string, conversation: Conversation, requested: RequestedLine[], flags: DealFlags): Promise<DealDecision> {
  try {
    return await evaluateRequest(db, merchantId, conversation, requested, flags);
  } catch (error) {
    if (error instanceof CartError) throw new QuoteError("refused", [error.message]);
    throw error;
  }
}

function flagsOf(quote: Quote) {
  const flags = quote.flags as QuoteFlags;
  return { bulkRequest: flags.bulkRequest, specialPrice: flags.specialPrice, custom: flags.custom };
}

async function sendOnWhatsApp(db: Executor, conversation: Conversation, message: Message, send: WhatsAppSend | undefined): Promise<boolean> {
  if (conversation.channel !== "whatsapp") return true;
  if (send) {
    try {
      if (await send(conversation.id, message)) return true;
    } catch (error) {
      console.warn(`[quotes] WhatsApp send failed: ${error instanceof Error ? error.name : "unknown"}`);
    }
  }
  await appendMessage(db, conversation.merchantId, conversation.id, { role: "system", text: QUOTE_WHATSAPP_FAILED_NOTE });
  return false;
}

// ---------------------------------------------------------------- create

/**
 * The assistant's request_quote tool. Only a deal that needs approval becomes
 * a quote: a refused one returns the reason, and an allowed one belongs in the
 * bag. One quote per chat waits for the seller at a time.
 */
export async function createQuote(db: Db, merchantId: string, conversationId: string, input: CreateQuoteInput, opts: { now?: Date } = {}): Promise<{ quote: Quote; handedOff: boolean }> {
  const now = opts.now ?? new Date();
  const discountBps = percentToBps(input.requestedPercent) ?? 0;
  const buyerNote = cleanNote(input.buyerNote, "Customisation details");
  return db.transaction(async (tx) => {
    const conversation = await findConversation(tx, merchantId, conversationId);
    const [waiting] = await tx.select({ number: quotes.number }).from(quotes)
      .where(and(eq(quotes.merchantId, merchantId), eq(quotes.conversationId, conversation.id), eq(quotes.status, "pending_approval")));
    if (waiting) throw new QuoteError("already_pending", [`Quote ${waiting.number} is already with the shop. The shop owner can change it before approving.`]);

    let requested: RequestedLine[];
    if (input.lines?.length) {
      requested = input.lines.map((l) => ({ sku: l.sku.trim(), size: l.size.trim(), colour: l.colour.trim(), quantity: l.quantity, discountBps }));
    } else {
      const cart = await getCart(tx as Db, merchantId, conversation.id);
      requested = (cart?.lines ?? []).map((l) => ({ sku: l.sku, size: l.size, colour: l.colour, quantity: l.quantity, discountBps: discountBps || l.discountBps }));
    }
    if (!requested.length) throw new QuoteError("validation", ["Which products, sizes, colours and how many of each?"]);
    if (requested.length > QUOTE_MAX_LINES) throw new QuoteError("validation", [`A quote can have at most ${QUOTE_MAX_LINES} lines`]);
    if (requested.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > QUOTE_MAX_QUANTITY)) {
      throw new QuoteError("validation", [`Each quantity must be from 1 to ${QUOTE_MAX_QUANTITY}`]);
    }

    const policy = await getSalesPolicy(tx, merchantId);
    const pieces = requested.reduce((sum, l) => sum + l.quantity, 0);
    const flags: QuoteFlags = {
      bulkRequest: input.bulk ?? pieces >= policy.minBulkQty,
      specialPrice: Boolean(input.specialPrice),
      custom: Boolean(buyerNote),
    };
    const decision = await evaluate(tx, merchantId, conversation, requested, { now, ...flags, checkNeededBy: true });
    if (decision.outcome === "refused") throw new QuoteError("refused", refusals(decision));
    if (decision.outcome === "allowed") throw new QuoteError("not_needed", ["This doesn't need the shop's approval: add it to the bag and pay straight away."]);

    const [lead] = await tx.select({ details: leads.details }).from(leads).where(and(eq(leads.merchantId, merchantId), eq(leads.conversationId, conversation.id)));
    const [quote] = await tx.insert(quotes).values({
      merchantId,
      conversationId: conversation.id,
      customerId: conversation.customerId,
      number: await nextNumber(tx, merchantId, "quote"),
      currency: decision.currency,
      subtotal: decision.subtotal,
      discountTotal: decision.discountTotal,
      total: decision.total,
      requestedDiscountBps: discountBps,
      flags: { ...flags, destination: lead?.details.destinationCountry ?? null },
      reasons: reasonsOf(decision),
      buyerNote,
      validUntil: addDays(today(now), policy.quoteValidityDays),
    }).returning();
    await tx.insert(quoteLineItems).values(lineRows(decision, quote.id));
    await setLeadStage(tx, merchantId, conversation.id, "quoted");
    if (decision.handoff) await setConversationStatus(tx, merchantId, conversation.id, "seller");
    return { quote, handedOff: decision.handoff };
  });
}

// ---------------------------------------------------------------- edit

export interface EditQuoteInput {
  /** New quantity per line id; 0 removes the line. Lines not listed keep theirs. */
  quantities?: Record<string, number>;
  /** One discount for every line, in percent. Omit to keep each line's. */
  discountPercent?: number;
  sellerNote?: string;
}

/**
 * The seller changes a waiting quote. The rules run again with the seller's
 * approval: approvals pass, but stock and the minimum price still apply. A
 * refused edit saves nothing and says why.
 */
export async function editQuote(db: Db, merchantId: string, quoteId: string, input: EditQuoteInput, opts: { now?: Date } = {}): Promise<Quote> {
  const discountBps = percentToBps(input.discountPercent);
  const sellerNote = cleanNote(input.sellerNote, "Note");
  return db.transaction(async (tx) => {
    const quote = await lockQuote(tx, merchantId, quoteId);
    if (quote.status !== "pending_approval") throw new QuoteError("already_decided", ["This quote has already been decided."]);
    const lines = await quoteLines(tx, quote.id);
    const kept: QuoteLine[] = [];
    for (const line of lines) {
      const next = input.quantities?.[line.id];
      if (next === undefined) {
        kept.push(line);
        continue;
      }
      if (!Number.isInteger(next) || next < 0 || next > QUOTE_MAX_QUANTITY) throw new QuoteError("validation", [`Each quantity must be from 0 to ${QUOTE_MAX_QUANTITY}`]);
      if (next > 0) kept.push({ ...line, quantity: next });
    }
    if (!kept.length) throw new QuoteError("validation", ["A quote needs at least one line. Reject it instead."]);
    const conversation = await findConversation(tx, merchantId, quote.conversationId);
    const decision = await evaluate(tx, merchantId, conversation, await requestsFor(tx, merchantId, kept, discountBps), {
      now: opts.now,
      ...flagsOf(quote),
      sellerApproved: true,
      checkNeededBy: true,
    });
    if (decision.outcome !== "allowed") throw new QuoteError("refused", refusals(decision));

    await tx.delete(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
    await tx.insert(quoteLineItems).values(lineRows(decision, quote.id));
    const [saved] = await tx.update(quotes).set({
      subtotal: decision.subtotal,
      discountTotal: decision.discountTotal,
      total: decision.total,
      reasons: reasonsOf(decision),
      ...(input.sellerNote !== undefined ? { sellerNote } : {}),
      updatedAt: new Date(),
    }).where(eq(quotes.id, quote.id)).returning();
    return saved;
  });
}

// ---------------------------------------------------------------- approve

export interface ApproveDeps {
  gateway: QuoteGateway;
  /** The shop's public origin, for the page shown after payment. */
  appBaseUrl: string;
  now?: Date;
  sendWhatsApp?: WhatsAppSend;
}

export interface ApproveResult {
  quote: Quote;
  /** False when the order was made but Stripe didn't create the link: retry with sendQuoteLink. */
  linked: boolean;
}

/**
 * Approves a waiting quote: a fresh rules check against the current catalogue
 * and stock, then the order, then the Payment Link (outside the transaction).
 * If the catalogue changed since the quote was saved, the new figures are
 * saved and the seller is asked to look again. A second approval (another
 * tab) gets `already_decided`.
 */
export async function approveQuote(db: Db, merchantId: string, quoteId: string, deps: ApproveDeps): Promise<ApproveResult> {
  const now = deps.now ?? new Date();
  const outcome = await db.transaction(async (tx) => {
    const quote = await lockQuote(tx, merchantId, quoteId);
    if (quote.status !== "pending_approval") throw new QuoteError("already_decided", ["This quote has already been decided."]);
    const lines = await quoteLines(tx, quote.id);
    const conversation = await findConversation(tx, merchantId, quote.conversationId);
    const decision = await evaluate(tx, merchantId, conversation, await requestsFor(tx, merchantId, lines), { now, ...flagsOf(quote), sellerApproved: true, checkNeededBy: true });
    if (decision.outcome !== "allowed") throw new QuoteError("refused", refusals(decision));

    const sameLines = decision.lines.length === lines.length && decision.lines.every((l, i) => l.lineTotal === lines[i].lineTotal && l.unitPrice === lines[i].unitPrice && l.quantity === lines[i].quantity);
    if (!sameLines || decision.total !== quote.total) {
      await tx.delete(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
      await tx.insert(quoteLineItems).values(lineRows(decision, quote.id));
      await tx.update(quotes).set({ subtotal: decision.subtotal, discountTotal: decision.discountTotal, total: decision.total, reasons: reasonsOf(decision), updatedAt: now })
        .where(eq(quotes.id, quote.id));
      return { kind: "changed" as const };
    }

    const policy = await getSalesPolicy(tx, merchantId);
    const validUntil = addDays(today(now), policy.quoteValidityDays);
    const [buyer] = quote.customerId
      ? await tx.select({ id: buyerAccounts.id }).from(buyerAccounts).where(and(eq(buyerAccounts.merchantId, merchantId), eq(buyerAccounts.customerId, quote.customerId)))
      : [];
    const [order] = await tx.insert(orders).values({
      merchantId,
      number: await nextNumber(tx, merchantId, "order"),
      customerId: quote.customerId,
      conversationId: quote.conversationId,
      buyerAccountId: buyer?.id ?? null,
      payCode: randomPayCode(),
      payExpiresAt: endOfDay(validUntil),
      status: "pending_payment",
      currency: decision.currency,
      subtotal: decision.subtotal,
      discountTotal: decision.discountTotal,
      total: decision.total,
      quoteId: quote.id,
    }).returning();
    await tx.insert(orderLineItems).values(pricedRows(decision).map((row) => ({ ...row, orderId: order.id })));
    await tx.update(quotes).set({ status: "approved", orderId: order.id, approvedAt: now, validUntil, reasons: reasonsOf(decision), updatedAt: now }).where(eq(quotes.id, quote.id));
    return { kind: "approved" as const };
  });
  if (outcome.kind === "changed") throw new QuoteError("changed", ["The catalogue changed since this quote was saved. Check the new total, then approve again."]);

  try {
    return { quote: await sendQuoteLink(db, merchantId, quoteId, deps), linked: true };
  } catch (error) {
    if (!(error instanceof QuoteError) || error.code !== "link_failed") throw error;
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, quoteId));
    return { quote, linked: false };
  }
}

/**
 * Makes the approved quote's Payment Link and tells the buyer. Also the
 * "Retry link" button: the idempotency key is the order id, so a retry never
 * makes a second link.
 */
export async function sendQuoteLink(db: Db, merchantId: string, quoteId: string, deps: ApproveDeps): Promise<Quote> {
  const [quote] = /^[0-9a-f-]{36}$/i.test(quoteId) ? await db.select().from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.id, quoteId))) : [];
  if (!quote) throw new QuoteError("not_found", ["Quote not found"]);
  if (quote.status !== "approved" || !quote.orderId) throw new QuoteError("already_decided", ["Only an approved quote without a link can get one."]);
  const [order] = await db.select().from(orders).where(and(eq(orders.merchantId, merchantId), eq(orders.id, quote.orderId)));
  const [merchant] = await db.select({ countriesServed: merchants.countriesServed }).from(merchants).where(eq(merchants.id, merchantId));
  if (!order?.payCode || !merchant?.countriesServed.length) throw new QuoteError("not_found", ["The quote's order is missing."]);
  const lines = await db.select().from(orderLineItems).where(eq(orderLineItems.orderId, order.id)).orderBy(asc(orderLineItems.position));

  let link: { id: string; url: string };
  try {
    const currency = order.currency.toLowerCase();
    const metadata = { order_id: order.id, merchant_id: merchantId, quote_id: quote.id };
    const params: PaymentLinkParams = {
      currency,
      // G9: one Stripe line per order line, quantity 1, amount = our line total, so Stripe's total equals ours.
      line_items: lines.map((line) => ({
        quantity: 1,
        price_data: { currency, unit_amount: line.lineTotal, product_data: { name: `${line.name} · ${line.size} · ${line.colour} × ${line.quantity}` } },
      })),
      restrictions: { completed_sessions: { limit: 1 } },
      shipping_address_collection: { allowed_countries: merchant.countriesServed as Stripe.PaymentLinkCreateParams.ShippingAddressCollection.AllowedCountry[] },
      shipping_options: [{ shipping_rate: await deps.gateway.freeShippingRateId() }],
      // G15: the order id on the payment too; the webhook matches the order by the link id.
      payment_intent_data: { metadata },
      metadata,
      after_completion: { type: "redirect", redirect: { url: `${new URL(deps.appBaseUrl).origin}/pay/${order.payCode}/thanks` } },
      inactive_message: LINK_INACTIVE_MESSAGE,
    };
    link = await deps.gateway.createPaymentLink(params, `plink:${order.id}`);
  } catch (error) {
    console.warn(`[quotes] Payment Link failed: ${error instanceof Error ? error.name : "unknown"}`);
    throw new QuoteError("link_failed", ["Stripe didn't create the Payment Link. The quote is approved: try the link again."]);
  }

  const { saved, message, conversation } = await db.transaction(async (tx) => {
    const [saved] = await tx.update(quotes).set({ status: "sent", stripePaymentLinkId: link.id, paymentLinkUrl: link.url, updatedAt: new Date() })
      .where(and(eq(quotes.id, quote.id), eq(quotes.status, "approved"))).returning();
    if (!saved) throw new QuoteError("already_decided", ["This quote has already been sent."]);
    await tx.update(orders).set({ stripePaymentLinkId: link.id, updatedAt: new Date() }).where(eq(orders.id, order.id));
    const conversation = await findConversation(tx, merchantId, quote.conversationId);
    const { message } = await appendMessage(tx, merchantId, conversation.id, {
      role: "assistant",
      text: `Good news: your quote ${quote.number} is approved. The total is ${money(order.total, order.currency)} with free delivery. Pay securely with the link below; it works until ${saved.validUntil}.`,
      cards: [{ type: "payment", url: `/pay/${order.payCode}` }],
    });
    return { saved, message, conversation };
  });
  await sendOnWhatsApp(db, conversation, message, deps.sendWhatsApp);
  return saved;
}

// ---------------------------------------------------------------- reject

/**
 * Rejects a waiting quote. The buyer gets the seller's message or a neutral
 * line, never the quote's terms (G18), and the assistant carries on.
 */
export async function rejectQuote(db: Db, merchantId: string, quoteId: string, opts: { message?: string; sendWhatsApp?: WhatsAppSend; now?: Date } = {}): Promise<Quote> {
  const text = cleanNote(opts.message, "Message") ?? REJECT_DEFAULT_MESSAGE;
  const now = opts.now ?? new Date();
  const { saved, message, conversation } = await db.transaction(async (tx) => {
    const quote = await lockQuote(tx, merchantId, quoteId);
    if (quote.status !== "pending_approval") throw new QuoteError("already_decided", ["This quote has already been decided."]);
    const [saved] = await tx.update(quotes).set({ status: "rejected", rejectedAt: now, updatedAt: now }).where(eq(quotes.id, quote.id)).returning();
    const conversation = await findConversation(tx, merchantId, quote.conversationId);
    const { message } = await appendMessage(tx, merchantId, conversation.id, { role: "assistant", text });
    // Back from "quoted": the buyer is still qualified. (setLeadStage only moves forward.)
    await tx.update(leads).set({ stage: "qualified", updatedAt: now }).where(and(eq(leads.merchantId, merchantId), eq(leads.conversationId, conversation.id), eq(leads.stage, "quoted")));
    if (conversation.status === "seller") await setConversationStatus(tx, merchantId, conversation.id, "assistant");
    return { saved, message, conversation };
  });
  await sendOnWhatsApp(db, conversation, message, opts.sendWhatsApp);
  return saved;
}

// ---------------------------------------------------------------- expiry and links

/**
 * Sent quotes past their date expire with their order; a quote whose order the
 * seller cancelled is cancelled. Runs on the Quotes page and after each Stripe
 * webhook. The links themselves are switched off by deactivateClosedLinks.
 */
export async function expireQuotes(db: Db, merchantId: string, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx.select({ id: quotes.id, orderId: quotes.orderId }).from(quotes)
      .where(and(eq(quotes.merchantId, merchantId), inArray(quotes.status, ["approved", "sent"]), lt(quotes.validUntil, today(now))))
      .for("update");
    for (const quote of due) {
      await tx.update(quotes).set({ status: "expired", updatedAt: now }).where(eq(quotes.id, quote.id));
      if (quote.orderId) await tx.update(orders).set({ status: "expired", updatedAt: now }).where(and(eq(orders.id, quote.orderId), eq(orders.status, "pending_payment")));
    }
    const cancelled = await tx.select({ id: quotes.id }).from(quotes)
      .innerJoin(orders, eq(orders.id, quotes.orderId))
      .where(and(eq(quotes.merchantId, merchantId), inArray(quotes.status, ["approved", "sent"]), eq(orders.status, "cancelled")));
    if (cancelled.length) await tx.update(quotes).set({ status: "cancelled", updatedAt: now }).where(inArray(quotes.id, cancelled.map((q) => q.id)));
    return due.length + cancelled.length;
  });
}

/**
 * Switches off the Payment Links of paid, expired and cancelled quotes. A
 * failure leaves the link for the next run (after each Stripe webhook and on
 * the Quotes page). One payment already closes a link (restrictions), so this
 * mostly matters for expiry.
 */
export async function deactivateClosedLinks(db: Db, gateway: PaymentLinkGateway, opts: { merchantId?: string; now?: Date } = {}): Promise<{ deactivated: number; failed: number }> {
  const rows = await db.select({ id: quotes.id, linkId: quotes.stripePaymentLinkId }).from(quotes)
    .where(and(
      opts.merchantId ? eq(quotes.merchantId, opts.merchantId) : undefined,
      inArray(quotes.status, ["paid", "expired", "cancelled"]),
      isNotNull(quotes.stripePaymentLinkId),
      isNull(quotes.linkDeactivatedAt),
    ))
    .limit(50);
  let deactivated = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await gateway.deactivatePaymentLink(row.linkId!);
      await db.update(quotes).set({ linkDeactivatedAt: opts.now ?? new Date() }).where(eq(quotes.id, row.id));
      deactivated++;
    } catch {
      failed++;
    }
  }
  return { deactivated, failed };
}

/** Called by the DW-11 webhook inside its transaction when a quote's order is paid. */
export async function markQuotePaid(tx: Executor, quoteId: string): Promise<void> {
  await tx.update(quotes).set({ status: "paid", updatedAt: new Date() }).where(and(eq(quotes.id, quoteId), inArray(quotes.status, ["approved", "sent", "expired", "cancelled"])));
}

// ---------------------------------------------------------------- views

export const QUOTE_STATUS_LABELS: Record<Quote["status"], string> = {
  pending_approval: "Waiting for you",
  approved: "Approved, link not sent",
  rejected: "Rejected",
  sent: "Sent to buyer",
  paid: "Paid",
  expired: "Expired",
  cancelled: "Cancelled",
};

export type QuoteFilter = "pending" | "open" | "all";

export interface QuoteRow {
  id: string;
  number: string;
  status: Quote["status"];
  customerName: string;
  channel: Conversation["channel"];
  currency: string;
  total: number;
  pieces: number;
  validUntil: string;
  createdAt: Date;
}

export async function listQuotes(db: Executor, merchantId: string, opts: { filter?: QuoteFilter } = {}): Promise<QuoteRow[]> {
  const filter = opts.filter ?? "pending";
  const statuses: Quote["status"][] | null = filter === "pending" ? ["pending_approval"] : filter === "open" ? ["pending_approval", "approved", "sent"] : null;
  const rows = await db
    .select({
      id: quotes.id,
      number: quotes.number,
      status: quotes.status,
      customerName: customers.name,
      channel: conversations.channel,
      currency: quotes.currency,
      total: quotes.total,
      validUntil: quotes.validUntil,
      createdAt: quotes.createdAt,
      pieces: sql<number>`(select coalesce(sum(${quoteLineItems.quantity}), 0)::int from ${quoteLineItems} where ${quoteLineItems.quoteId} = ${quotes.id})`,
    })
    .from(quotes)
    .innerJoin(conversations, eq(conversations.id, quotes.conversationId))
    .leftJoin(customers, eq(customers.id, quotes.customerId))
    .where(and(eq(quotes.merchantId, merchantId), statuses ? inArray(quotes.status, statuses) : undefined))
    .orderBy(desc(quotes.createdAt))
    .limit(50);
  return rows.map((r) => ({ ...r, customerName: r.customerName || "Guest", pieces: Number(r.pieces) }));
}

export async function pendingQuoteCount(db: Executor, merchantId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.status, "pending_approval")));
  return Number(row?.n ?? 0);
}

export interface QuoteDetail {
  quote: Quote;
  lines: QuoteLine[];
  customerName: string;
  channel: Conversation["channel"];
  /** The buyer's /pay link once the quote has an order. */
  payPath: string | null;
  orderNumber: string | null;
}

export async function getQuote(db: Executor, merchantId: string, quoteId: string): Promise<QuoteDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(quoteId)) return null;
  const [row] = await db
    .select({ quote: quotes, customerName: customers.name, channel: conversations.channel })
    .from(quotes)
    .innerJoin(conversations, eq(conversations.id, quotes.conversationId))
    .leftJoin(customers, eq(customers.id, quotes.customerId))
    .where(and(eq(quotes.merchantId, merchantId), eq(quotes.id, quoteId)));
  if (!row) return null;
  const [order] = row.quote.orderId ? await db.select({ payCode: orders.payCode, number: orders.number }).from(orders).where(eq(orders.id, row.quote.orderId)) : [];
  return {
    quote: row.quote,
    lines: await quoteLines(db, row.quote.id),
    customerName: row.customerName || "Guest",
    channel: row.channel,
    payPath: order?.payCode && row.quote.status === "sent" ? `/pay/${order.payCode}` : null,
    orderNumber: order?.number ?? null,
  };
}

/** The quote card in chat: number and a status the buyer may see. Never a price before approval. */
export const BUYER_QUOTE_STATUS: Record<Quote["status"], string> = {
  pending_approval: "With the shop for approval",
  approved: "Approved",
  rejected: "Not approved",
  sent: "Approved: payment link sent",
  paid: "Paid",
  expired: "Expired",
  cancelled: "Cancelled",
};
