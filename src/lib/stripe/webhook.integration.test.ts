import { and, eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import type { DbHandle } from "@/lib/db/client";
import { leads, messages, orderLineItems, orders, productVariants, stripeEvents, usageEvents } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { listProducts } from "@/lib/pim/service";
import { addToCart, startCheckout, openPayLink } from "@/lib/commerce";
import { getOrCreateConversation } from "@/lib/conversations";
import { FakeStripe } from "@/lib/stripe/gateway";
import { receiveStripeWebhook } from "./webhook";

vi.mock("server-only", () => ({}));

const SECRET = "whsec_dealwise_dw11_test_secret";
let handle: DbHandle;
let merchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
});
afterAll(async () => handle.close());

async function paidFixture(label: string) {
  const conversation = await getOrCreateConversation(handle.db, merchantId, { channel: "web", externalId: `dw11-${label}-${crypto.randomUUID()}` });
  const products = await listProducts(handle.db, merchantId);
  const product = products.find((item) => !item.madeToOrder && item.stock.some((variant) => variant.stock > 0));
  const variant = product?.stock.find((item) => item.stock > 0);
  if (!product || !variant) throw new Error("Seeded catalogue has no in-stock variant.");
  const cart = await addToCart(handle.db, merchantId, conversation.id, { sku: product.sku, size: variant.size, colour: variant.colour, quantity: 1 });
  const checkout = await startCheckout(handle.db, merchantId, conversation.id);
  const gateway = new FakeStripe();
  const opened = await openPayLink(handle.db, merchantId, checkout.payCode, { gateway, appBaseUrl: "https://shop.example" });
  if (opened.kind !== "redirect") throw new Error("Expected a Checkout Session.");
  const [order] = await handle.db.select().from(orders).where(eq(orders.id, checkout.orderId));
  const [line] = await handle.db.select().from(orderLineItems).where(eq(orderLineItems.orderId, order.id));
  const [stock] = await handle.db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, line.variantId!));
  return { conversation, order, line, initialStock: stock.stock, sessionId: opened.sessionId, total: cart.total };
}

function sessionEvent(type: string, fixture: Awaited<ReturnType<typeof paidFixture>>, extra: Record<string, unknown> = {}) {
  return {
    id: `evt_${crypto.randomUUID().replaceAll("-", "")}`,
    object: "event",
    api_version: "2026-11-18.endive",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: {
      object: {
        id: fixture.sessionId,
        object: "checkout.session",
        mode: "payment",
        status: "complete",
        payment_status: "paid",
        client_reference_id: fixture.order.id,
        metadata: { order_id: fixture.order.id, merchant_id: merchantId },
        payment_intent: `pi_${crypto.randomUUID().replaceAll("-", "")}`,
        currency: "usd",
        amount_total: fixture.total,
        collected_information: { shipping_details: { address: { country: "US" } } },
        ...extra,
      },
    },
  };
}

async function send(event: unknown, secret = SECRET) {
  const body = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
  return receiveStripeWebhook(handle.db, Buffer.from(body), signature, { shop: secret });
}

