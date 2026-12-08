import { and, eq, gt, inArray } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachBuyerToVisitor, BUYER_COOKIE, seedDemoBuyers, signBuyerToken, signIn } from "@/lib/buyers";
import { openPayLink } from "@/lib/commerce";
import type { DbHandle } from "@/lib/db/client";
import { conversations, leads, orders, productVariants, products, quotes, usageEvents } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { overview } from "@/lib/inbox";
import { approveQuote, editQuote, rejectQuote } from "@/lib/quotes";
import { handleChatMessages, handleChatPost, readVisitorId, signVisitorId, VISITOR_COOKIE, type ChatContext, type ChatEvent, type ChatMessage } from "@/lib/storefront";
import { FakeStripe } from "@/lib/stripe";
import { receiveStripeWebhook } from "@/lib/stripe/webhook";
import { createTestDb } from "./db";

vi.mock("server-only", () => ({}));

/**
 * DW-16: the three demo journeys from PRODUCT-SPEC.md, end to end through the
 * same code the deployed app runs: the chat route handler and the scripted
 * assistant, the cart and pay link, the quote service, a FakeStripe in place
 * of the Stripe API, and signed Stripe webhooks through receiveStripeWebhook.
 * The browser side of each journey is in e2e/journeys.spec.ts and
 * e2e/quotes.spec.ts. All data is fictional.
 */

const SECRET = "journeys-session-secret-at-least-32-characters";
const ORIGIN = "https://shop.example";
const WEBHOOK_SECRET = "whsec_journeys_fictional_signing_secret";
const BUYER_PASSWORD = "journeys-demo-buyer-password";

let handle: DbHandle;
let merchantId: string;
let ctx: ChatContext;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  await seedDemoBuyers(handle.db, merchantId, BUYER_PASSWORD);
  ctx = { db: handle.db, merchantId, model: null, secret: SECRET, appOrigin: ORIGIN };
}, 120_000);
afterAll(async () => handle.close());

/** A browser on the shop website: the visitor cookie, and the buyer cookie once signed in. */
function browser() {
  const jar: Record<string, string> = {};
  const remember = (res: Response) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, ...value] = pair.split("=");
      jar[name] = value.join("=");
    }
  };
  const headers = (extra: Record<string, string> = {}) => {
    const cookie = Object.entries(jar)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    return { ...(cookie ? { cookie } : {}), ...extra };
  };
  return {
    async say(text: string): Promise<ChatMessage> {
      const res = await handleChatPost(
        new Request(`${ORIGIN}/api/chat`, { method: "POST", headers: headers({ origin: ORIGIN, "content-type": "application/json" }), body: JSON.stringify({ text }) }),
        ctx,
      );
      remember(res);
      const events = (await res.text())
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as ChatEvent);
      const reply = events.find((e) => e.type === "reply");
      if (reply?.type !== "reply" || !reply.message) throw new Error(`No reply to "${text}"`);
      return reply.message;
    },
    async messages(): Promise<ChatMessage[]> {
      const res = await handleChatMessages(new Request(`${ORIGIN}/api/chat/messages`, { headers: headers() }), ctx);
      remember(res);
      return ((await res.json()) as { messages: ChatMessage[] }).messages;
    },
    /** What the sign-in page's action does. */
    async signInAs(account: { id: string; customerId: string; sessionVersion: number }) {
      jar[BUYER_COOKIE] = signBuyerToken({ accountId: account.id, version: account.sessionVersion }, SECRET);
      const next = await attachBuyerToVisitor(handle.db, merchantId, readVisitorId(jar[VISITOR_COOKIE], SECRET), account.customerId);
      if (next) jar[VISITOR_COOKIE] = signVisitorId(next, SECRET);
    },
  };
}

/** Stripe's checkout.session.completed for a session, signed as Stripe signs it. */
async function stripePays(session: { id: string; amountTotal: number; metadata: Record<string, string>; clientReferenceId?: string; paymentLink?: string }) {
  const event = {
    id: `evt_journey_${session.id}`,
    object: "event",
    type: "checkout.session.completed",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    data: {
      object: {
        id: session.id,
        object: "checkout.session",
        mode: "payment",
        status: "complete",
        payment_status: "paid",
        currency: "usd",
        amount_total: session.amountTotal,
        client_reference_id: session.clientReferenceId ?? null,
        payment_link: session.paymentLink ?? null,
        payment_intent: `pi_journey_${session.id}`,
        metadata: session.metadata,
        collected_information: { shipping_details: { address: { country: "US" } } },
      },
    },
  };
  const body = JSON.stringify(event);
  return receiveStripeWebhook(handle.db, Buffer.from(body), Stripe.webhooks.generateTestHeaderString({ payload: body, secret: WEBHOOK_SECRET }), { shop: WEBHOOK_SECRET });
}

