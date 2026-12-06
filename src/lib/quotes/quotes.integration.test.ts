import { and, asc, eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addToCart, openPayLink } from "@/lib/commerce";
import { getLead, getOrCreateConversation, setConversationStatus, setLeadStage } from "@/lib/conversations";
import type { DbHandle } from "@/lib/db/client";
import { conversations, leads, messages, orderLineItems, orders, productVariants, products, quoteLineItems, quotes, salesPolicies } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { applyBasisPointsHalfUp } from "@/lib/money";
import { listProducts } from "@/lib/pim/service";
import { FakeStripe } from "@/lib/stripe/gateway";
import { receiveStripeWebhook } from "@/lib/stripe/webhook";
import { toChatMessages } from "@/lib/storefront/chat";
import { createTestDb } from "@/test/db";
import {
  approveQuote,
  createQuote,
  deactivateClosedLinks,
  editQuote,
  expireQuotes,
  getQuote,
  listQuotes,
  markQuotePaid,
  pendingQuoteCount,
  QUOTE_WHATSAPP_FAILED_NOTE,
  QuoteError,
  REJECT_DEFAULT_MESSAGE,
  rejectQuote,
  sendQuoteLink,
  type WhatsAppSend,
} from "./index";

vi.mock("server-only", () => ({}));

/**
 * DW-10 quotes against PGlite with Stripe faked: the ticket's eight tests and
 * the edge cases (two approvals, stock gone, link failure and retry, a
 * catalogue change before approval, payment through the link).
 */

const SECRET = "whsec_dealwise_dw10_test_secret";
const BASE = "https://shop.example";
let handle: DbHandle;
let merchantId: string;
let item: { productId: string; variantId: string; sku: string; size: string; colour: string; price: number; minPrice: number };

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  const product = (await listProducts(handle.db, merchantId)).find((p) => !p.madeToOrder && p.active && p.stock.some((v) => v.stock > 0));
  if (!product) throw new Error("Seeded catalogue has no in-stock product.");
  const stock = product.stock.find((v) => v.stock > 0)!;
  const [variant] = await handle.db.select().from(productVariants)
    .where(and(eq(productVariants.productId, product.id), eq(productVariants.size, stock.size), eq(productVariants.colour, stock.colour)));
  // A known floor and plenty of stock, so the figures below are exact.
  const minPrice = Math.round(product.price * 0.6);
  await handle.db.update(products).set({ minPrice }).where(eq(products.id, product.id));
  await handle.db.update(productVariants).set({ stock: 1000 }).where(eq(productVariants.id, variant.id));
  item = { productId: product.id, variantId: variant.id, sku: product.sku, size: stock.size, colour: stock.colour, price: product.price, minPrice };
});
afterAll(async () => handle.close());

beforeEach(async () => {
  await handle.db.update(productVariants).set({ stock: 1000 }).where(eq(productVariants.id, item.variantId));
  await handle.db.update(products).set({ price: item.price, active: true }).where(eq(products.id, item.productId));
});

async function chat(label: string, channel: "web" | "whatsapp" = "web") {
  const externalId = channel === "whatsapp" ? `1555${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}` : `dw10-${label}-${crypto.randomUUID()}`;
  return getOrCreateConversation(handle.db, merchantId, { channel, externalId });
}

const line = (quantity: number) => ({ sku: item.sku, size: item.size, colour: item.colour, quantity });

async function bulkQuote(label: string, quantity = 20, percent = 10, channel: "web" | "whatsapp" = "web") {
  const conversation = await chat(label, channel);
  const { quote } = await createQuote(handle.db, merchantId, conversation.id, { lines: [line(quantity)], requestedPercent: percent });
  return { conversation, quote };
}

async function chatMessages(conversationId: string) {
  return handle.db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.seq));
}

async function quoteRow(id: string) {
  const [row] = await handle.db.select().from(quotes).where(eq(quotes.id, id));
  return row;
}

async function orderRow(id: string) {
  const [row] = await handle.db.select().from(orders).where(eq(orders.id, id));
  return row;
}

const deps = (gateway: FakeStripe, extra: Partial<Parameters<typeof approveQuote>[3]> = {}) => ({ gateway, appBaseUrl: `${BASE}/some/page`, ...extra });

