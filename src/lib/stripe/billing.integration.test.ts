import { and, eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import type { DbHandle } from "@/lib/db/client";
import { billingAccounts, merchants, orders, stripeEvents, usageEvents } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { listProducts } from "@/lib/pim/service";
import { addToCart, openPayLink, startCheckout } from "@/lib/commerce";
import { getOrCreateConversation } from "@/lib/conversations";
import { overview } from "@/lib/inbox";
import { FakeStripe } from "./gateway";
import { FakeBilling } from "./billing-gateway";
import {
  advanceDemoClock,
  BillingError,
  billingView,
  CANCEL_WINDOW_MS,
  flushAllPendingUsage,
  flushUsage,
  getBillingAccount,
  MAX_METER_ATTEMPTS,
  startPlan,
  usageThisPeriod,
} from "./billing";
import { METER_EVENT_NAME, PRICE_LOOKUP_KEY } from "./setup";
import { receiveStripeWebhook } from "./webhook";

vi.mock("server-only", () => ({}));

const SECRET = "whsec_dealwise_dw12_test_secret";
const BASE = "https://shop.example";
const NOW = new Date("2026-12-06T10:20:00Z");
let handle: DbHandle;
let merchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
});
afterAll(async () => handle.close());
beforeEach(async () => {
  await handle.db.delete(usageEvents);
  await handle.db.delete(billingAccounts);
});

const rid = () => crypto.randomUUID().replaceAll("-", "");

function event(type: string, object: Record<string, unknown>, created = Math.floor(Date.now() / 1000)) {
  return { id: `evt_${rid()}`, object: "event", api_version: "2026-11-18.endive", created, livemode: false, pending_webhooks: 1, request: null, type, data: { object } };
}

async function send(e: unknown) {
  const body = JSON.stringify(e);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET });
  return receiveStripeWebhook(handle.db, Buffer.from(body), signature, { billing: SECRET });
}

/** A buyer order paid through the DW-11 webhook, which writes its pending usage row. */
async function paidOrder(label: string) {
  const conversation = await getOrCreateConversation(handle.db, merchantId, { channel: "web", externalId: `dw12-${label}-${rid()}` });
  const product = (await listProducts(handle.db, merchantId)).find((p) => !p.madeToOrder && p.stock.some((v) => v.stock > 0))!;
  const variant = product.stock.find((v) => v.stock > 0)!;
  const cart = await addToCart(handle.db, merchantId, conversation.id, { sku: product.sku, size: variant.size, colour: variant.colour, quantity: 1 });
  const checkout = await startCheckout(handle.db, merchantId, conversation.id);
  const opened = await openPayLink(handle.db, merchantId, checkout.payCode, { gateway: new FakeStripe(), appBaseUrl: BASE });
  if (opened.kind !== "redirect") throw new Error("Expected a Checkout Session.");
  const paymentIntent = `pi_${rid()}`;
  const paid = event("checkout.session.completed", {
    id: opened.sessionId,
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    client_reference_id: checkout.orderId,
    metadata: { order_id: checkout.orderId, merchant_id: merchantId },
    payment_intent: paymentIntent,
    currency: "usd",
    amount_total: cart.total,
  });
  expect(await send(paid)).toBe(200);
  return { orderId: checkout.orderId, paymentIntent, total: cart.total, paid };
}

async function refund(order: { paymentIntent: string; total: number }) {
  expect(await send(event("charge.refunded", { id: `ch_${rid()}`, object: "charge", amount: order.total, amount_refunded: order.total, payment_intent: order.paymentIntent }))).toBe(200);
}

async function usage(orderId: string, kind: "order_paid" | "order_refunded" = "order_paid") {
  const [row] = await handle.db.select().from(usageEvents).where(and(eq(usageEvents.orderId, orderId), eq(usageEvents.kind, kind)));
  return row;
}