const conversationOf = async (orderId: string) => {
  const [order] = await handle.db.select().from(orders).where(eq(orders.id, orderId));
  const [conversation] = await handle.db.select().from(conversations).where(eq(conversations.id, order.conversationId!));
  return { order, conversation };
};

describe("DW-16 journey 1: a new buyer pays by Checkout", () => {
  it("asks for an outfit, gets real products, adds one, pays, and the order shows paid in the chat, the dashboard and the usage meter", async () => {
    const buyer = browser();
    const before = await overview(handle.db, merchantId);

    // Only missing details are asked for, then 2 or 3 real products come back.
    const first = await buyer.say("Hi, I need an outfit for a wedding in New York.");
    expect(first.text).toMatch(/size/i);
    await buyer.say("Size M");
    const options = await buyer.say("Under $250 please");
    const cards = options.cards.filter((c) => c.type === "product");
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards.length).toBeLessThanOrEqual(3);
    const skus = cards.map((c) => (c.type === "product" ? c.sku : ""));
    const found = await handle.db.select({ sku: products.sku, price: products.price }).from(products).where(and(eq(products.merchantId, merchantId), inArray(products.sku, skus)));
    expect(found.map((p) => p.sku).sort()).toEqual([...skus].sort());
    for (const p of found) expect(p.price).toBeLessThanOrEqual(25_000);

    // The chosen size goes in the bag: the first suggestion with a colour in stock in M.
    const inStock = await handle.db
      .select({ sku: products.sku, colour: productVariants.colour })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(eq(products.merchantId, merchantId), inArray(products.sku, skus), eq(productVariants.size, "M"), gt(productVariants.stock, 0)));
    const sku = skus.find((s) => inStock.some((v) => v.sku === s))!;
    const variant = inStock.find((v) => v.sku === sku)!;
    const added = await buyer.say(`Add ${sku} size M colour ${variant.colour} to my bag`);
    expect(added.text).toMatch(/is in your bag/);

    const checkout = await buyer.say("I'd like to pay now");
    expect(checkout.text).toMatch(/payment link is ready/);
    const payCard = checkout.cards.find((c) => c.type === "payment");
    expect(payCard).toBeDefined();
    const code = payCard!.href.match(/\/pay\/([A-Z2-7]{12})/)![1];

    // The pay link opens Stripe Checkout (FakeStripe), priced from our order.
    const stripe = new FakeStripe();
    const opened = await openPayLink(handle.db, merchantId, code, { gateway: stripe, appBaseUrl: ORIGIN });
    expect(opened.kind).toBe("redirect");
    const created = stripe.created.at(-1)!;
    const [order] = await handle.db.select().from(orders).where(and(eq(orders.merchantId, merchantId), eq(orders.payCode, code)));
    expect(created.params.metadata).toEqual({ order_id: order.id, merchant_id: merchantId });

    // Stripe's signed webhook marks it paid, once, even when redelivered.
    const session = { id: created.id, amountTotal: order.total, metadata: created.params.metadata as Record<string, string>, clientReferenceId: order.id };
    expect(await stripePays(session)).toBe(200);
    expect(await stripePays(session)).toBe(200);

    const { order: paid, conversation } = await conversationOf(order.id);
    expect(paid.status).toBe("paid");
    expect(paid.flags).toEqual([]);
    expect((await buyer.messages()).at(-1)?.text).toMatch(/^Payment received for /);
    const [lead] = await handle.db.select().from(leads).where(eq(leads.conversationId, conversation.id));
    expect(lead.stage).toBe("won");
    const after = await overview(handle.db, merchantId);
    expect(after.paidToday).toBe(before.paidToday + 1);
    expect(after.revenue7Days).toBe(before.revenue7Days + order.total);
    // One $0.50 usage unit waits for the meter.
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toEqual([expect.objectContaining({ kind: "order_paid", value: 1, identifier: order.id })]);
  });
});

