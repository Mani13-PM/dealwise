import Stripe from "stripe";

/**
 * The few Stripe calls the shop makes for buyer payments, behind one small
 * interface so tests and STRIPE_MODE=mock use FakeStripe and never the
 * network. Mock mode is explicit: a failed test-mode call never falls back
 * to the fake.
 */

export type CheckoutSessionParams = Stripe.Checkout.SessionCreateParams;

export interface CreatedSession {
  id: string;
  url: string;
}

/** What happened when we asked Stripe to expire a session. */
export type ExpireResult = "expired" | "already_expired" | "complete";

export interface CheckoutGateway {
  readonly mode: "mock" | "test";
  createCheckoutSession(params: CheckoutSessionParams, idempotencyKey: string): Promise<CreatedSession>;
  expireCheckoutSession(id: string): Promise<ExpireResult>;
  /** The free-delivery shipping rate made by `pnpm stripe:setup`. */
  freeShippingRateId(): Promise<string>;
}

/** Marks the shipping rate made by `pnpm stripe:setup`. */
export const FREE_DELIVERY_METADATA = { dealwise: "free_delivery" } as const;

/** Refuses anything but a test key: only the organisers' sandbox is allowed. */
export function assertTestKey(key: string | undefined, name: string): string {
  const value = key?.trim();
  if (!value) throw new Error(`${name} is not set. Add the organisers' sandbox test key to .env, or use STRIPE_MODE=mock.`);
  if (/^(sk|rk)_live_/.test(value)) throw new Error(`${name} is a live key. Only the organisers' test sandbox may be used.`);
  if (!/^(sk|rk)_test_/.test(value)) throw new Error(`${name} doesn't look like a Stripe test key.`);
  return value;
}

/** The pinned API version, so a dashboard upgrade can't change request or event shapes. */
export const STRIPE_API_VERSION = "2026-11-18.endive" as const;

export function stripeClient(key: string): Stripe {
  return new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2, appInfo: { name: "Dealwise AI Assistant" } });
}

export class StripeCheckoutGateway implements CheckoutGateway {
  readonly mode = "test" as const;
  private shippingRate: string | null = null;

  constructor(private readonly stripe: Stripe) {}

  async createCheckoutSession(params: CheckoutSessionParams, idempotencyKey: string): Promise<CreatedSession> {
    const session = await this.stripe.checkout.sessions.create(params, { idempotencyKey });
    if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");
    return { id: session.id, url: session.url };
  }

  async expireCheckoutSession(id: string): Promise<ExpireResult> {
    try {
      await this.stripe.checkout.sessions.expire(id);
      return "expired";
    } catch (error) {
      // Not open any more: find out whether it was paid or had already expired.
      if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
      const session = await this.stripe.checkout.sessions.retrieve(id);
      if (session.status === "complete") return "complete";
      if (session.status === "expired") return "already_expired";
      throw error;
    }
  }

  async freeShippingRateId(): Promise<string> {
    if (this.shippingRate) return this.shippingRate;
    for await (const rate of this.stripe.shippingRates.list({ active: true, limit: 100 })) {
      if (rate.metadata?.dealwise === FREE_DELIVERY_METADATA.dealwise) {
        this.shippingRate = rate.id;
        return rate.id;
      }
    }
    throw new Error("No free-delivery shipping rate in Stripe. Run `pnpm stripe:setup` first.");
  }
}

/** Records every call and returns fixed-format ids, for tests and STRIPE_MODE=mock. */
export class FakeStripe implements CheckoutGateway {
  readonly mode = "mock" as const;
  readonly created: { id: string; params: CheckoutSessionParams; idempotencyKey: string }[] = [];
  readonly expired: string[] = [];
  private readonly status = new Map<string, "open" | "complete" | "expired">();
  private count = 0;

  async createCheckoutSession(params: CheckoutSessionParams, idempotencyKey: string): Promise<CreatedSession> {
    const previous = this.created.find((c) => c.idempotencyKey === idempotencyKey);
    if (previous) return { id: previous.id, url: this.urlFor(previous.id, previous.params) };
    const id = `cs_test_mock_${String(++this.count).padStart(4, "0")}`;
    this.created.push({ id, params, idempotencyKey });
    this.status.set(id, "open");
    return { id, url: this.urlFor(id, params) };
  }

  async expireCheckoutSession(id: string): Promise<ExpireResult> {
    const status = this.status.get(id);
    if (status === "complete") return "complete";
    if (status === "expired") return "already_expired";
    this.status.set(id, "expired");
    this.expired.push(id);
    return "expired";
  }

  async freeShippingRateId(): Promise<string> {
    return "shr_mock_free_delivery";
  }

  /** Test helper: the buyer paid this session. */
  complete(id: string) {
    this.status.set(id, "complete");
  }

  sessionStatus(id: string) {
    return this.status.get(id);
  }

  /** There is no hosted page in mock mode, so "paying" goes straight to the success page. */
  private urlFor(id: string, params: CheckoutSessionParams): string {
    return (params.success_url ?? "/").replace("{CHECKOUT_SESSION_ID}", id);
  }
}