describe("DW-11 Stripe webhook", () => {
  it("rejects an invalid signature without storing an event", async () => {
    const fixture = await paidFixture("bad-signature");
    const body = JSON.stringify(sessionEvent("checkout.session.completed", fixture));
    const result = await receiveStripeWebhook(handle.db, Buffer.from(body), "t=1,v1=invalid", { shop: SECRET });
    expect(result).toBe(400);
    expect(await handle.db.select().from(stripeEvents)).toHaveLength(0);
  });

  it("marks a paid order, safely takes stock, wins the lead, writes chat and one usage row", async () => {
    const fixture = await paidFixture("paid");
    expect(await send(sessionEvent("checkout.session.completed", fixture))).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    const [stock] = await handle.db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, fixture.line.variantId!));
    const [lead] = await handle.db.select().from(leads).where(eq(leads.conversationId, fixture.conversation.id));
    const chat = await handle.db.select().from(messages).where(eq(messages.conversationId, fixture.conversation.id));
    expect(order).toMatchObject({ status: "paid", presentmentCurrency: "usd", presentmentTotal: fixture.total, shipCountry: "US" });
    expect(stock.stock).toBe(fixture.initialStock - 1);
    expect(lead.stage).toBe("won");
    expect(chat).toHaveLength(1);
    expect(chat[0].text).toContain(fixture.order.number!);
    const usage = await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id));
    expect(usage).toMatchObject([expect.objectContaining({ kind: "order_paid", value: 1, status: "pending", identifier: order.id })]);
  });

  it("skips a replay without changing order, stock, message, or usage", async () => {
    const fixture = await paidFixture("replay");
    const event = sessionEvent("checkout.session.completed", fixture);
    expect(await send(event)).toBe(200);
    expect(await send(event)).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    const [stock] = await handle.db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, fixture.line.variantId!));
    const eventRows = await handle.db.select().from(stripeEvents).where(eq(stripeEvents.id, (event as { id: string }).id));
    expect(stock.stock).toBe(fixture.initialStock - 1);
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toHaveLength(1);
    expect(eventRows).toHaveLength(1);
  });

  it("flags a second paid session for the same order without taking stock twice", async () => {
    const fixture = await paidFixture("double-payment");
    expect(await send(sessionEvent("checkout.session.completed", fixture))).toBe(200);
    expect(await send(sessionEvent("checkout.session.completed", fixture, {
      id: `cs_test_second_${crypto.randomUUID().replaceAll("-", "")}`,
      payment_intent: `pi_${crypto.randomUUID().replaceAll("-", "")}`,
    }))).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    const [stock] = await handle.db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, fixture.line.variantId!));
    expect(order.flags).toContain("double_payment");
    expect(stock.stock).toBe(fixture.initialStock - 1);
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toHaveLength(1);
  });

  it("marks oversold when stock was consumed before payment completed", async () => {
    const fixture = await paidFixture("oversold");
    await handle.db.update(productVariants).set({ stock: 0 }).where(eq(productVariants.id, fixture.line.variantId!));
    expect(await send(sessionEvent("checkout.session.completed", fixture))).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order.status).toBe("paid");
    expect(order.flags).toContain("oversold");
  });

  it("records a verified Adaptive Pricing amount in its presentment currency", async () => {
    const fixture = await paidFixture("adaptive-pricing");
    expect(await send(sessionEvent("checkout.session.completed", fixture, { currency: "gbp", amount_total: fixture.total + 321 }))).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order).toMatchObject({ status: "paid", currency: "USD", total: fixture.total, presentmentCurrency: "gbp", presentmentTotal: fixture.total + 321 });
    expect(order.flags).not.toContain("amount_mismatch");
  });

  it("flags a failed PaymentIntent without blocking another payment attempt", async () => {
    const fixture = await paidFixture("payment-failed");
    const event = {
      id: `evt_${crypto.randomUUID().replaceAll("-", "")}`,
      object: "event",
      api_version: "2026-11-18.endive",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      pending_webhooks: 1,
      request: null,
      type: "payment_intent.payment_failed",
      data: { object: {
        id: `pi_${crypto.randomUUID().replaceAll("-", "")}`,
        object: "payment_intent",
        metadata: { order_id: fixture.order.id, merchant_id: merchantId },
      } },
    };
    expect(await send(event)).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order.status).toBe("pending_payment");
    expect(order.flags).toContain("payment_failed_attempt");
  });

  it("does not expire an order when its Checkout Session expires after payment", async () => {
    const fixture = await paidFixture("expired-late");
    expect(await send(sessionEvent("checkout.session.completed", fixture))).toBe(200);
    expect(await send(sessionEvent("checkout.session.expired", fixture))).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order.status).toBe("paid");
  });

  it("records full refunds once and leaves partial refunds in paid state", async () => {
    const full = await paidFixture("full-refund");
    const paymentIntent = `pi_${crypto.randomUUID().replaceAll("-", "")}`;
    await send(sessionEvent("checkout.session.completed", full, { payment_intent: paymentIntent }));
    const charge = (amountRefunded: number) => ({
      id: `ch_${crypto.randomUUID().replaceAll("-", "")}`,
      object: "charge",
      amount: full.total,
      amount_refunded: amountRefunded,
      payment_intent: paymentIntent,
    });
    expect(await send({ id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, object: "event", api_version: "2026-11-18.endive", created: 1, livemode: false, pending_webhooks: 1, request: null, type: "charge.refunded", data: { object: charge(full.total) } })).toBe(200);
    const [refundedOrder] = await handle.db.select().from(orders).where(eq(orders.id, full.order.id));
    expect(refundedOrder.status).toBe("refunded");
    expect(await handle.db.select().from(usageEvents).where(and(eq(usageEvents.orderId, full.order.id), eq(usageEvents.kind, "order_refunded")))).toHaveLength(1);

    const partial = await paidFixture("partial-refund");
    const partialIntent = `pi_${crypto.randomUUID().replaceAll("-", "")}`;
    await send(sessionEvent("checkout.session.completed", partial, { payment_intent: partialIntent }));
    expect(await send({ id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, object: "event", api_version: "2026-11-18.endive", created: 1, livemode: false, pending_webhooks: 1, request: null, type: "charge.refunded", data: { object: { ...charge(partial.total - 1), payment_intent: partialIntent } } })).toBe(200);
    const [partialOrder] = await handle.db.select().from(orders).where(eq(orders.id, partial.order.id));
    expect(partialOrder.status).toBe("paid");
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, partial.order.id))).toHaveLength(1);
  });

  it("needs a signature header and at least one configured secret", async () => {
    const body = Buffer.from(JSON.stringify({ id: "evt_unsigned" }));
    expect(await receiveStripeWebhook(handle.db, body, null, { shop: SECRET })).toBe(400);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body.toString(), secret: SECRET });
    expect(await receiveStripeWebhook(handle.db, body, signature, {})).toBe(500);
    expect(await receiveStripeWebhook(handle.db, body, signature, { shop: "  ", billing: "" })).toBe(500);
  });

  it("accepts an event signed with the billing secret when the shop secret differs", async () => {
    const fixture = await paidFixture("billing-secret");
    const billingSecret = "whsec_dealwise_dw11_billing_secret";
    const body = JSON.stringify(sessionEvent("checkout.session.completed", fixture));
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: billingSecret });
    expect(await receiveStripeWebhook(handle.db, Buffer.from(body), signature, { shop: SECRET, billing: billingSecret })).toBe(200);
    expect(await receiveStripeWebhook(handle.db, Buffer.from(body), signature, { shop: SECRET })).toBe(400);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order.status).toBe("paid");
  });

  it("rolls back every business write and records a failed event when handling throws, then succeeds on retry", async () => {
    const fixture = await paidFixture("handler-error");
    // Signed but malformed: a numeric currency throws after stock was taken inside the transaction.
    const broken = sessionEvent("checkout.session.completed", fixture, { currency: 840 });
    expect(await send(broken)).toBe(500);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    const [stock] = await handle.db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, fixture.line.variantId!));
    const [row] = await handle.db.select().from(stripeEvents).where(eq(stripeEvents.id, broken.id));
    expect(order.status).toBe("pending_payment");
    expect(stock.stock).toBe(fixture.initialStock);
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toHaveLength(0);
    expect(row).toMatchObject({ status: "failed", errorCode: "handler_error", account: "shop" });

    // A Stripe retry of the same event id with a good body is processed, not skipped.
    expect(await send({ ...sessionEvent("checkout.session.completed", fixture), id: broken.id })).toBe(200);
    const [retried] = await handle.db.select().from(stripeEvents).where(eq(stripeEvents.id, broken.id));
    expect(retried.status).toBe("processed");
  });

  it("marks delayed payments paid and flags delayed failures", async () => {
    const delayed = await paidFixture("async-paid");
    expect(await send(sessionEvent("checkout.session.completed", delayed, { payment_status: "unpaid" }))).toBe(200);
    expect((await handle.db.select().from(orders).where(eq(orders.id, delayed.order.id)))[0].status).toBe("pending_payment");
    expect(await send(sessionEvent("checkout.session.async_payment_succeeded", delayed))).toBe(200);
    expect((await handle.db.select().from(orders).where(eq(orders.id, delayed.order.id)))[0].status).toBe("paid");

    const failed = await paidFixture("async-failed");
    expect(await send(sessionEvent("checkout.session.async_payment_failed", failed, { payment_status: "unpaid" }))).toBe(200);
    const [failedOrder] = await handle.db.select().from(orders).where(eq(orders.id, failed.order.id));
    expect(failedOrder).toMatchObject({ status: "pending_payment" });
    expect(failedOrder.flags).toEqual(["payment_failed_attempt"]);
    // A second failure doesn't repeat the flag.
    await send(sessionEvent("checkout.session.async_payment_failed", failed, { payment_status: "unpaid" }));
    expect((await handle.db.select().from(orders).where(eq(orders.id, failed.order.id)))[0].flags).toEqual(["payment_failed_attempt"]);

    // A late failure for an order that is already paid leaves it alone.
    expect(await send(sessionEvent("checkout.session.async_payment_failed", delayed))).toBe(200);
    const [stillPaid] = await handle.db.select().from(orders).where(eq(orders.id, delayed.order.id));
    expect(stillPaid.status).toBe("paid");
    expect(stillPaid.flags).not.toContain("payment_failed_attempt");
  });

  it("ignores subscription Checkout, unhandled event types and sessions whose order ids disagree", async () => {
    const fixture = await paidFixture("ignored");
    const subscription = sessionEvent("checkout.session.completed", fixture, { mode: "subscription" });
    const unhandled = sessionEvent("customer.created", fixture);
    const mismatched = sessionEvent("checkout.session.completed", fixture, { client_reference_id: crypto.randomUUID() });
    const noMerchant = sessionEvent("checkout.session.completed", fixture, { metadata: { order_id: fixture.order.id } });
    for (const event of [subscription, unhandled, mismatched, noMerchant]) expect(await send(event)).toBe(200);
    const rows = await handle.db.select().from(stripeEvents);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(subscription.id)).toMatchObject({ status: "ignored", account: "billing" });
    expect(byId.get(unhandled.id)).toMatchObject({ status: "ignored", account: "shop" });
    expect(byId.get(mismatched.id)?.status).toBe("ignored");
    expect(byId.get(noMerchant.id)?.status).toBe("ignored");
    expect((await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id)))[0].status).toBe("pending_payment");
  });

  it("files invoice and subscription events under the billing account", async () => {
    const event = (type: string) => ({ id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, object: "event", api_version: "2026-11-18.endive", created: 1, livemode: false, pending_webhooks: 1, request: null, type, data: { object: { id: `obj_${crypto.randomUUID()}`, object: "invoice" } } });
    const invoice = event("invoice.paid");
    const subscription = event("customer.subscription.updated");
    expect(await send(invoice)).toBe(200);
    expect(await send(subscription)).toBe(200);
    const rows = await handle.db.select().from(stripeEvents);
    expect(rows.find((row) => row.id === invoice.id)).toMatchObject({ account: "billing", status: "ignored" });
    expect(rows.find((row) => row.id === subscription.id)).toMatchObject({ account: "billing", status: "ignored" });
  });

  it("ignores payment failures and refunds that don't match an order", async () => {
    const base = { object: "event", api_version: "2026-11-18.endive", created: 1, livemode: false, pending_webhooks: 1, request: null };
    const failedNoMetadata = { ...base, id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, type: "payment_intent.payment_failed", data: { object: { id: "pi_x", object: "payment_intent", metadata: {} } } };
    const refundUnknown = { ...base, id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, type: "charge.refunded", data: { object: { id: "ch_x", object: "charge", amount: 1000, amount_refunded: 1000, payment_intent: "pi_unknown_order" } } };
    expect(await send(failedNoMetadata)).toBe(200);
    expect(await send(refundUnknown)).toBe(200);
    const rows = await handle.db.select().from(stripeEvents);
    expect(rows.find((row) => row.id === failedNoMetadata.id)?.status).toBe("ignored");
    expect(rows.find((row) => row.id === refundUnknown.id)?.status).toBe("ignored");
  });

  it("does not refund an order that was never paid", async () => {
    const fixture = await paidFixture("refund-unpaid");
    const paymentIntent = `pi_${crypto.randomUUID().replaceAll("-", "")}`;
    await handle.db.update(orders).set({ stripePaymentIntentId: paymentIntent }).where(eq(orders.id, fixture.order.id));
    const refund = { id: `evt_${crypto.randomUUID().replaceAll("-", "")}`, object: "event", api_version: "2026-11-18.endive", created: 1, livemode: false, pending_webhooks: 1, request: null, type: "charge.refunded", data: { object: { id: "ch_y", object: "charge", amount: fixture.total, amount_refunded: fixture.total, payment_intent: { id: paymentIntent } } } };
    expect(await send(refund)).toBe(200);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, fixture.order.id));
    expect(order.status).toBe("pending_payment");
    expect(await handle.db.select().from(usageEvents).where(eq(usageEvents.orderId, order.id))).toHaveLength(0);
  });

  it("records unknown orders as ignored", async () => {
    const fixture = await paidFixture("unknown");
    const event = sessionEvent("checkout.session.completed", fixture);
    const obj = (event as { data: { object: { client_reference_id: string; metadata: { order_id: string } } } }).data.object;
    obj.client_reference_id = crypto.randomUUID();
    obj.metadata.order_id = obj.client_reference_id;
    expect(await send(event)).toBe(200);
    const [row] = await handle.db.select().from(stripeEvents).where(eq(stripeEvents.id, (event as { id: string }).id));
    expect(row.status).toBe("ignored");
  });
});