/** A plan already active, as if the subscription webhooks had arrived. */
async function activePlan(opts: { clock?: FakeBilling; customer?: string; status?: string } = {}) {
  let testClockId: string | null = null;
  if (opts.clock) testClockId = (await opts.clock.createTestClock(Math.floor(NOW.getTime() / 1000) - 3600, "demo", `clock:${rid()}`)).id;
  const values = {
    merchantId,
    stripeCustomerId: opts.customer ?? `cus_${rid()}`,
    stripeSubscriptionId: `sub_${rid()}`,
    subscriptionStatus: opts.status ?? "active",
    priceLookupKey: PRICE_LOOKUP_KEY,
    testClockId,
    currentPeriodStart: new Date("2026-12-01T00:00:00Z"),
    currentPeriodEnd: new Date("2026-12-31T00:00:00Z"),
    periodSeenAt: new Date("2026-12-01T00:00:00Z"),
  };
  await handle.db.insert(billingAccounts).values(values);
  return values;
}

function subscription(customer: string, id: string, status: string, periodStart: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    object: "subscription",
    customer,
    status,
    metadata: { merchant_id: merchantId, purpose: "dealwise_plan" },
    items: { object: "list", data: [{ id: `si_${id}`, object: "subscription_item", current_period_start: periodStart, current_period_end: periodStart + 86400 }] },
    ...extra,
  };
}

describe("DW-12 startPlan", () => {
  it("test 1: creates the test clock and customer once, then a subscription Checkout with the metered price", async () => {
    const stripe = new FakeBilling();
    const first = await startPlan(handle.db, merchantId, stripe, { appBaseUrl: `${BASE}/`, interval: "day", now: NOW });
    const second = await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day", now: NOW });

    expect(stripe.customers).toHaveLength(1);
    expect(stripe.clocks.size).toBe(1);
    const [clock] = [...stripe.clocks.values()];
    expect(clock.frozenTime).toBe(Math.floor(NOW.getTime() / 3_600_000) * 3600);
    const [merchant] = await handle.db.select().from(merchants).where(eq(merchants.id, merchantId));
    expect(stripe.customers[0]).toMatchObject({ name: merchant.name, merchantId, testClockId: clock.id, idempotencyKey: `cust:${merchantId}:${clock.id}` });
    expect(await getBillingAccount(handle.db, merchantId)).toMatchObject({ stripeCustomerId: stripe.customers[0].id, testClockId: clock.id, priceLookupKey: PRICE_LOOKUP_KEY, subscriptionStatus: null });

    expect(first.url).toMatch(/^https:\/\/checkout\.stripe\.example\//);
    expect(second.url).not.toBe(first.url);
    const params = stripe.sessions[0].params;
    expect(params).toEqual({
      mode: "subscription",
      customer: stripe.customers[0].id,
      line_items: [{ price: "price_mock_dealwise_order_paid" }],
      client_reference_id: merchantId,
      metadata: { merchant_id: merchantId, purpose: "dealwise_plan" },
      subscription_data: { metadata: { merchant_id: merchantId, purpose: "dealwise_plan" } },
      success_url: `${BASE}/dashboard/billing?started=1`,
      cancel_url: `${BASE}/dashboard/billing`,
    });
    expect(params.line_items?.[0]).not.toHaveProperty("quantity");
  });

  it("a retry after a lost database write reuses the same clock and customer through idempotency keys", async () => {
    const stripe = new FakeBilling();
    await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day", now: NOW });
    await handle.db.delete(billingAccounts);
    await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day", now: new Date(NOW.getTime() + 20 * 60_000) });
    expect(stripe.clocks.size).toBe(1);
    expect(stripe.customers).toHaveLength(1);
  });

  it("a monthly plan has no test clock", async () => {
    const stripe = new FakeBilling();
    await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "month" });
    expect(stripe.clocks.size).toBe(0);
    expect(stripe.customers[0]).toMatchObject({ testClockId: null, idempotencyKey: `cust:${merchantId}` });
    expect((await getBillingAccount(handle.db, merchantId))?.testClockId).toBeNull();
  });

  it("refuses in mock mode, for a shop already on a plan, without the price, and for an unknown shop", async () => {
    await expect(startPlan(handle.db, merchantId, null, { appBaseUrl: BASE, interval: "day" })).rejects.toMatchObject({ code: "mock_mode" });
    await expect(startPlan(handle.db, crypto.randomUUID(), new FakeBilling(), { appBaseUrl: BASE, interval: "day" })).rejects.toMatchObject({ code: "not_found" });

    const noPrice = new FakeBilling();
    noPrice.priceId = null;
    await expect(startPlan(handle.db, merchantId, noPrice, { appBaseUrl: BASE, interval: "month" })).rejects.toThrow(/pnpm stripe:setup/);
    expect(noPrice.sessions).toHaveLength(0);

    await handle.db.delete(billingAccounts);
    for (const status of ["active", "trialing", "past_due"]) {
      await handle.db.delete(billingAccounts);
      await activePlan({ status });
      const stripe = new FakeBilling();
      const attempt = startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day" });
      await expect(attempt).rejects.toBeInstanceOf(BillingError);
      await expect(attempt).rejects.toMatchObject({ code: "already_on_plan" });
      expect(stripe.sessions).toHaveLength(0);
    }
  });

  it("a cancelled plan can start again with the same customer", async () => {
    const plan = await activePlan({ status: "canceled" });
    const stripe = new FakeBilling();
    await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day" });
    expect(stripe.customers).toHaveLength(0);
    expect(stripe.sessions[0].params.customer).toBe(plan.stripeCustomerId);
  });
});

