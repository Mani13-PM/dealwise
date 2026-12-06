import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { FakeBilling, isDuplicateMeterEvent, StripeBillingGateway } from "./billing-gateway";
import { billingGateway, billingInterval } from "./index";

// Built from parts so secret scanners don't mistake fixtures for real keys.
const TEST_KEY = ["sk", "test", "dealwisebilling000000"].join("_");
const OTHER_TEST_KEY = ["sk", "test", "dealwisebilling000001"].join("_");
const LIVE_KEY = ["sk", "live", "dealwisebilling000000"].join("_");

type Call = (...args: unknown[]) => Promise<unknown>;

/** The Stripe client methods the billing gateway uses, as spies. */
function stubStripe(overrides: Partial<Record<"meter" | "session" | "prices" | "preview", Call>> = {}) {
  const client = {
    testHelpers: {
      testClocks: {
        create: vi.fn<Call>(async () => ({ id: "clock_1" })),
        retrieve: vi.fn<Call>(async () => ({ id: "clock_1", frozen_time: 1_796_000_000, status: "advancing" })),
        advance: vi.fn<Call>(async () => ({})),
      },
    },
    customers: { create: vi.fn<Call>(async () => ({ id: "cus_1" })) },
    prices: { list: vi.fn<Call>(overrides.prices ?? (async () => ({ data: [{ id: "price_1" }] }))) },
    checkout: { sessions: { create: vi.fn<Call>(overrides.session ?? (async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }))) } },
    billing: {
      meterEvents: { create: vi.fn<Call>(overrides.meter ?? (async () => ({}))) },
      meterEventAdjustments: { create: vi.fn<Call>(async () => ({})) },
    },
    invoices: { createPreview: vi.fn<Call>(overrides.preview ?? (async () => ({ amount_due: 150, currency: "usd", period_end: 1_796_086_400 }))) },
  };
  return { client, gateway: new StripeBillingGateway(client as unknown as Stripe) };
}

const invalid = (message: string, code?: string) => new Stripe.errors.StripeInvalidRequestError({ message, code, type: "invalid_request_error" });

