import Stripe from "stripe";

/**
 * The Stripe calls Dealwise makes on its own (billing) account for the
 * seller's $0.50-per-paid-order plan (DW-12), behind one small interface so
 * tests use FakeBilling and never the network. Parameter shapes follow the
 * SDK pinned to STRIPE_API_VERSION; see docs/ARCHITECTURE.md.
 */

export interface SubscriptionSnapshot {
  id: string;
  customerId: string;
  status: string;
  itemId: string | null;
  /** Unix seconds; on this API version the period lives on the subscription item. */
  periodStart: number | null;
  periodEnd: number | null;
}

export interface TestClockSnapshot {
  id: string;
  frozenTime: number;
  status: string;
}

export interface MeterEventInput {
  eventName: string;
  customerId: string;
  /** "1" for a paid order, "-1" for a refund older than 24 hours. */
  value: "1" | "-1";
  identifier: string;
  /** Unix seconds. */
  timestamp: number;
}

export interface UpcomingInvoice {
  amountDue: number;
  currency: string;
  periodEnd: number | null;
}

export interface BillingGateway {
  readonly mode: "mock" | "test";
  createTestClock(frozenTime: number, name: string, idempotencyKey: string): Promise<{ id: string }>;
  retrieveTestClock(id: string): Promise<TestClockSnapshot>;
  advanceTestClock(id: string, frozenTime: number): Promise<void>;
  createCustomer(input: { name: string; email: string; merchantId: string; testClockId: string | null }, idempotencyKey: string): Promise<{ id: string }>;
  findPriceByLookupKey(lookupKey: string): Promise<string | null>;
  createPlanCheckout(params: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string }>;
  /** "duplicate" when Stripe already has an event with this identifier: the usage was recorded before. */
  sendMeterEvent(input: MeterEventInput): Promise<"sent" | "duplicate">;
  /** Cancels a meter event Stripe received in the last 24 hours. */
  cancelMeterEvent(eventName: string, identifier: string): Promise<void>;
  previewInvoice(customerId: string, subscriptionId: string): Promise<UpcomingInvoice>;
}

/** Stripe's answer to a reused meter event identifier: `duplicate_meter_event` (v2), or a message naming the identifier. */
export function isDuplicateMeterEvent(error: unknown): boolean {
  if (!(error instanceof Stripe.errors.StripeError)) return false;
  if (error.code === "duplicate_meter_event") return true;
  return /identifier/i.test(error.message) && /(already|duplicate)/i.test(error.message);
}

export class StripeBillingGateway implements BillingGateway {
  readonly mode = "test" as const;

  constructor(private readonly stripe: Stripe) {}

  async createTestClock(frozenTime: number, name: string, idempotencyKey: string) {
    const clock = await this.stripe.testHelpers.testClocks.create({ frozen_time: frozenTime, name }, { idempotencyKey });
    return { id: clock.id };
  }

  async retrieveTestClock(id: string): Promise<TestClockSnapshot> {
    const clock = await this.stripe.testHelpers.testClocks.retrieve(id);
    return { id: clock.id, frozenTime: clock.frozen_time, status: clock.status };
  }

  async advanceTestClock(id: string, frozenTime: number): Promise<void> {
    await this.stripe.testHelpers.testClocks.advance(id, { frozen_time: frozenTime });
  }

  async createCustomer(input: { name: string; email: string; merchantId: string; testClockId: string | null }, idempotencyKey: string) {
    const customer = await this.stripe.customers.create(
      {
        name: input.name,
        ...(input.email ? { email: input.email } : {}),
        metadata: { merchant_id: input.merchantId },
        ...(input.testClockId ? { test_clock: input.testClockId } : {}),
      },
      { idempotencyKey },
    );
    return { id: customer.id };
  }

  async findPriceByLookupKey(lookupKey: string): Promise<string | null> {
    const prices = await this.stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
    return prices.data[0]?.id ?? null;
  }

  async createPlanCheckout(params: Stripe.Checkout.SessionCreateParams) {
    const session = await this.stripe.checkout.sessions.create(params);
    if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");
    return { id: session.id, url: session.url };
  }