describe("DW-12 billing webhooks", () => {
  async function startedAccount() {
    const stripe = new FakeBilling();
    await startPlan(handle.db, merchantId, stripe, { appBaseUrl: BASE, interval: "day", now: NOW });
    return (await getBillingAccount(handle.db, merchantId))!;
  }

  function planCheckout(customer: string, subscriptionId: string, extra: Record<string, unknown> = {}) {
    return event("checkout.session.completed", {
      id: `cs_test_${rid()}`,
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      payment_status: "no_payment_required",
      customer,
      subscription: subscriptionId,
      client_reference_id: merchantId,
      metadata: { merchant_id: merchantId, purpose: "dealwise_plan" },
      ...extra,
    });
  }

  it("test 2: the subscription Checkout makes the plan active and saves the ids; subscription events fill in the period", async () => {
    const account = await startedAccount();
    const checkout = planCheckout(account.stripeCustomerId, "sub_dw12_a");
    expect(await send(checkout)).toBe(200);
    expect(await getBillingAccount(handle.db, merchantId)).toMatchObject({ stripeSubscriptionId: "sub_dw12_a", subscriptionStatus: "active" });
    const [stored] = await handle.db.select().from(stripeEvents).where(eq(stripeEvents.id, checkout.id));
    expect(stored).toMatchObject({ account: "billing", status: "processed" });

    const start = 1_796_000_000;
    expect(await send(event("customer.subscription.created", subscription(account.stripeCustomerId, "sub_dw12_a", "active", start)))).toBe(200);
    expect(await getBillingAccount(handle.db, merchantId)).toMatchObject({
      stripeSubscriptionItemId: "si_sub_dw12_a",
      subscriptionStatus: "active",
      currentPeriodStart: new Date(start * 1000),
      currentPeriodEnd: new Date((start + 86400) * 1000),
    });
  });

  it("a subscription event that arrives before the Checkout event is kept", async () => {
    const account = await startedAccount();
    const start = 1_796_000_000;
    await send(event("customer.subscription.created", subscription(account.stripeCustomerId, "sub_dw12_b", "active", start)));
    await send(planCheckout(account.stripeCustomerId, "sub_dw12_b"));
    expect(await getBillingAccount(handle.db, merchantId)).toMatchObject({ stripeSubscriptionId: "sub_dw12_b", stripeSubscriptionItemId: "si_sub_dw12_b", currentPeriodStart: new Date(start * 1000) });
  });

  it("an older subscription event delivered late doesn't overwrite a newer one; deleted cancels the plan", async () => {
    const account = await startedAccount();
    const t = Math.floor(Date.now() / 1000);
    await send(event("customer.subscription.updated", subscription(account.stripeCustomerId, "sub_dw12_c", "past_due", 1_796_000_000), t));
    await send(event("customer.subscription.created", subscription(account.stripeCustomerId, "sub_dw12_c", "active", 1_795_900_000), t - 60));
    expect((await getBillingAccount(handle.db, merchantId))?.subscriptionStatus).toBe("past_due");

    await send(event("customer.subscription.deleted", subscription(account.stripeCustomerId, "sub_dw12_c", "active", 1_796_000_000), t + 60));
    expect((await getBillingAccount(handle.db, merchantId))?.subscriptionStatus).toBe("canceled");
  });

  it("a new subscription replaces an ended one, but never a live one", async () => {
    const account = await startedAccount();
    await send(planCheckout(account.stripeCustomerId, "sub_old"));
    await send(event("customer.subscription.created", subscription(account.stripeCustomerId, "sub_other", "active", 1_796_000_000)));
    expect((await getBillingAccount(handle.db, merchantId))?.stripeSubscriptionId).toBe("sub_old");
    await send(planCheckout(account.stripeCustomerId, "sub_other"));
    expect((await getBillingAccount(handle.db, merchantId))?.stripeSubscriptionId).toBe("sub_old");

    await send(event("customer.subscription.deleted", subscription(account.stripeCustomerId, "sub_old", "canceled", 1_796_000_000)));
    await send(planCheckout(account.stripeCustomerId, "sub_new"));
    expect(await getBillingAccount(handle.db, merchantId)).toMatchObject({ stripeSubscriptionId: "sub_new", subscriptionStatus: "active", stripeSubscriptionItemId: null });
  });

  it("ignores plan Checkouts for another shop, another customer, without the purpose, or not complete, and unknown customers", async () => {
    const account = await startedAccount();
    const cases = [
      planCheckout(account.stripeCustomerId, "sub_x", { metadata: { merchant_id: crypto.randomUUID(), purpose: "dealwise_plan" }, client_reference_id: null }),
      planCheckout(account.stripeCustomerId, "sub_x", { client_reference_id: crypto.randomUUID() }),
      planCheckout("cus_someone_else", "sub_x"),
      planCheckout(account.stripeCustomerId, "sub_x", { metadata: { merchant_id: merchantId } }),
      planCheckout(account.stripeCustomerId, "sub_x", { status: "open" }),
      planCheckout(account.stripeCustomerId, null as unknown as string),
      event("customer.subscription.updated", subscription("cus_someone_else", "sub_x", "active", 1_796_000_000)),
      event("invoice.paid", { id: "in_x", object: "invoice", customer: "cus_someone_else", status: "paid", total: 50, currency: "usd" }),
    ];
    for (const e of cases) expect(await send(e)).toBe(200);
    const rows = await handle.db.select().from(stripeEvents);
    for (const e of cases) expect(rows.find((r) => r.id === e.id)?.status).toBe("ignored");
    expect((await getBillingAccount(handle.db, merchantId))?.stripeSubscriptionId).toBeNull();
  });

  it("test 7: invoice.payment_failed shows the warning; a later paid invoice clears it; an older event is ignored", async () => {
    const plan = await activePlan();
    const t = Math.floor(Date.now() / 1000);
    const invoice = (status: string, total = 100) => ({ id: "in_dw12_1", object: "invoice", customer: plan.stripeCustomerId, status, total, currency: "usd" });
    await send(event("invoice.payment_failed", invoice("open"), t));
    let view = await billingView(handle.db, merchantId, null);
    expect(view.warning).toBe("payment_failed");
    expect(view.lastInvoice).toEqual({ status: "payment_failed", total: 100, currency: "usd" });

    await send(event("invoice.finalized", invoice("open"), t - 30));
    expect((await billingView(handle.db, merchantId, null)).lastInvoice?.status).toBe("payment_failed");

    await send(event("invoice.paid", invoice("paid"), t + 30));
    view = await billingView(handle.db, merchantId, null);
    expect(view.warning).toBeNull();
    expect(view.lastInvoice?.status).toBe("paid");
  });

  it("a past-due subscription shows the overdue warning", async () => {
    await activePlan({ status: "past_due" });
    expect((await billingView(handle.db, merchantId, null)).warning).toBe("past_due");
  });
});

