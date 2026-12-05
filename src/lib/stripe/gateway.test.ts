import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { assertTestKey, FakeStripe, FREE_DELIVERY_METADATA, StripeCheckoutGateway } from "./gateway";
import { shopCheckoutGateway, stripeMode } from "./index";

// Built from parts so secret scanners don't mistake fixtures for real keys.
const TEST_KEY = ["sk", "test", "dealwise0000000000"].join("_");
const LIVE_KEY = ["sk", "live", "dealwise0000000000"].join("_");

function invalidRequest() {
  return new Stripe.errors.StripeInvalidRequestError({ message: "This Checkout Session is not open.", type: "invalid_request_error" });
}

/** The few Stripe client methods the gateway uses, as spies. */
function stubStripe(overrides: {
  create?: () => Promise<unknown>;
  expire?: () => Promise<unknown>;
  retrieve?: () => Promise<unknown>;
  rates?: { id: string; metadata: Record<string, string> }[];
} = {}) {
  const rates = overrides.rates ?? [];
  const client = {
    checkout: {
      sessions: {
        create: vi.fn(overrides.create ?? (async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }))),
        expire: vi.fn(overrides.expire ?? (async () => ({}))),
        retrieve: vi.fn(overrides.retrieve ?? (async () => ({ status: "open" }))),
      },
    },
    shippingRates: {
      list: vi.fn(() => (async function* () {
        yield* rates;
      })()),
    },
  };
  return { client, gateway: new StripeCheckoutGateway(client as unknown as Stripe) };
}