describe("DW-16 journey 2: a bulk quote", () => {
  it("becomes a quote with no price for the buyer, the seller edits and approves it, and the one-payment link is paid", async () => {
    const buyer = browser();
    const asked = await buyer.say("I'd like a bulk quote for 20 pieces of LG-130 size S in Custom, delivered to Texas");
    const number = asked.text.match(/Q-\d+/)![0];
    const card = asked.cards.find((c) => c.type === "quote");
    expect(card).toMatchObject({ type: "quote", number, status: "pending_approval", itemCount: 20, totalFormatted: null });
    expect(asked.text).not.toContain("$");

    const [quote] = await handle.db.select().from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.number, number)));
    await editQuote(handle.db, merchantId, quote.id, { quantities: {}, discountPercent: 10, sellerNote: "Bulk rate for a wedding party" });

    const stripe = new FakeStripe();
    const approved = await approveQuote(handle.db, merchantId, quote.id, { gateway: stripe, appBaseUrl: ORIGIN });
    expect(approved.linked).toBe(true);
    const link = stripe.links.at(-1)!;
    expect(link.params.restrictions).toEqual({ completed_sessions: { limit: 1 } });

    // The buyer's chat now has the payment link and the approved total.
    const latest = (await buyer.messages()).at(-1)!;
    const payCard = latest.cards.find((c) => c.type === "payment");
    const code = payCard!.href.match(/\/pay\/([A-Z2-7]{12})/)![1];
    expect(await openPayLink(handle.db, merchantId, code, { gateway: stripe, appBaseUrl: ORIGIN })).toMatchObject({ kind: "link" });

    const [order] = await handle.db.select().from(orders).where(eq(orders.quoteId, quote.id));
    expect(order.discountTotal).toBeGreaterThan(0);
    expect(await stripePays({ id: "cs_test_journey_link", amountTotal: order.total, metadata: link.params.metadata as Record<string, string>, paymentLink: link.id })).toBe(200);

    const [paidQuote] = await handle.db.select().from(quotes).where(eq(quotes.id, quote.id));
    const [paidOrder] = await handle.db.select().from(orders).where(eq(orders.id, order.id));
    expect(paidQuote.status).toBe("paid");
    expect(paidOrder.status).toBe("paid");
    expect(paidOrder.flags).toEqual([]);
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toHaveLength(1);
  });

  it("a rejected quote never reaches the buyer: no price, no link, only the neutral line", async () => {
    const buyer = browser();
    const asked = await buyer.say("I'd like a bulk quote for 15 pieces of LG-130 size M in Custom");
    const number = asked.text.match(/Q-\d+/)![0];
    const [quote] = await handle.db.select().from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.number, number)));

    await rejectQuote(handle.db, merchantId, quote.id);
    const messages = await buyer.messages();
    const after = messages.slice(messages.findIndex((m) => m.text === asked.text) + 1);
    expect(after.length).toBeGreaterThan(0);
    for (const m of after) {
      expect(m.text).not.toContain("$");
      expect(m.cards.some((c) => c.type === "payment")).toBe(false);
    }
    expect(await handle.db.select().from(orders).where(eq(orders.quoteId, quote.id))).toEqual([]);
  });
});

describe("DW-16 journey 3: a repeat buyer", () => {
  it("signs in, is greeted by name with her saved size, and a better-price request becomes a quote, not a discount", async () => {
    const account = await signIn(handle.db, merchantId, { email: "priya.shah@mail.example", password: BUYER_PASSWORD }, "203.0.113.160");
    const buyer = browser();
    await buyer.signInAs(account);

    const hello = await buyer.say("What's my size?");
    expect(hello.text).toContain("Priya");
    expect(hello.text).toContain("Your saved size is M");

    const [variant] = await handle.db
      .select({ sku: products.sku, colour: productVariants.colour })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(eq(products.merchantId, merchantId), eq(products.sku, "AK-210"), eq(productVariants.size, "M"), gt(productVariants.stock, 0)));
    expect((await buyer.say(`Add ${variant.sku} size M colour ${variant.colour} to my bag`)).text).toMatch(/is in your bag/);

    const better = await buyer.say("Can I get a better price on this?");
    expect(better.text).toMatch(/needs the shop owner's approval, so I've sent it to them as quote Q-\d+/);
    expect(better.cards.find((c) => c.type === "quote")).toMatchObject({ status: "pending_approval", totalFormatted: null });

    // The bag kept no discount: a repeat buyer gets no automatic discount (G3).
    const [cart] = await handle.db
      .select({ discountTotal: orders.discountTotal })
      .from(orders)
      .innerJoin(conversations, eq(conversations.id, orders.conversationId))
      .where(and(eq(orders.merchantId, merchantId), eq(conversations.customerId, account.customerId), eq(orders.status, "cart")));
    expect(cart.discountTotal).toBe(0);
  });
});