describe("DW-12 flushUsage", () => {
  it("test 3: a paid order with an active plan sends one meter event with the order id as identifier", async () => {
    const plan = await activePlan();
    const order = await paidOrder("meter");
    const stripe = new FakeBilling();
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ sent: 1, skipped: 0 });
    const row = await usage(order.orderId);
    expect(stripe.meterEvents).toEqual([{ eventName: METER_EVENT_NAME, customerId: plan.stripeCustomerId, value: "1", identifier: order.orderId, timestamp: Math.floor(row.occurredAt.getTime() / 1000) }]);
    expect(row).toMatchObject({ status: "sent", sentAt: NOW, attempts: 0 });
  });

  it("uses the test clock's time for the meter event (G28), reading the clock once per flush", async () => {
    const stripe = new FakeBilling();
    await activePlan({ clock: stripe });
    await paidOrder("clock-a");
    await paidOrder("clock-b");
    const retrieve = vi.spyOn(stripe, "retrieveTestClock");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(stripe.meterEvents.map((e) => e.timestamp)).toEqual([Math.floor(NOW.getTime() / 1000) - 3600, Math.floor(NOW.getTime() / 1000) - 3600]);
    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it("test 4: a replayed payment event still sends one meter event, and Stripe's duplicate answer counts as sent", async () => {
    await activePlan();
    const order = await paidOrder("replay");
    expect(await send(order.paid)).toBe(200);
    const stripe = new FakeBilling();
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(stripe.meterEvents).toHaveLength(1);

    // The database write after a successful send was lost: the retry meets Stripe's duplicate check.
    await handle.db.update(usageEvents).set({ status: "pending", sentAt: null }).where(eq(usageEvents.orderId, order.orderId));
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ sent: 1 });
    expect(stripe.meterEvents).toHaveLength(1);
    expect((await usage(order.orderId)).status).toBe("sent");
  });

  it("test 5: with no plan the row is skipped and Stripe isn't called; a cancelled plan is the same", async () => {
    const order = await paidOrder("no-plan");
    const stripe = new FakeBilling();
    const spy = vi.spyOn(stripe, "sendMeterEvent");
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ skipped: 1, sent: 0 });
    expect((await usage(order.orderId)).status).toBe("skipped");

    await activePlan({ status: "canceled" });
    const later = await paidOrder("cancelled-plan");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect((await usage(later.orderId)).status).toBe("skipped");
    expect(spy).not.toHaveBeenCalled();
    // Usage before a plan stays unbilled once the plan starts (G20).
    await handle.db.update(billingAccounts).set({ subscriptionStatus: "active" });
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(spy).not.toHaveBeenCalled();
  });

  it("in mock mode (no gateway) a billable row waits instead of being marked sent", async () => {
    await activePlan();
    const order = await paidOrder("mock");
    expect(await flushUsage(handle.db, merchantId, null, NOW)).toMatchObject({ waiting: 1, sent: 0 });
    expect((await usage(order.orderId)).status).toBe("pending");
  });

  it("test 6: a refund within 24 hours cancels the meter event", async () => {
    await activePlan();
    const order = await paidOrder("refund-soon");
    const stripe = new FakeBilling();
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await refund(order);
    expect(await flushUsage(handle.db, merchantId, stripe, new Date(NOW.getTime() + 60 * 60_000))).toMatchObject({ cancelled: 1 });
    expect(stripe.cancelled).toEqual([order.orderId]);
    expect(stripe.meterEvents).toHaveLength(1);
    expect((await usage(order.orderId)).status).toBe("cancelled");
    expect((await usage(order.orderId, "order_refunded")).status).toBe("cancelled");
  });

  it("test 6: a refund after 24 hours sends a -1 meter event", async () => {
    const plan = await activePlan();
    const order = await paidOrder("refund-late");
    const stripe = new FakeBilling();
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await refund(order);
    await flushUsage(handle.db, merchantId, stripe, new Date(NOW.getTime() + CANCEL_WINDOW_MS + 1000));
    expect(stripe.cancelled).toEqual([]);
    expect(stripe.meterEvents[1]).toMatchObject({ customerId: plan.stripeCustomerId, value: "-1", identifier: `${order.orderId}:refund` });
    expect((await usage(order.orderId)).status).toBe("sent");
    expect((await usage(order.orderId, "order_refunded")).status).toBe("sent");
  });

  it("a refund waits for its paid event; a refund of an unbilled order is skipped", async () => {
    const order = await paidOrder("refund-unbilled");
    await refund(order);
    await flushUsage(handle.db, merchantId, new FakeBilling(), NOW);
    expect((await usage(order.orderId, "order_refunded")).status).toBe("skipped");

    await activePlan();
    const quick = await paidOrder("refund-before-send");
    await refund(quick);
    const stripe = new FakeBilling();
    stripe.failNext.push(new Error("network"));
    // The paid event fails, so its refund waits rather than being decided.
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ retrying: 1, waiting: 1 });
    expect((await usage(quick.orderId, "order_refunded")).status).toBe("pending");
    // Both are pending now: the paid event is sent first, then cancelled by the refund.
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ sent: 1, cancelled: 1 });
    expect(stripe.cancelled).toEqual([quick.orderId]);
  });

  it("a failed meter call stays pending with its error code and fails after 5 attempts", async () => {
    await activePlan();
    const order = await paidOrder("retry");
    const stripe = new FakeBilling();
    const rateLimited = new Stripe.errors.StripeRateLimitError({ message: "Too many requests", code: "rate_limit", type: "rate_limit_error" } as never);
    for (let i = 0; i < MAX_METER_ATTEMPTS; i++) stripe.failNext.push(i === 0 ? rateLimited : new Error("socket hang up"));

    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(await usage(order.orderId)).toMatchObject({ status: "pending", attempts: 1, errorCode: "rate_limit" });
    for (let i = 1; i < MAX_METER_ATTEMPTS - 1; i++) await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(await usage(order.orderId)).toMatchObject({ status: "pending", attempts: MAX_METER_ATTEMPTS - 1, errorCode: "meter_error" });
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ failed: 1 });
    expect(await usage(order.orderId)).toMatchObject({ status: "failed", attempts: MAX_METER_ATTEMPTS });
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect(stripe.meterEvents).toHaveLength(0);
  });

  it("a failed cancel is retried like a send", async () => {
    await activePlan();
    const order = await paidOrder("cancel-retry");
    const stripe = new FakeBilling();
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await refund(order);
    stripe.failNext.push(new Error("network"));
    expect(await flushUsage(handle.db, merchantId, stripe, NOW)).toMatchObject({ retrying: 1 });
    expect(await usage(order.orderId, "order_refunded")).toMatchObject({ status: "pending", attempts: 1 });
    expect((await usage(order.orderId)).status).toBe("sent");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    expect((await usage(order.orderId)).status).toBe("cancelled");
  });

  it("flushAllPendingUsage sends every shop's pending rows; a clock failure stays on the row", async () => {
    await activePlan();
    const order = await paidOrder("all");
    const stripe = new FakeBilling();
    await flushAllPendingUsage(handle.db, stripe, NOW);
    expect((await usage(order.orderId)).status).toBe("sent");

    const other = await paidOrder("all-broken");
    const broken = new FakeBilling();
    await handle.db.update(billingAccounts).set({ testClockId: "clock_missing" });
    await expect(flushAllPendingUsage(handle.db, broken, NOW)).resolves.toBeUndefined();
    expect(await usage(other.orderId)).toMatchObject({ status: "pending", attempts: 1 });
  });
});