describe("assertTestKey", () => {
  it("accepts only sandbox secret and restricted keys", () => {
    expect(assertTestKey(` ${TEST_KEY} `, "KEY")).toBe(TEST_KEY);
    expect(assertTestKey(["rk", "test", "abc"].join("_"), "KEY")).toBe(["rk", "test", "abc"].join("_"));
  });

  it("refuses missing, live and unrecognised keys", () => {
    expect(() => assertTestKey(undefined, "KEY")).toThrow(/KEY is not set/);
    expect(() => assertTestKey("   ", "KEY")).toThrow(/KEY is not set/);
    expect(() => assertTestKey(LIVE_KEY, "KEY")).toThrow(/live key/);
    expect(() => assertTestKey(["rk", "live", "abc"].join("_"), "KEY")).toThrow(/live key/);
    expect(() => assertTestKey(["pk", "test", "abc"].join("_"), "KEY")).toThrow(/doesn't look like a Stripe test key/);
  });
});

describe("stripeMode and shopCheckoutGateway", () => {
  it("defaults to mock, accepts test and rejects anything else", () => {
    expect(stripeMode({})).toBe("mock");
    expect(stripeMode({ STRIPE_MODE: "  " })).toBe("mock");
    expect(stripeMode({ STRIPE_MODE: "test" })).toBe("test");
    expect(() => stripeMode({ STRIPE_MODE: "live" })).toThrow(/mock or test/);
  });

  it("returns one shared fake in mock mode", () => {
    const first = shopCheckoutGateway({ STRIPE_MODE: "mock" });
    expect(first).toBeInstanceOf(FakeStripe);
    expect(shopCheckoutGateway({})).toBe(first);
  });

  it("uses the real gateway in test mode, refuses a live key and never falls back to the fake", () => {
    expect(() => shopCheckoutGateway({ STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: LIVE_KEY })).toThrow(/live key/);
    expect(() => shopCheckoutGateway({ STRIPE_MODE: "test" })).toThrow(/not set/);
    const real = shopCheckoutGateway({ STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: TEST_KEY });
    expect(real).toBeInstanceOf(StripeCheckoutGateway);
    expect(real.mode).toBe("test");
    expect(shopCheckoutGateway({ STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: TEST_KEY })).toBe(real);
    expect(shopCheckoutGateway({ STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: `${TEST_KEY}2` })).not.toBe(real);
  });
});

describe("StripeCheckoutGateway", () => {
  it("creates a session with the idempotency key and refuses a session without a URL", async () => {
    const { client, gateway } = stubStripe();
    const params = { mode: "payment" as const };
    expect(await gateway.createCheckoutSession(params, "order-1:1")).toEqual({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(client.checkout.sessions.create).toHaveBeenCalledWith(params, { idempotencyKey: "order-1:1" });

    const noUrl = stubStripe({ create: async () => ({ id: "cs_test_2", url: null }) });
    await expect(noUrl.gateway.createCheckoutSession(params, "order-1:2")).rejects.toThrow(/without a URL/);
  });

  it("expires an open session", async () => {
    const { client, gateway } = stubStripe();
    expect(await gateway.expireCheckoutSession("cs_test_1")).toBe("expired");
    expect(client.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("tells a paid session from an already expired one when expiry is refused", async () => {
    const paid = stubStripe({ expire: async () => { throw invalidRequest(); }, retrieve: async () => ({ status: "complete" }) });
    expect(await paid.gateway.expireCheckoutSession("cs_test_1")).toBe("complete");
    const gone = stubStripe({ expire: async () => { throw invalidRequest(); }, retrieve: async () => ({ status: "expired" }) });
    expect(await gone.gateway.expireCheckoutSession("cs_test_1")).toBe("already_expired");
  });

  it("rethrows when the session is still open or Stripe fails for another reason", async () => {
    const open = stubStripe({ expire: async () => { throw invalidRequest(); }, retrieve: async () => ({ status: "open" }) });
    await expect(open.gateway.expireCheckoutSession("cs_test_1")).rejects.toBeInstanceOf(Stripe.errors.StripeInvalidRequestError);

    const outage = stubStripe({ expire: async () => { throw new Stripe.errors.StripeAPIError({ message: "Stripe is down", type: "api_error" }); } });
    await expect(outage.gateway.expireCheckoutSession("cs_test_1")).rejects.toBeInstanceOf(Stripe.errors.StripeAPIError);
    expect(outage.client.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("finds the free-delivery shipping rate by metadata once, then caches it", async () => {
    const { client, gateway } = stubStripe({ rates: [
      { id: "shr_other", metadata: {} },
      { id: "shr_free", metadata: { ...FREE_DELIVERY_METADATA } },
    ] });
    expect(await gateway.freeShippingRateId()).toBe("shr_free");
    expect(await gateway.freeShippingRateId()).toBe("shr_free");
    expect(client.shippingRates.list).toHaveBeenCalledTimes(1);
  });

  it("asks for stripe:setup when there is no free-delivery rate", async () => {
    const { gateway } = stubStripe({ rates: [{ id: "shr_other", metadata: { dealwise: "something_else" } }] });
    await expect(gateway.freeShippingRateId()).rejects.toThrow(/pnpm stripe:setup/);
  });
});

describe("FakeStripe", () => {
  it("honours idempotency keys and reports paid and expired sessions", async () => {
    const fake = new FakeStripe();
    const params = { mode: "payment" as const, success_url: "https://shop.example/pay/X/thanks?session_id={CHECKOUT_SESSION_ID}" };
    const first = await fake.createCheckoutSession(params, "k1");
    expect(first.url).toBe(`https://shop.example/pay/X/thanks?session_id=${first.id}`);
    expect(await fake.createCheckoutSession(params, "k1")).toEqual(first);
    expect(fake.created).toHaveLength(1);

    const second = await fake.createCheckoutSession({ mode: "payment" }, "k2");
    expect(second.url).toBe("/");
    fake.complete(second.id);
    expect(fake.sessionStatus(second.id)).toBe("complete");
    expect(await fake.expireCheckoutSession(second.id)).toBe("complete");

    expect(await fake.expireCheckoutSession(first.id)).toBe("expired");
    expect(await fake.expireCheckoutSession(first.id)).toBe("already_expired");
    expect(fake.expired).toEqual([first.id]);
  });
});
