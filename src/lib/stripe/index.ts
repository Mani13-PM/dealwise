import { StripeBillingGateway, type BillingGateway } from "./billing-gateway";
import { assertTestKey, FakeStripe, StripeCheckoutGateway, stripeClient, type ShopGateway } from "./gateway";

export * from "./billing-gateway";
export * from "./gateway";
export * from "./setup";

export type StripeMode = "mock" | "test";

/** STRIPE_MODE: `mock` (default, visible in the UI) or `test` (the organisers' sandbox). Anything else is an error. */
export function stripeMode(env: Record<string, string | undefined> = process.env): StripeMode {
  const mode = (env.STRIPE_MODE ?? "mock").trim() || "mock";
  if (mode !== "mock" && mode !== "test") throw new Error(`STRIPE_MODE must be mock or test, not ${mode}`);
  return mode;
}

let fake: FakeStripe | null = null;
let real: { key: string; gateway: StripeCheckoutGateway } | null = null;

/**
 * The seller's Stripe account, for buyer Checkout and quote Payment Links. One
 * instance per key. Pass `sellerEnv(...)` (DW-15) so a key saved in Settings wins.
 */
export function shopCheckoutGateway(env: Record<string, string | undefined>): ShopGateway {
  if (stripeMode(env) === "mock") return (fake ??= new FakeStripe());
  const key = assertTestKey(env.STRIPE_SHOP_SECRET_KEY, "STRIPE_SHOP_SECRET_KEY");
  if (real?.key !== key) real = { key, gateway: new StripeCheckoutGateway(stripeClient(key)) };
  return real.gateway;
}

let billing: { key: string; gateway: StripeBillingGateway } | null = null;

/**
 * Dealwise's own Stripe account, for the seller's usage plan (DW-12). Null in
 * mock mode: no plan can be started and nothing is sent to a meter, and the
 * Billing page says so. A test-mode key problem is an error, never mock.
 */
export function billingGateway(env: Record<string, string | undefined> = process.env): BillingGateway | null {
  if (stripeMode(env) === "mock") return null;
  const key = assertTestKey(env.STRIPE_BILLING_SECRET_KEY, "STRIPE_BILLING_SECRET_KEY");
  if (billing?.key !== key) billing = { key, gateway: new StripeBillingGateway(stripeClient(key)) };
  return billing.gateway;
}

/** STRIPE_BILLING_INTERVAL: `day` (default, the demo with a test clock) or `month`. */
export function billingInterval(env: Record<string, string | undefined> = process.env): "day" | "month" {
  const value = env.STRIPE_BILLING_INTERVAL?.trim() || "day";
  if (value !== "day" && value !== "month") throw new Error("STRIPE_BILLING_INTERVAL must be day or month.");
  return value;
}