describe("DW-12 usage this period, clock and view", () => {
  it("counts paid orders sent this period less refunds, for the Billing page and the overview", async () => {
    expect(await usageThisPeriod(handle.db, merchantId)).toBeNull();
    expect((await overview(handle.db, merchantId)).usageThisPeriod).toBeNull();

    await activePlan();
    const stripe = new FakeBilling();
    const a = await paidOrder("period-a");
    await paidOrder("period-b");
    await paidOrder("period-c");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await refund(a);
    await flushUsage(handle.db, merchantId, stripe, new Date(NOW.getTime() + CANCEL_WINDOW_MS + 1000));
    expect(await usageThisPeriod(handle.db, merchantId)).toEqual({ paidOrders: 2, amountMinor: 100 });
    expect((await overview(handle.db, merchantId)).usageThisPeriod).toEqual({ paidOrders: 2, amountMinor: 100 });

    // A new period: earlier usage no longer counts.
    await handle.db.update(billingAccounts).set({ currentPeriodStart: new Date(NOW.getTime() + 2 * CANCEL_WINDOW_MS) });
    expect(await usageThisPeriod(handle.db, merchantId)).toEqual({ paidOrders: 0, amountMinor: 0 });
  });

  it("with a test clock, counts from when the period was seen, not the clock's dates", async () => {
    const stripe = new FakeBilling();
    await activePlan({ clock: stripe });
    await paidOrder("clock-period");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    await handle.db.update(billingAccounts).set({ currentPeriodStart: new Date("2030-01-01T00:00:00Z"), periodSeenAt: new Date(NOW.getTime() - 1000) });
    expect(await usageThisPeriod(handle.db, merchantId)).toEqual({ paidOrders: 1, amountMinor: 50 });
    await handle.db.update(billingAccounts).set({ periodSeenAt: new Date(NOW.getTime() + 1000) });
    expect(await usageThisPeriod(handle.db, merchantId)).toEqual({ paidOrders: 0, amountMinor: 0 });
  });

  it("a subscription renewal records when the new period was seen", async () => {
    const plan = await activePlan();
    const before = (await getBillingAccount(handle.db, merchantId))!.periodSeenAt!;
    await send(event("customer.subscription.updated", subscription(plan.stripeCustomerId, plan.stripeSubscriptionId, "active", 1_796_000_000)));
    const after = (await getBillingAccount(handle.db, merchantId))!.periodSeenAt!;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
    await send(event("customer.subscription.updated", subscription(plan.stripeCustomerId, plan.stripeSubscriptionId, "active", 1_796_000_000)));
    expect((await getBillingAccount(handle.db, merchantId))!.periodSeenAt).toEqual(after);
  });

  it("advanceDemoClock moves a ready clock a day and an hour on, and waits while it is moving", async () => {
    await expect(advanceDemoClock(handle.db, merchantId, null)).rejects.toMatchObject({ code: "mock_mode" });
    await expect(advanceDemoClock(handle.db, merchantId, new FakeBilling())).rejects.toMatchObject({ code: "no_clock" });
    const stripe = new FakeBilling();
    await activePlan({ clock: stripe });
    const [clock] = [...stripe.clocks.values()];
    expect(await advanceDemoClock(handle.db, merchantId, stripe)).toEqual({ status: "advanced", frozenTime: clock.frozenTime + 86400 + 3600 });
    expect(await advanceDemoClock(handle.db, merchantId, stripe)).toEqual({ status: "advancing" });
    expect(stripe.advances).toHaveLength(1);
  });

  it("billingView shows the plan, upcoming invoice, clock and recent usage with labels", async () => {
    expect(await billingView(handle.db, merchantId, null)).toMatchObject({ mode: "mock", plan: null, usage: null, upcoming: null, lastInvoice: null, warning: null });

    const stripe = new FakeBilling();
    stripe.upcoming = { amountDue: 150, currency: "usd", periodEnd: 1_796_086_400 };
    await activePlan({ clock: stripe });
    const order = await paidOrder("view");
    await flushUsage(handle.db, merchantId, stripe, NOW);
    const view = await billingView(handle.db, merchantId, stripe);
    expect(view.plan).toMatchObject({ status: "active", active: true, hasClock: true, clock: { status: "ready" } });
    expect(view.upcoming).toEqual(stripe.upcoming);
    expect(view.usage).toEqual({ paidOrders: 1, amountMinor: 50 });
    const [orderRow] = await handle.db.select().from(orders).where(eq(orders.id, order.orderId));
    expect(view.recent[0]).toMatchObject({ orderNumber: orderRow.number, kind: "order_paid", status: "sent", label: "Billed" });
    expect(view.stripeUnavailable).toBe(false);
  });

  it("billingView reports a Stripe failure instead of guessing, and doesn't preview without a live plan", async () => {
    const stripe = new FakeBilling();
    await activePlan({ status: "canceled" });
    const preview = vi.spyOn(stripe, "previewInvoice");
    expect((await billingView(handle.db, merchantId, stripe)).upcoming).toBeNull();
    expect(preview).not.toHaveBeenCalled();

    await handle.db.update(billingAccounts).set({ subscriptionStatus: "active" });
    preview.mockRejectedValueOnce(new Error("Stripe is down"));
    const view = await billingView(handle.db, merchantId, stripe);
    expect(view.stripeUnavailable).toBe(true);
    expect(view.upcoming).toBeNull();
  });

  it("labels every usage status", async () => {
    await paidOrder("labels");
    await flushUsage(handle.db, merchantId, new FakeBilling(), NOW);
    const view = await billingView(handle.db, merchantId, null);
    expect(view.recent[0]).toMatchObject({ status: "skipped", label: "Not billed (no plan yet)" });
  });
});
