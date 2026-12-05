import { assertTestKey, FakeStripe, StripeCheckoutGateway, stripeClient, type CheckoutGateway } from "./gateway";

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

/** The seller's Stripe account, for buyer Checkout. One instance per process. */
export function shopCheckoutGateway(env: Record<string, string | undefined> = process.env): CheckoutGateway {
  if (stripeMode(env) === "mock") return (fake ??= new FakeStripe());
  const key = assertTestKey(env.STRIPE_SHOP_SECRET_KEY, "STRIPE_SHOP_SECRET_KEY");
  if (real?.key !== key) real = { key, gateway: new StripeCheckoutGateway(stripeClient(key)) };
  return real.gateway;
}