  async sendMeterEvent(input: MeterEventInput): Promise<"sent" | "duplicate"> {
    try {
      await this.stripe.billing.meterEvents.create({
        event_name: input.eventName,
        payload: { stripe_customer_id: input.customerId, value: input.value },
        identifier: input.identifier,
        timestamp: input.timestamp,
      });
      return "sent";
    } catch (error) {
      if (isDuplicateMeterEvent(error)) return "duplicate";
      throw error;
    }
  }

  async cancelMeterEvent(eventName: string, identifier: string): Promise<void> {
    await this.stripe.billing.meterEventAdjustments.create({ event_name: eventName, type: "cancel", cancel: { identifier } });
  }

  async previewInvoice(customerId: string, subscriptionId: string): Promise<UpcomingInvoice> {
    const invoice = await this.stripe.invoices.createPreview({ customer: customerId, subscription: subscriptionId });
    return { amountDue: invoice.amount_due, currency: invoice.currency, periodEnd: invoice.period_end ?? null };
  }
}

/** Records billing calls instead of making them. Used by tests; STRIPE_MODE=mock never starts a plan. */
export class FakeBilling implements BillingGateway {
  readonly mode = "mock" as const;
  readonly clocks = new Map<string, TestClockSnapshot>();
  readonly customers: { id: string; name: string; email: string; merchantId: string; testClockId: string | null; idempotencyKey: string }[] = [];
  readonly sessions: { id: string; params: Stripe.Checkout.SessionCreateParams }[] = [];
  readonly meterEvents: MeterEventInput[] = [];
  readonly cancelled: string[] = [];
  readonly advances: { id: string; frozenTime: number }[] = [];
  /** Test hook: the next meter calls throw this error, one per entry. */
  readonly failNext: Error[] = [];
  priceId: string | null = "price_mock_dealwise_order_paid";
  upcoming: UpcomingInvoice = { amountDue: 0, currency: "usd", periodEnd: null };
  private count = 0;

  private next(prefix: string) {
    return `${prefix}_mock_${String(++this.count).padStart(4, "0")}`;
  }

  private readonly clockKeys = new Map<string, string>();

  async createTestClock(frozenTime: number, _name: string, idempotencyKey: string) {
    const previous = this.clockKeys.get(idempotencyKey);
    if (previous) return { id: previous };
    const id = this.next("clock");
    this.clockKeys.set(idempotencyKey, id);
    this.clocks.set(id, { id, frozenTime, status: "ready" });
    return { id };
  }

  async retrieveTestClock(id: string) {
    const clock = this.clocks.get(id);
    if (!clock) throw new Error("No such test clock");
    return { ...clock };
  }

  async advanceTestClock(id: string, frozenTime: number) {
    const clock = this.clocks.get(id);
    if (!clock) throw new Error("No such test clock");
    this.advances.push({ id, frozenTime });
    this.clocks.set(id, { ...clock, frozenTime, status: "advancing" });
  }

  async createCustomer(input: { name: string; email: string; merchantId: string; testClockId: string | null }, idempotencyKey: string) {
    const previous = this.customers.find((c) => c.idempotencyKey === idempotencyKey);
    if (previous) return { id: previous.id };
    const id = this.next("cus");
    this.customers.push({ id, ...input, idempotencyKey });
    return { id };
  }

  async findPriceByLookupKey() {
    return this.priceId;
  }

  async createPlanCheckout(params: Stripe.Checkout.SessionCreateParams) {
    const id = this.next("cs_test");
    this.sessions.push({ id, params });
    return { id, url: `https://checkout.stripe.example/${id}` };
  }

  async sendMeterEvent(input: MeterEventInput): Promise<"sent" | "duplicate"> {
    const failure = this.failNext.shift();
    if (failure) throw failure;
    if (this.meterEvents.some((e) => e.identifier === input.identifier)) return "duplicate";
    this.meterEvents.push(input);
    return "sent";
  }

  async cancelMeterEvent(_eventName: string, identifier: string) {
    const failure = this.failNext.shift();
    if (failure) throw failure;
    this.cancelled.push(identifier);
  }

  async previewInvoice() {
    return { ...this.upcoming };
  }
}
