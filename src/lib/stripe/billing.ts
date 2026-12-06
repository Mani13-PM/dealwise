import { and, desc, eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import type { Db } from "@/lib/db/client";
import { billingAccounts, merchants, orders, usageEvents, type BillingAccount } from "@/lib/db/schema";
import type { Executor, Tx } from "@/lib/pim/service";
import type { BillingGateway, TestClockSnapshot, UpcomingInvoice } from "./billing-gateway";
import { METER_EVENT_NAME, PRICE_LOOKUP_KEY } from "./setup";

/**
 * The seller's Dealwise plan (DW-12): $0.50 per paid order through a Stripe
 * Billing meter. `startPlan` opens Checkout in subscription mode; the webhook
 * keeps `billing_accounts` in step (no Stripe calls inside its transaction);
 * `flushUsage` sends the usage outbox DW-11 writes for each paid or refunded
 * order. See docs/pseudocode/DW-12-usage-billing.md.
 */

export const USAGE_PRICE_MINOR = 50;
export const FLUSH_LIMIT = 50;
export const MAX_METER_ATTEMPTS = 5;
/** Stripe accepts a cancel adjustment only for meter events from the last 24 hours. */
export const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PLAN_PURPOSE = "dealwise_plan";
/** Statuses that mean the seller has a plan and usage is billed (G20). */
export const BILLABLE_STATUSES = ["active", "trialing", "past_due"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY_S = 24 * 60 * 60;

export class BillingError extends Error {
  constructor(
    public readonly code: "mock_mode" | "not_found" | "already_on_plan" | "no_price" | "no_clock",
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

export function isBillable(status: string | null | undefined): boolean {
  return (BILLABLE_STATUSES as readonly string[]).includes(status ?? "");
}

export async function getBillingAccount(db: Executor, merchantId: string): Promise<BillingAccount | null> {
  const [account] = await db.select().from(billingAccounts).where(eq(billingAccounts.merchantId, merchantId));
  return account ?? null;
}

// ---------------------------------------------------------------- startPlan

export interface StartPlanOptions {
  appBaseUrl: string;
  /** `day` (the demo) attaches the customer to a Stripe test clock. */
  interval: "day" | "month";
  now?: Date;
}

/** Creates the billing customer once and returns the Checkout URL for the seller's plan. */
export async function startPlan(db: Db, merchantId: string, gateway: BillingGateway | null, opts: StartPlanOptions): Promise<{ url: string }> {
  if (!gateway) throw new BillingError("mock_mode", "Mock mode: Stripe isn't called, so a plan can't be started. Set STRIPE_MODE=test.");
  const [merchant] = await db.select({ id: merchants.id, slug: merchants.slug, name: merchants.name, email: merchants.contactEmail }).from(merchants).where(eq(merchants.id, merchantId));
  if (!merchant) throw new BillingError("not_found", "Shop not found");

  let account = await getBillingAccount(db, merchantId);
  if (isBillable(account?.subscriptionStatus)) throw new BillingError("already_on_plan", "This shop already has a Dealwise plan.");

  if (!account) {
    let testClockId: string | null = null;
    if (opts.interval === "day") {
      // The clock starts at the top of the hour, so a retry within the hour
      // sends identical parameters under the same idempotency key.
      const hour = Math.floor((opts.now ?? new Date()).getTime() / 3_600_000) * 3600;
      testClockId = (await gateway.createTestClock(hour, `Dealwise demo: ${merchant.slug}`, `clock:${merchant.id}:${hour}`)).id;
    }
    const customer = await gateway.createCustomer(
      { name: merchant.name, email: merchant.email, merchantId: merchant.id, testClockId },
      testClockId ? `cust:${merchant.id}:${testClockId}` : `cust:${merchant.id}`,
    );
    await db.insert(billingAccounts).values({ merchantId: merchant.id, stripeCustomerId: customer.id, testClockId, priceLookupKey: PRICE_LOOKUP_KEY }).onConflictDoNothing();
    account = await getBillingAccount(db, merchantId);
    if (!account) throw new BillingError("not_found", "The billing account could not be saved.");
  }

  const price = await gateway.findPriceByLookupKey(account.priceLookupKey);
  if (!price) throw new BillingError("no_price", `No Stripe price with lookup key ${account.priceLookupKey}. Run pnpm stripe:setup first.`);

  const base = opts.appBaseUrl.replace(/\/+$/, "");
  const metadata = { merchant_id: merchant.id, purpose: PLAN_PURPOSE };
  return gateway.createPlanCheckout({
    mode: "subscription",
    customer: account.stripeCustomerId,
    // A metered price takes no quantity.
    line_items: [{ price }],
    client_reference_id: merchant.id,
    metadata,
    subscription_data: { metadata },
    success_url: `${base}/dashboard/billing?started=1`,
    cancel_url: `${base}/dashboard/billing`,
  });
}

// ---------------------------------------------------------------- webhook handlers

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

async function accountByCustomer(tx: Tx, customerId: string | null): Promise<BillingAccount | null> {
  if (!customerId) return null;
  const [account] = await tx.select().from(billingAccounts).where(eq(billingAccounts.stripeCustomerId, customerId)).for("update");
  return account ?? null;
}

/** `checkout.session.completed` in subscription mode: links the new subscription to the seller's account. */
export async function onPlanCheckout(tx: Tx, session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.metadata?.purpose !== PLAN_PURPOSE || session.status !== "complete") return false;
  const merchantId = session.metadata.merchant_id;
  const subscriptionId = idOf(session.subscription);
  if (!merchantId || !UUID.test(merchantId) || !subscriptionId) return false;
  if (session.client_reference_id && session.client_reference_id !== merchantId) return false;
  const account = await accountByCustomer(tx, idOf(session.customer));
  if (!account || account.merchantId !== merchantId) return false;
  // A customer.subscription.* event for it may have arrived first: keep that fuller state.
  if (account.stripeSubscriptionId === subscriptionId) return true;
  if (account.stripeSubscriptionId && isBillable(account.subscriptionStatus)) return true;

  await tx.update(billingAccounts).set({
    stripeSubscriptionId: subscriptionId,
    stripeSubscriptionItemId: null,
    // Checkout completes only once the subscription starts; the
    // customer.subscription.* events then fill in the item and period.
    subscriptionStatus: "active",
    currentPeriodStart: null,
    currentPeriodEnd: null,
    periodSeenAt: new Date(),
    subscriptionEventAt: null,
    updatedAt: new Date(),
  }).where(eq(billingAccounts.merchantId, account.merchantId));
  return true;
}

/** `customer.subscription.created|updated|deleted`. Older events than the last one applied are ignored. */
export async function onSubscriptionEvent(tx: Tx, subscription: Stripe.Subscription, type: string, eventCreated: number): Promise<boolean> {
  const account = await accountByCustomer(tx, idOf(subscription.customer));
  if (!account) return false;
  const eventAt = new Date(eventCreated * 1000);
  if (account.stripeSubscriptionId && account.stripeSubscriptionId !== subscription.id) {
    // Another subscription: it replaces the stored one only if that one has ended.
    if (isBillable(account.subscriptionStatus)) return true;
  } else if (account.subscriptionEventAt && eventAt < account.subscriptionEventAt) {
    return true;
  }

  const item = subscription.items?.data?.[0];
  const periodStart = item?.current_period_start ? new Date(item.current_period_start * 1000) : null;
  const periodEnd = item?.current_period_end ? new Date(item.current_period_end * 1000) : null;
  const newPeriod = periodStart?.getTime() !== account.currentPeriodStart?.getTime() || account.stripeSubscriptionId !== subscription.id;
  await tx.update(billingAccounts).set({
    stripeSubscriptionId: subscription.id,
    stripeSubscriptionItemId: item?.id ?? null,
    subscriptionStatus: type === "customer.subscription.deleted" ? "canceled" : subscription.status,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    ...(newPeriod ? { periodSeenAt: new Date() } : {}),
    subscriptionEventAt: eventAt,
    updatedAt: new Date(),
  }).where(eq(billingAccounts.merchantId, account.merchantId));
  return true;
}

/** `invoice.finalized|paid|payment_failed`: the last invoice shown on the Billing page. */
export async function onInvoiceEvent(tx: Tx, invoice: Stripe.Invoice, type: string, eventCreated: number): Promise<boolean> {
  const account = await accountByCustomer(tx, idOf(invoice.customer));
  if (!account) return false;
  const eventAt = new Date(eventCreated * 1000);
  if (account.invoiceEventAt && eventAt < account.invoiceEventAt) return true;
  await tx.update(billingAccounts).set({
    lastInvoiceId: invoice.id ?? null,
    lastInvoiceStatus: type === "invoice.payment_failed" ? "payment_failed" : (invoice.status ?? null),
    lastInvoiceTotal: invoice.total,
    lastInvoiceCurrency: invoice.currency,
    invoiceEventAt: eventAt,
    updatedAt: new Date(),
  }).where(eq(billingAccounts.merchantId, account.merchantId));
  return true;
}

// ---------------------------------------------------------------- flushUsage

export interface FlushResult {
  sent: number;
  cancelled: number;
  skipped: number;
  retrying: number;
  failed: number;
  waiting: number;
}

function errorCode(error: unknown): string {
  if (error instanceof Stripe.errors.StripeError) {
    const code = error.code ?? error.type;
    if (code && /^[a-zA-Z0-9_-]{1,64}$/.test(code)) return code;
  }
  return "meter_error";
}

/**
 * Sends up to 50 pending usage rows to Stripe. With no billable plan the rows
 * are marked `skipped` and Stripe isn't called (G20). A failed call leaves the
 * row pending for the next flush; after 5 attempts it is `failed`. A gateway of
 * null (STRIPE_MODE=mock) never sends: billable rows stay pending.
 */
export async function flushUsage(db: Db, merchantId: string, gateway: BillingGateway | null, now = new Date()): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, cancelled: 0, skipped: 0, retrying: 0, failed: 0, waiting: 0 };
  await db.transaction(async (tx) => {
    const account = await getBillingAccount(tx, merchantId);
    const rows = await tx.select().from(usageEvents)
      .where(and(eq(usageEvents.merchantId, merchantId), eq(usageEvents.status, "pending")))
      .orderBy(usageEvents.occurredAt, usageEvents.kind)
      .limit(FLUSH_LIMIT)
      .for("update", { skipLocked: true });
    if (rows.length === 0) return;

    let clock: Promise<TestClockSnapshot> | null = null;
    const meterTime = async (occurredAt: Date) => {
      if (!account?.testClockId) return Math.floor(occurredAt.getTime() / 1000);
      // G28: with a test clock, usage is stamped at the clock's time.
      clock ??= gateway!.retrieveTestClock(account.testClockId);
      return (await clock).frozenTime;
    };
    const setStatus = (id: string, status: "sent" | "cancelled" | "skipped", sentAt: Date | null = null) =>
      tx.update(usageEvents).set({ status, sentAt, errorCode: null }).where(eq(usageEvents.id, id));

    for (const row of rows) {
      if (!account || !isBillable(account.subscriptionStatus)) {
        await setStatus(row.id, "skipped");
        result.skipped++;
        continue;
      }
      if (!gateway) {
        result.waiting++;
        continue;
      }
      try {
        if (row.kind === "order_paid") {
          await gateway.sendMeterEvent({ eventName: METER_EVENT_NAME, customerId: account.stripeCustomerId, value: "1", identifier: row.identifier, timestamp: await meterTime(row.occurredAt) });
          await setStatus(row.id, "sent", now);
          result.sent++;
          continue;
        }
        // A refund (G13): undo the order's meter event.
        const [original] = await tx.select().from(usageEvents).where(and(eq(usageEvents.orderId, row.orderId), eq(usageEvents.kind, "order_paid")));
        if (original?.status === "pending") {
          result.waiting++; // The paid event goes first; this waits for it.
          continue;
        }
        if (!original || original.status !== "sent" || !original.sentAt) {
          await setStatus(row.id, "skipped");
          result.skipped++;
          continue;
        }
        if (now.getTime() - original.sentAt.getTime() < CANCEL_WINDOW_MS) {
          await gateway.cancelMeterEvent(METER_EVENT_NAME, original.identifier);
          await tx.update(usageEvents).set({ status: "cancelled" }).where(eq(usageEvents.id, original.id));
          await setStatus(row.id, "cancelled", now);
          result.cancelled++;
        } else {
          await gateway.sendMeterEvent({ eventName: METER_EVENT_NAME, customerId: account.stripeCustomerId, value: "-1", identifier: row.identifier, timestamp: await meterTime(row.occurredAt) });
          await setStatus(row.id, "sent", now);
          result.sent++;
        }
      } catch (error) {
        const attempts = row.attempts + 1;
        const failed = attempts >= MAX_METER_ATTEMPTS;
        await tx.update(usageEvents).set({ attempts, errorCode: errorCode(error), ...(failed ? { status: "failed" as const } : {}) }).where(eq(usageEvents.id, row.id));
        if (failed) result.failed++;
        else result.retrying++;
      }
    }
  });
  return result;
}

/** Flushes every shop with pending usage; run after each Stripe webhook. One shop's failure doesn't stop the others. */
export async function flushAllPendingUsage(db: Db, gateway: BillingGateway | null, now = new Date()): Promise<void> {
  const shops = await db.selectDistinct({ merchantId: usageEvents.merchantId }).from(usageEvents).where(eq(usageEvents.status, "pending"));
  for (const { merchantId } of shops) {
    try {
      await flushUsage(db, merchantId, gateway, now);
    } catch {
      // The rows stay pending; the Billing page and the next webhook retry them.
    }
  }
}

// ---------------------------------------------------------------- demo clock

export type AdvanceResult = { status: "advanced"; frozenTime: number } | { status: "advancing" };

/** Moves the demo test clock a day and an hour on, so Stripe closes the period and makes the invoice. */
export async function advanceDemoClock(db: Executor, merchantId: string, gateway: BillingGateway | null): Promise<AdvanceResult> {
  if (!gateway) throw new BillingError("mock_mode", "Mock mode: there is no Stripe test clock.");
  const account = await getBillingAccount(db, merchantId);
  if (!account?.testClockId) throw new BillingError("no_clock", "This plan has no demo clock.");
  const clock = await gateway.retrieveTestClock(account.testClockId);
  if (clock.status !== "ready") return { status: "advancing" };
  const frozenTime = clock.frozenTime + DAY_S + 3600;
  await gateway.advanceTestClock(clock.id, frozenTime);
  return { status: "advanced", frozenTime };
}

// ---------------------------------------------------------------- views

export interface UsageThisPeriod {
  paidOrders: number;
  amountMinor: number;
}

/** Paid orders sent to the meter this period, less refunds sent; null without a plan. Counted locally, so it's instant. */
export async function usageThisPeriod(db: Executor, merchantId: string, account?: BillingAccount | null): Promise<UsageThisPeriod | null> {
  const acct = account === undefined ? await getBillingAccount(db, merchantId) : account;
  if (!acct || !isBillable(acct.subscriptionStatus)) return null;
  const since = (acct.testClockId ? acct.periodSeenAt : acct.currentPeriodStart) ?? acct.periodSeenAt ?? acct.createdAt;
  const [row] = await db
    .select({ net: sql<number>`coalesce(sum(case when ${usageEvents.kind} = 'order_paid' then 1 else -1 end), 0)::int` })
    .from(usageEvents)
    .where(and(eq(usageEvents.merchantId, merchantId), eq(usageEvents.status, "sent"), sql`${usageEvents.sentAt} >= ${since.toISOString()}`));
  const paidOrders = Math.max(0, Number(row?.net ?? 0));
  return { paidOrders, amountMinor: paidOrders * USAGE_PRICE_MINOR };
}

export const USAGE_STATUS_LABELS: Record<(typeof usageEvents.$inferSelect)["status"], string> = {
  sent: "Billed",
  pending: "Waiting to send",
  skipped: "Not billed (no plan yet)",
  cancelled: "Cancelled (refunded)",
  failed: "Couldn't send",
};

export interface UsageRow {
  id: string;
  orderNumber: string | null;
  kind: "order_paid" | "order_refunded";
  status: keyof typeof USAGE_STATUS_LABELS;
  label: string;
  occurredAt: Date;
}

export interface BillingView {
  mode: "mock" | "test";
  plan: {
    status: string | null;
    active: boolean;
    periodStart: Date | null;
    periodEnd: Date | null;
    hasClock: boolean;
    clock: TestClockSnapshot | null;
  } | null;
  /** "payment_failed" or "past_due": the seller should update their card. */
  warning: "payment_failed" | "past_due" | null;
  usage: UsageThisPeriod | null;
  lastInvoice: { status: string | null; total: number | null; currency: string | null } | null;
  upcoming: UpcomingInvoice | null;
  /** A Stripe read failed; the page says so rather than guessing. */
  stripeUnavailable: boolean;
  recent: UsageRow[];
}

/** Everything the Billing page shows. Stripe is read only in test mode and only for a live plan. */
export async function billingView(db: Executor, merchantId: string, gateway: BillingGateway | null): Promise<BillingView> {
  const account = await getBillingAccount(db, merchantId);
  const active = isBillable(account?.subscriptionStatus);
  let upcoming: UpcomingInvoice | null = null;
  let clock: TestClockSnapshot | null = null;
  let stripeUnavailable = false;
  if (gateway && account) {
    try {
      if (account.testClockId) clock = await gateway.retrieveTestClock(account.testClockId);
      if (active && account.stripeSubscriptionId) upcoming = await gateway.previewInvoice(account.stripeCustomerId, account.stripeSubscriptionId);
    } catch {
      stripeUnavailable = true;
    }
  }

  const recentRows = await db
    .select({ id: usageEvents.id, orderNumber: orders.number, kind: usageEvents.kind, status: usageEvents.status, occurredAt: usageEvents.occurredAt })
    .from(usageEvents)
    .innerJoin(orders, eq(orders.id, usageEvents.orderId))
    .where(eq(usageEvents.merchantId, merchantId))
    .orderBy(desc(usageEvents.occurredAt), desc(usageEvents.kind))
    .limit(10);

  const warning = account?.subscriptionStatus === "past_due" ? "past_due" : account?.lastInvoiceStatus === "payment_failed" ? "payment_failed" : null;
  return {
    mode: gateway ? gateway.mode : "mock",
    plan: account
      ? { status: account.subscriptionStatus, active, periodStart: account.currentPeriodStart, periodEnd: account.currentPeriodEnd, hasClock: Boolean(account.testClockId), clock }
      : null,
    warning,
    usage: await usageThisPeriod(db, merchantId, account),
    lastInvoice: account?.lastInvoiceId ? { status: account.lastInvoiceStatus, total: account.lastInvoiceTotal, currency: account.lastInvoiceCurrency } : null,
    upcoming,
    stripeUnavailable,
    recent: recentRows.map((r) => ({ ...r, label: USAGE_STATUS_LABELS[r.status] })),
  };
}