function linkPaidEvent(linkId: string, order: { id: string; total: number }, quoteId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `evt_${crypto.randomUUID().replaceAll("-", "")}`,
    object: "event",
    api_version: "2026-11-18.endive",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "checkout.session.completed",
    data: {
      object: {
        id: `cs_test_${crypto.randomUUID().replaceAll("-", "")}`,
        object: "checkout.session",
        mode: "payment",
        status: "complete",
        payment_status: "paid",
        client_reference_id: null,
        payment_link: linkId,
        metadata: { order_id: order.id, merchant_id: merchantId, quote_id: quoteId },
        payment_intent: `pi_${crypto.randomUUID().replaceAll("-", "")}`,
        currency: "usd",
        amount_total: order.total,
        collected_information: { shipping_details: { address: { country: "US" } } },
        ...overrides,
      },
    },
  };
}

async function sendEvent(event: unknown) {
  const body = JSON.stringify(event);
  return receiveStripeWebhook(handle.db, Buffer.from(body), Stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET }), { shop: SECRET });
}

describe("DW-10 creating a quote", () => {
  it("1. 20 pieces at 10% becomes a quote waiting for approval, priced by code, and the buyer's card shows no price", async () => {
    const { conversation, quote } = await bulkQuote("create");
    const gross = item.price * 20;
    const discount = applyBasisPointsHalfUp(gross, 1000);
    expect(quote).toMatchObject({ status: "pending_approval", number: expect.stringMatching(/^Q-\d+$/), subtotal: gross, discountTotal: discount, total: gross - discount, requestedDiscountBps: 1000, currency: "USD" });
    expect(quote.flags).toMatchObject({ bulkRequest: true, specialPrice: false, custom: false });
    expect(quote.reasons.map((r) => r.code)).toContain("bulk_needs_approval");
    const lines = await handle.db.select().from(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
    expect(lines).toEqual([expect.objectContaining({ sku: expect.stringContaining(item.sku), quantity: 20, unitPrice: item.price, discountBps: 1000, lineTotal: gross - discount })]);
    expect(quote.validUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await getLead(handle.db, merchantId, conversation.id)).stage).toBe("quoted");
    expect(await pendingQuoteCount(handle.db, merchantId)).toBeGreaterThan(0);

    // The chat card: number, status and pieces; no total before approval.
    const [card] = await toChatMessages(handle.db, merchantId, [{ ...(await fakeMessage(conversation.id, quote.id)) }]);
    expect(card.cards).toEqual([{ type: "quote", number: quote.number, status: "pending_approval", statusLabel: "With the shop for approval", itemCount: 20, totalFormatted: null }]);
  });

  it("2. a bulk request under the minimum is refused with the reason and saves no quote", async () => {
    const conversation = await chat("moq");
    const error = await createQuote(handle.db, merchantId, conversation.id, { lines: [line(5)], bulk: true }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(QuoteError);
    expect(error).toMatchObject({ code: "refused", issues: ["Bulk pricing starts at 10 pieces."] });
    expect(await handle.db.select().from(quotes).where(eq(quotes.conversationId, conversation.id))).toEqual([]);
  });

  it("refuses a discount over the shop's limit or below the minimum price, and sends what the rules allow to the bag", async () => {
    const over = await chat("over-max");
    await expect(createQuote(handle.db, merchantId, over.id, { lines: [line(20)], requestedPercent: 35 })).rejects.toMatchObject({ code: "refused" });
    // The floor is 60% of the price: with the approval limit raised to 50%, a 45% discount is refused by the floor alone.
    await handle.db.update(salesPolicies).set({ maxApprovalDiscountBps: 5000 }).where(eq(salesPolicies.merchantId, merchantId));
    try {
      const error = await createQuote(handle.db, merchantId, over.id, { lines: [line(20)], requestedPercent: 45 }).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: "refused" });
      expect((error as QuoteError).issues.join(" ")).toMatch(/cannot go below/);
    } finally {
      await handle.db.update(salesPolicies).set({ maxApprovalDiscountBps: 3000 }).where(eq(salesPolicies.merchantId, merchantId));
    }
    const small = await chat("not-needed");
    await expect(createQuote(handle.db, merchantId, small.id, { lines: [line(2)] })).rejects.toMatchObject({ code: "not_needed" });
    expect(await handle.db.select().from(quotes).where(eq(quotes.conversationId, over.id))).toEqual([]);
  });

  it("validates the request before touching the rules", async () => {
    const conversation = await chat("validate");
    await expect(createQuote(handle.db, merchantId, conversation.id, {})).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: [line(0)] })).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: [line(501)] })).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: Array.from({ length: 21 }, () => line(1)) })).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: [line(20)], requestedPercent: 91 })).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: [line(20)], buyerNote: "x".repeat(1001) })).rejects.toMatchObject({ code: "validation" });
    await expect(createQuote(handle.db, merchantId, conversation.id, { lines: [{ ...line(20), sku: "NO-999" }] })).rejects.toMatchObject({ code: "refused" });
    await expect(createQuote(handle.db, merchantId, crypto.randomUUID(), { lines: [line(20)] })).rejects.toMatchObject({ code: "not_found" });
  });

  it("quotes the bag when no lines are given, marks custom work, and keeps one waiting quote per chat", async () => {
    const conversation = await chat("bag");
    await addToCart(handle.db, merchantId, conversation.id, line(2));
    const { quote } = await createQuote(handle.db, merchantId, conversation.id, { buyerNote: "  Longer sleeves, please  " });
    expect(quote).toMatchObject({ buyerNote: "Longer sleeves, please", flags: expect.objectContaining({ custom: true, bulkRequest: false }) });
    expect(quote.reasons.map((r) => r.code)).toContain("custom_order");
    const again = await createQuote(handle.db, merchantId, conversation.id, { lines: [line(20)] }).catch((e: unknown) => e);
    expect(again).toMatchObject({ code: "already_pending", issues: [expect.stringContaining(quote.number)] });
  });

  it("hands the chat to the seller when the destination isn't served", async () => {
    const conversation = await chat("destination");
    await getLead(handle.db, merchantId, conversation.id);
    await handle.db.update(leads).set({ details: { destinationCountry: "JP" } }).where(eq(leads.conversationId, conversation.id));
    const result = await createQuote(handle.db, merchantId, conversation.id, { lines: [line(20)] });
    expect(result.handedOff).toBe(true);
    expect(result.quote.flags).toMatchObject({ destination: "JP" });
  });
});