describe("StripeBillingGateway", () => {
  it("creates the test clock and customer with idempotency keys and the documented parameters", async () => {
    const { client, gateway } = stubStripe();
    expect(await gateway.createTestClock(1_796_000_000, "Dealwise demo", "clock:k")).toEqual({ id: "clock_1" });
    expect(client.testHelpers.testClocks.create).toHaveBeenCalledWith({ frozen_time: 1_796_000_000, name: "Dealwise demo" }, { idempotencyKey: "clock:k" });

    await gateway.createCustomer({ name: "Saffron Thread", email: "owner@saffron.example", merchantId: "m1", testClockId: "clock_1" }, "cust:k");
    expect(client.customers.create).toHaveBeenLastCalledWith(
      { name: "Saffron Thread", email: "owner@saffron.example", metadata: { merchant_id: "m1" }, test_clock: "clock_1" },
      { idempotencyKey: "cust:k" },
    );
    await gateway.createCustomer({ name: "Saffron Thread", email: "", merchantId: "m1", testClockId: null }, "cust:m");
    expect(client.customers.create).toHaveBeenLastCalledWith({ name: "Saffron Thread", metadata: { merchant_id: "m1" } }, { idempotencyKey: "cust:m" });
  });

  it("reads and advances the clock", async () => {
    const { client, gateway } = stubStripe();
    expect(await gateway.retrieveTestClock("clock_1")).toEqual({ id: "clock_1", frozenTime: 1_796_000_000, status: "advancing" });
    await gateway.advanceTestClock("clock_1", 1_796_090_000);
    expect(client.testHelpers.testClocks.advance).toHaveBeenCalledWith("clock_1", { frozen_time: 1_796_090_000 });
  });

  it("finds the active price by lookup key, or null", async () => {
    const { client, gateway } = stubStripe();
    expect(await gateway.findPriceByLookupKey("dealwise_order_paid_day")).toBe("price_1");
    expect(client.prices.list).toHaveBeenCalledWith({ lookup_keys: ["dealwise_order_paid_day"], active: true, limit: 1 });
    const empty = stubStripe({ prices: async () => ({ data: [] }) });
    expect(await empty.gateway.findPriceByLookupKey("x")).toBeNull();
  });

  it("creates the plan Checkout and refuses a session without a URL", async () => {
    const { client, gateway } = stubStripe();
    const params: Stripe.Checkout.SessionCreateParams = { mode: "subscription", line_items: [{ price: "price_1" }] };
    expect(await gateway.createPlanCheckout(params)).toEqual({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(client.checkout.sessions.create).toHaveBeenCalledWith(params);
    const noUrl = stubStripe({ session: async () => ({ id: "cs_test_2", url: null }) });
    await expect(noUrl.gateway.createPlanCheckout(params)).rejects.toThrow(/without a URL/);
  });

  it("sends a meter event with the customer, value, identifier and timestamp", async () => {
    const { client, gateway } = stubStripe();
    expect(await gateway.sendMeterEvent({ eventName: "dealwise_order_paid", customerId: "cus_1", value: "-1", identifier: "o1:refund", timestamp: 1_796_000_000 })).toBe("sent");
    expect(client.billing.meterEvents.create).toHaveBeenCalledWith({
      event_name: "dealwise_order_paid",
      payload: { stripe_customer_id: "cus_1", value: "-1" },
      identifier: "o1:refund",
      timestamp: 1_796_000_000,
    });
  });

  it("treats Stripe's duplicate identifier answer as already sent and rethrows anything else", async () => {
    const duplicate = stubStripe({ meter: async () => Promise.reject(invalid("An event with identifier o1 already exists.")) });
    expect(await duplicate.gateway.sendMeterEvent({ eventName: "e", customerId: "c", value: "1", identifier: "o1", timestamp: 1 })).toBe("duplicate");
    const coded = stubStripe({ meter: async () => Promise.reject(invalid("Duplicate.", "duplicate_meter_event")) });
    expect(await coded.gateway.sendMeterEvent({ eventName: "e", customerId: "c", value: "1", identifier: "o1", timestamp: 1 })).toBe("duplicate");
    const other = stubStripe({ meter: async () => Promise.reject(invalid("Timestamp too far in the past.", "parameter_invalid_integer")) });
    await expect(other.gateway.sendMeterEvent({ eventName: "e", customerId: "c", value: "1", identifier: "o1", timestamp: 1 })).rejects.toThrow(/Timestamp/);
  });

  it("cancels a meter event by identifier and previews the invoice", async () => {
    const { client, gateway } = stubStripe();
    await gateway.cancelMeterEvent("dealwise_order_paid", "o1");
    expect(client.billing.meterEventAdjustments.create).toHaveBeenCalledWith({ event_name: "dealwise_order_paid", type: "cancel", cancel: { identifier: "o1" } });
    expect(await gateway.previewInvoice("cus_1", "sub_1")).toEqual({ amountDue: 150, currency: "usd", periodEnd: 1_796_086_400 });
    expect(client.invoices.createPreview).toHaveBeenCalledWith({ customer: "cus_1", subscription: "sub_1" });
    const noEnd = stubStripe({ preview: async () => ({ amount_due: 0, currency: "usd" }) });
    expect((await noEnd.gateway.previewInvoice("c", "s")).periodEnd).toBeNull();
  });
});

describe("isDuplicateMeterEvent", () => {
  it("recognises only Stripe errors about a reused identifier", () => {
    expect(isDuplicateMeterEvent(invalid("x", "duplicate_meter_event"))).toBe(true);
    expect(isDuplicateMeterEvent(invalid("A meter event with this identifier was already processed."))).toBe(true);
    expect(isDuplicateMeterEvent(invalid("Invalid identifier."))).toBe(false);
    expect(isDuplicateMeterEvent(invalid("Already exists."))).toBe(false);
    expect(isDuplicateMeterEvent(new Error("identifier already exists"))).toBe(false);
    expect(isDuplicateMeterEvent("duplicate_meter_event")).toBe(false);
  });
});

describe("billingGateway and billingInterval", () => {
  it("is null in mock mode, so nothing is sent and no plan can start", () => {
    expect(billingGateway({})).toBeNull();
    expect(billingGateway({ STRIPE_MODE: "mock", STRIPE_BILLING_SECRET_KEY: TEST_KEY })).toBeNull();
  });

  it("uses the billing key in test mode, refuses a missing or live key and never falls back to mock", () => {
    const gateway = billingGateway({ STRIPE_MODE: "test", STRIPE_BILLING_SECRET_KEY: TEST_KEY });
    expect(gateway).toBeInstanceOf(StripeBillingGateway);
    expect(billingGateway({ STRIPE_MODE: "test", STRIPE_BILLING_SECRET_KEY: TEST_KEY })).toBe(gateway);
    expect(billingGateway({ STRIPE_MODE: "test", STRIPE_BILLING_SECRET_KEY: OTHER_TEST_KEY })).not.toBe(gateway);
    expect(() => billingGateway({ STRIPE_MODE: "test" })).toThrow(/STRIPE_BILLING_SECRET_KEY is not set/);
    expect(() => billingGateway({ STRIPE_MODE: "test", STRIPE_BILLING_SECRET_KEY: LIVE_KEY })).toThrow(/live key/);
  });

  it("defaults the interval to day and accepts only day or month", () => {
    expect(billingInterval({})).toBe("day");
    expect(billingInterval({ STRIPE_BILLING_INTERVAL: " month " })).toBe("month");
    expect(() => billingInterval({ STRIPE_BILLING_INTERVAL: "week" })).toThrow(/day or month/);
  });
});

describe("FakeBilling", () => {
  it("honours idempotency keys, records calls and reports duplicates", async () => {
    const fake = new FakeBilling();
    const clock = await fake.createTestClock(100, "demo", "k");
    expect(await fake.createTestClock(100, "demo", "k")).toEqual(clock);
    const customer = await fake.createCustomer({ name: "S", email: "", merchantId: "m", testClockId: clock.id }, "c");
    expect(await fake.createCustomer({ name: "S", email: "", merchantId: "m", testClockId: clock.id }, "c")).toEqual(customer);
    const input = { eventName: "e", customerId: customer.id, value: "1" as const, identifier: "o1", timestamp: 100 };
    expect(await fake.sendMeterEvent(input)).toBe("sent");
    expect(await fake.sendMeterEvent(input)).toBe("duplicate");
    await expect(fake.retrieveTestClock("missing")).rejects.toThrow(/No such test clock/);
    await expect(fake.advanceTestClock("missing", 1)).rejects.toThrow(/No such test clock/);
    fake.failNext.push(new Error("down"));
    await expect(fake.cancelMeterEvent("e", "o1")).rejects.toThrow("down");
  });
});