/** A stored assistant message carrying a quote card, as the request_quote tool leaves it. */
async function fakeMessage(conversationId: string, quoteId: string) {
  const [row] = await handle.db.insert(messages).values({ merchantId, conversationId, role: "assistant", text: "Sent to the shop.", cards: [{ type: "quote", quoteId }] }).returning();
  return row;
}

describe("DW-10 the seller's decision", () => {
  it("3. approving makes a pending-payment order and a one-use Payment Link whose lines add up to the total", async () => {
    const { conversation, quote } = await bulkQuote("approve");
    const gateway = new FakeStripe();
    const now = new Date();
    const result = await approveQuote(handle.db, merchantId, quote.id, deps(gateway, { now }));
    expect(result.linked).toBe(true);
    expect(result.quote).toMatchObject({ status: "sent", stripePaymentLinkId: expect.stringMatching(/^plink_mock_/), paymentLinkUrl: expect.any(String), approvedAt: now });

    const order = await orderRow(result.quote.orderId!);
    expect(order).toMatchObject({ status: "pending_payment", number: expect.stringMatching(/^ORD-\d+$/), quoteId: quote.id, total: quote.total, subtotal: quote.subtotal, discountTotal: quote.discountTotal, stripePaymentLinkId: result.quote.stripePaymentLinkId, conversationId: conversation.id });
    expect(order.payExpiresAt?.toISOString()).toBe(`${result.quote.validUntil}T23:59:59.999Z`);
    const orderLines = await handle.db.select().from(orderLineItems).where(eq(orderLineItems.orderId, order.id));
    expect(orderLines).toEqual([expect.objectContaining({ quantity: 20, lineTotal: quote.total })]);

    expect(gateway.links).toHaveLength(1);
    const { params, idempotencyKey } = gateway.links[0];
    expect(idempotencyKey).toBe(`plink:${order.id}`);
    expect(params.restrictions).toEqual({ completed_sessions: { limit: 1 } });
    expect(params.metadata).toEqual({ order_id: order.id, merchant_id: merchantId, quote_id: quote.id });
    expect(params.payment_intent_data?.metadata).toEqual(params.metadata);
    expect(params.shipping_options).toEqual([{ shipping_rate: "shr_mock_free_delivery" }]);
    expect(params.shipping_address_collection?.allowed_countries).toEqual(expect.arrayContaining(["US", "GB", "CA", "AU"]));
    expect(params.after_completion).toEqual({ type: "redirect", redirect: { url: `${BASE}/pay/${order.payCode}/thanks` } });
    expect(params.line_items!.every((l) => l.quantity === 1 && l.price_data?.currency === "usd")).toBe(true);
    expect(params.line_items!.reduce((sum, l) => sum + (l.price_data?.unit_amount ?? 0), 0)).toBe(order.total);
    expect(params.line_items![0].price_data?.product_data?.name).toMatch(/× 20$/);

    // The buyer gets the approval and the shop's own pay link; the pay link opens the Payment Link.
    const last = (await chatMessages(conversation.id)).at(-1)!;
    expect(last).toMatchObject({ role: "assistant", cards: [{ type: "payment", url: `/pay/${order.payCode}` }] });
    expect(last.text).toContain(quote.number);
    expect(last.text).toContain(result.quote.validUntil);
    expect(await openPayLink(handle.db, merchantId, order.payCode!, { gateway, appBaseUrl: BASE })).toEqual({ kind: "link", url: result.quote.paymentLinkUrl });

    // Now the chat card shows the approved total.
    const [card] = await toChatMessages(handle.db, merchantId, [await fakeMessage(conversation.id, quote.id)]);
    expect(card.cards[0]).toMatchObject({ type: "quote", status: "sent", totalFormatted: expect.stringMatching(/^\$/) });
    const view = await getQuote(handle.db, merchantId, quote.id);
    expect(view).toMatchObject({ payPath: `/pay/${order.payCode}`, orderNumber: order.number });
  });

  it("4. rejecting sends the neutral line or the seller's message, never the terms, and the assistant carries on", async () => {
    const { conversation, quote } = await bulkQuote("reject");
    await setConversationStatus(handle.db, merchantId, conversation.id, "seller");
    const rejected = await rejectQuote(handle.db, merchantId, quote.id);
    expect(rejected).toMatchObject({ status: "rejected", rejectedAt: expect.any(Date) });
    const last = (await chatMessages(conversation.id)).at(-1)!;
    expect(last).toMatchObject({ role: "assistant", text: REJECT_DEFAULT_MESSAGE, cards: [] });
    expect(last.text).not.toMatch(/\$|\d+%|Q-\d/);
    expect((await getLead(handle.db, merchantId, conversation.id)).stage).toBe("qualified");
    const [conv] = await handle.db.select().from(conversations).where(eq(conversations.id, conversation.id));
    expect(conv.status).toBe("assistant");

    const second = await bulkQuote("reject-note");
    await rejectQuote(handle.db, merchantId, second.quote.id, { message: "  We can do 5% on 30 pieces; ask me again.  " });
    expect((await chatMessages(second.conversation.id)).at(-1)!.text).toBe("We can do 5% on 30 pieces; ask me again.");
    await expect(rejectQuote(handle.db, merchantId, second.quote.id)).rejects.toMatchObject({ code: "already_decided" });
  });

  it("rejecting a quote whose lead moved on leaves the lead's stage alone", async () => {
    const { conversation, quote } = await bulkQuote("reject-won");
    await setLeadStage(handle.db, merchantId, conversation.id, "won");
    await rejectQuote(handle.db, merchantId, quote.id);
    expect((await getLead(handle.db, merchantId, conversation.id)).stage).toBe("won");
  });

  it("5. a pending or rejected quote never gets a Payment Link", async () => {
    const gateway = new FakeStripe();
    const pending = await bulkQuote("no-link-pending");
    await expect(sendQuoteLink(handle.db, merchantId, pending.quote.id, deps(gateway))).rejects.toMatchObject({ code: "already_decided" });
    const rejected = await bulkQuote("no-link-rejected");
    await rejectQuote(handle.db, merchantId, rejected.quote.id);
    await expect(sendQuoteLink(handle.db, merchantId, rejected.quote.id, deps(gateway))).rejects.toMatchObject({ code: "already_decided" });
    await expect(approveQuote(handle.db, merchantId, rejected.quote.id, deps(gateway))).rejects.toMatchObject({ code: "already_decided" });
    await expect(sendQuoteLink(handle.db, merchantId, "not-a-uuid", deps(gateway))).rejects.toMatchObject({ code: "not_found" });
    await expect(approveQuote(handle.db, merchantId, crypto.randomUUID(), deps(gateway))).rejects.toMatchObject({ code: "not_found" });
    expect(gateway.links).toEqual([]);
    expect((await quoteRow(rejected.quote.id)).orderId).toBeNull();
  });

  it("6. approving after the stock ran out is refused with the reason, and nothing is made", async () => {
    const { quote } = await bulkQuote("stock");
    await handle.db.update(productVariants).set({ stock: 5 }).where(eq(productVariants.id, item.variantId));
    const gateway = new FakeStripe();
    const error = await approveQuote(handle.db, merchantId, quote.id, deps(gateway)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "refused", issues: [expect.stringMatching(/^Only 5 of /)] });
    expect(await quoteRow(quote.id)).toMatchObject({ status: "pending_approval", orderId: null });
    expect(await handle.db.select().from(orders).where(eq(orders.quoteId, quote.id))).toEqual([]);
    expect(gateway.links).toEqual([]);
  });

  it("a product taken off sale before approval is a refusal, not a crash", async () => {
    const { quote } = await bulkQuote("inactive");
    await handle.db.update(products).set({ active: false }).where(eq(products.id, item.productId));
    await expect(approveQuote(handle.db, merchantId, quote.id, deps(new FakeStripe()))).rejects.toMatchObject({ code: "refused" });
  });

  it("the second of two approvals gets already_decided and only one order and link exist", async () => {
    const { quote } = await bulkQuote("twice");
    const gateway = new FakeStripe();
    const results = await Promise.allSettled([approveQuote(handle.db, merchantId, quote.id, deps(gateway)), approveQuote(handle.db, merchantId, quote.id, deps(gateway))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.objectContaining({ code: "already_decided" }) });
    expect(await handle.db.select().from(orders).where(eq(orders.quoteId, quote.id))).toHaveLength(1);
    expect(gateway.links).toHaveLength(1);
  });

  it("a price change since the quote saves the new figures and asks the seller to check before approving", async () => {
    const { quote } = await bulkQuote("changed");
    await handle.db.update(products).set({ price: item.price + 1000 }).where(eq(products.id, item.productId));
    const gateway = new FakeStripe();
    await expect(approveQuote(handle.db, merchantId, quote.id, deps(gateway))).rejects.toMatchObject({ code: "changed" });
    const saved = await quoteRow(quote.id);
    const gross = (item.price + 1000) * 20;
    expect(saved).toMatchObject({ status: "pending_approval", subtotal: gross, total: gross - applyBasisPointsHalfUp(gross, 1000), orderId: null });
    expect(gateway.links).toEqual([]);
    // Approving the new figures works.
    expect((await approveQuote(handle.db, merchantId, quote.id, deps(gateway))).quote.total).toBe(saved.total);
  });

  it("a Payment Link failure leaves the quote approved with its order; the retry makes one link with the same key", async () => {
    const { conversation, quote } = await bulkQuote("retry");
    const gateway = new FakeStripe();
    gateway.failLinks.push(new Error("Stripe is down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = await approveQuote(handle.db, merchantId, quote.id, deps(gateway));
    expect(warn).toHaveBeenCalledWith("[quotes] Payment Link failed: Error");
    warn.mockRestore();
    expect(first).toMatchObject({ linked: false, quote: { status: "approved", orderId: expect.any(String), stripePaymentLinkId: null } });
    const before = (await chatMessages(conversation.id)).length;
    const order = await orderRow(first.quote.orderId!);
    expect(await openPayLink(handle.db, merchantId, order.payCode!, { gateway, appBaseUrl: BASE })).toEqual({ kind: "unavailable" });

    const retried = await sendQuoteLink(handle.db, merchantId, quote.id, deps(gateway));
    expect(retried.status).toBe("sent");
    expect(gateway.links).toHaveLength(1);
    expect(gateway.links[0].idempotencyKey).toBe(`plink:${order.id}`);
    expect((await chatMessages(conversation.id)).length).toBe(before + 1);
    await expect(sendQuoteLink(handle.db, merchantId, quote.id, deps(gateway))).rejects.toMatchObject({ code: "already_decided" });
  });

  it("the seller edits a waiting quote: approvals pass, but stock and the floor still apply, and a refused edit saves nothing", async () => {
    const { quote } = await bulkQuote("edit");
    const [stored] = await handle.db.select().from(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
    const edited = await editQuote(handle.db, merchantId, quote.id, { quantities: { [stored.id]: 30 }, discountPercent: 20, sellerNote: " Regular stockist " });
    const gross = item.price * 30;
    expect(edited).toMatchObject({ subtotal: gross, discountTotal: applyBasisPointsHalfUp(gross, 2000), total: gross - applyBasisPointsHalfUp(gross, 2000), sellerNote: "Regular stockist", status: "pending_approval" });
    const [line30] = await handle.db.select().from(quoteLineItems).where(eq(quoteLineItems.quoteId, quote.id));
    expect(line30).toMatchObject({ quantity: 30, discountBps: 2000 });

    await expect(editQuote(handle.db, merchantId, quote.id, { discountPercent: 31 })).rejects.toMatchObject({ code: "refused" });
    await expect(editQuote(handle.db, merchantId, quote.id, { quantities: { [line30.id]: 1001 } })).rejects.toMatchObject({ code: "validation" });
    await handle.db.update(productVariants).set({ stock: 25 }).where(eq(productVariants.id, item.variantId));
    await expect(editQuote(handle.db, merchantId, quote.id, { quantities: { [line30.id]: 40 } })).rejects.toMatchObject({ code: "refused" });
    await expect(editQuote(handle.db, merchantId, quote.id, { quantities: { [line30.id]: 0 } })).rejects.toMatchObject({ code: "validation" });
    await expect(editQuote(handle.db, merchantId, quote.id, { sellerNote: "x".repeat(1001) })).rejects.toMatchObject({ code: "validation" });
    expect(await quoteRow(quote.id)).toMatchObject({ total: edited.total, sellerNote: "Regular stockist" });

    // Leaving the note out keeps it; a quote already decided can't be edited.
    await handle.db.update(productVariants).set({ stock: 1000 }).where(eq(productVariants.id, item.variantId));
    expect((await editQuote(handle.db, merchantId, quote.id, { quantities: { [line30.id]: 25 } })).sellerNote).toBe("Regular stockist");
    await rejectQuote(handle.db, merchantId, quote.id);
    await expect(editQuote(handle.db, merchantId, quote.id, { discountPercent: 10 })).rejects.toMatchObject({ code: "already_decided" });
  });
});

describe("DW-10 WhatsApp delivery", () => {
  it("sends the approval on WhatsApp with its cards, and notes for the seller when it couldn't", async () => {
    const delivered = await bulkQuote("wa-ok", 20, 10, "whatsapp");
    const send = vi.fn<WhatsAppSend>(async () => true);
    await approveQuote(handle.db, merchantId, delivered.quote.id, deps(new FakeStripe(), { sendWhatsApp: send }));
    expect(send).toHaveBeenCalledWith(delivered.conversation.id, expect.objectContaining({ cards: [expect.objectContaining({ type: "payment" })] }));
    expect((await chatMessages(delivered.conversation.id)).some((m) => m.text === QUOTE_WHATSAPP_FAILED_NOTE)).toBe(false);

    const refused = await bulkQuote("wa-refused", 20, 10, "whatsapp");
    await rejectQuote(handle.db, merchantId, refused.quote.id, { sendWhatsApp: async () => false });
    expect((await chatMessages(refused.conversation.id)).at(-1)).toMatchObject({ role: "system", text: QUOTE_WHATSAPP_FAILED_NOTE });

    const thrown = await bulkQuote("wa-throws", 20, 10, "whatsapp");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await rejectQuote(handle.db, merchantId, thrown.quote.id, { sendWhatsApp: async () => { throw new TypeError("network"); } });
    expect(warn).toHaveBeenCalledWith("[quotes] WhatsApp send failed: TypeError");
    warn.mockRestore();
    expect((await chatMessages(thrown.conversation.id)).at(-1)!.text).toBe(QUOTE_WHATSAPP_FAILED_NOTE);

    const unwired = await bulkQuote("wa-none", 20, 10, "whatsapp");
    await rejectQuote(handle.db, merchantId, unwired.quote.id);
    expect((await chatMessages(unwired.conversation.id)).at(-1)!.text).toBe(QUOTE_WHATSAPP_FAILED_NOTE);

    // A web chat never calls WhatsApp.
    const web = await bulkQuote("wa-web");
    const unused = vi.fn<WhatsAppSend>(async () => true);
    await rejectQuote(handle.db, merchantId, web.quote.id, { sendWhatsApp: unused });
    expect(unused).not.toHaveBeenCalled();
  });
});

describe("DW-10 payment, expiry and links", () => {
  it("7. paying through the link marks the order and quote paid, without a double-payment flag, and the link is switched off", async () => {
    const { quote } = await bulkQuote("paid");
    const gateway = new FakeStripe();
    const { quote: sent } = await approveQuote(handle.db, merchantId, quote.id, deps(gateway));
    const order = await orderRow(sent.orderId!);
    const event = linkPaidEvent(sent.stripePaymentLinkId!, order, quote.id);
    expect(await sendEvent(event)).toBe(200);

    const paid = await orderRow(order.id);
    expect(paid).toMatchObject({ status: "paid", stripeCheckoutSessionId: event.data.object.id, presentmentTotal: order.total, shipCountry: "US" });
    expect(paid.flags).not.toContain("double_payment");
    expect((await quoteRow(quote.id)).status).toBe("paid");
    const [variant] = await handle.db.select().from(productVariants).where(eq(productVariants.id, item.variantId));
    expect(variant.stock).toBe(1000 - 20);

    expect(await deactivateClosedLinks(handle.db, gateway, { merchantId })).toEqual({ deactivated: 1, failed: 0 });
    expect(gateway.links[0].active).toBe(false);
    expect((await quoteRow(quote.id)).linkDeactivatedAt).toBeInstanceOf(Date);
    expect(await deactivateClosedLinks(handle.db, gateway, { merchantId })).toEqual({ deactivated: 0, failed: 0 });

    // A second completed session on the same link (shouldn't happen: limit 1) is flagged.
    expect(await sendEvent(linkPaidEvent(sent.stripePaymentLinkId!, order, quote.id))).toBe(200);
    expect((await orderRow(order.id)).flags).toContain("double_payment");
  });

  it("a link payment whose metadata names another order is not applied", async () => {
    const { quote } = await bulkQuote("mismatch");
    const { quote: sent } = await approveQuote(handle.db, merchantId, quote.id, deps(new FakeStripe()));
    const order = await orderRow(sent.orderId!);
    await sendEvent(linkPaidEvent(sent.stripePaymentLinkId!, order, quote.id, { metadata: { order_id: crypto.randomUUID(), merchant_id: merchantId } }));
    await sendEvent(linkPaidEvent(sent.stripePaymentLinkId!, order, quote.id, { metadata: { order_id: order.id, merchant_id: crypto.randomUUID() } }));
    await sendEvent(linkPaidEvent("plink_unknown", order, quote.id));
    expect((await orderRow(order.id)).status).toBe("pending_payment");
    expect((await quoteRow(quote.id)).status).toBe("sent");
  });

  it("8. after the valid-until date the quote and its order expire and the link is switched off; a cancelled order cancels its quote", async () => {
    const { quote } = await bulkQuote("expire");
    const gateway = new FakeStripe();
    const approvedAt = new Date("2026-12-01T10:00:00Z");
    const { quote: sent } = await approveQuote(handle.db, merchantId, quote.id, deps(gateway, { now: approvedAt }));
    expect(sent.validUntil).toBe("2026-12-08");

    expect(await expireQuotes(handle.db, merchantId, new Date("2026-12-08T23:00:00Z"))).toBe(0);
    expect(await expireQuotes(handle.db, merchantId, new Date("2026-12-09T00:30:00Z"))).toBeGreaterThanOrEqual(1);
    expect((await quoteRow(quote.id)).status).toBe("expired");
    const order = await orderRow(sent.orderId!);
    expect(order.status).toBe("expired");
    expect(await openPayLink(handle.db, merchantId, order.payCode!, { gateway, appBaseUrl: BASE })).toEqual({ kind: "expired" });
    await deactivateClosedLinks(handle.db, gateway, { merchantId });
    expect(gateway.links[0].active).toBe(false);

    // A late payment before the switch-off still counts, and the seller sees the quote paid.
    await markQuotePaid(handle.db, quote.id);
    expect((await quoteRow(quote.id)).status).toBe("paid");

    const cancelled = await bulkQuote("cancel");
    const { quote: cancelledSent } = await approveQuote(handle.db, merchantId, cancelled.quote.id, deps(gateway));
    await handle.db.update(orders).set({ status: "cancelled" }).where(eq(orders.id, cancelledSent.orderId!));
    await expireQuotes(handle.db, merchantId);
    expect((await quoteRow(cancelled.quote.id)).status).toBe("cancelled");
    expect((await deactivateClosedLinks(handle.db, gateway, { merchantId })).deactivated).toBe(1);
  });

  it("a link Stripe won't switch off is counted and tried again on the next run", async () => {
    const { quote } = await bulkQuote("deactivate-fail");
    const gateway = new FakeStripe();
    const { quote: sent } = await approveQuote(handle.db, merchantId, quote.id, deps(gateway));
    await handle.db.update(quotes).set({ status: "cancelled" }).where(eq(quotes.id, sent.id));
    gateway.failLinks.push(new Error("Stripe is down"));
    const first = await deactivateClosedLinks(handle.db, gateway, { merchantId });
    expect(first.failed).toBe(1);
    expect((await quoteRow(quote.id)).linkDeactivatedAt).toBeNull();
    expect((await deactivateClosedLinks(handle.db, gateway)).deactivated).toBeGreaterThanOrEqual(1);
    expect((await quoteRow(quote.id)).linkDeactivatedAt).toBeInstanceOf(Date);
  });
});

describe("DW-10 views", () => {
  it("lists quotes by filter and hides quote cards from another chat", async () => {
    const pending = await bulkQuote("list-pending");
    const sent = await bulkQuote("list-sent");
    await approveQuote(handle.db, merchantId, sent.quote.id, deps(new FakeStripe()));
    const rejected = await bulkQuote("list-rejected");
    await rejectQuote(handle.db, merchantId, rejected.quote.id);

    const ids = async (filter: "pending" | "open" | "all") => (await listQuotes(handle.db, merchantId, { filter })).map((q) => q.id);
    expect(await ids("pending")).toContain(pending.quote.id);
    expect(await ids("pending")).not.toContain(sent.quote.id);
    expect(await ids("open")).toEqual(expect.arrayContaining([pending.quote.id, sent.quote.id]));
    expect(await ids("open")).not.toContain(rejected.quote.id);
    expect(await ids("all")).toEqual(expect.arrayContaining([pending.quote.id, sent.quote.id, rejected.quote.id]));
    const [row] = (await listQuotes(handle.db, merchantId)).filter((q) => q.id === pending.quote.id);
    expect(row).toMatchObject({ number: pending.quote.number, customerName: "Guest", channel: "web", pieces: 20, total: pending.quote.total });

    expect(await getQuote(handle.db, merchantId, "nope")).toBeNull();
    expect(await getQuote(handle.db, merchantId, crypto.randomUUID())).toBeNull();
    expect(await getQuote(handle.db, merchantId, pending.quote.id)).toMatchObject({ payPath: null, orderNumber: null, lines: [expect.objectContaining({ quantity: 20 })] });

    const other = await chat("other-chat");
    const [resolved] = await toChatMessages(handle.db, merchantId, [await fakeMessage(other.id, pending.quote.id)]);
    expect(resolved.cards).toEqual([]);
  });
});
