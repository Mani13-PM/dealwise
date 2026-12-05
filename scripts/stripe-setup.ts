import { assertTestKey, FakeSetupGateway, runStripeSetup, stripeClient, stripeMode, stripeSetupGateway } from "../src/lib/stripe";

async function main() {
  const mode = stripeMode();
  const intervalValue = process.env.STRIPE_BILLING_INTERVAL?.trim() || "day";
  if (intervalValue !== "day" && intervalValue !== "month") throw new Error("STRIPE_BILLING_INTERVAL must be day or month.");

  const result = mode === "mock"
    ? await runStripeSetup(new FakeSetupGateway(), { interval: intervalValue })
    : await runStripeSetup(
        stripeSetupGateway(
          stripeClient(assertTestKey(process.env.STRIPE_BILLING_SECRET_KEY || process.env.STRIPE_SHOP_SECRET_KEY, "STRIPE_BILLING_SECRET_KEY")),
          stripeClient(assertTestKey(process.env.STRIPE_SHOP_SECRET_KEY, "STRIPE_SHOP_SECRET_KEY")),
        ),
        { appBaseUrl: process.env.APP_BASE_URL, interval: intervalValue },
      );

  for (const [label, value] of Object.entries({ meter: result.meter, product: result.product, price: result.price, shippingRate: result.shippingRate })) {
    console.log(`${label}: ${value.id} (${value.created ? "created" : "found"})`);
  }
  if (result.webhook) {
    console.log(`webhook: ${result.webhook.id} (${result.webhook.created ? "created" : "found"})`);
    if (result.webhook.secret) console.log(`New webhook signing secret (add it to STRIPE_SHOP_WEBHOOK_SECRET): ${result.webhook.secret}`);
  } else {
    console.log("webhook: skipped (APP_BASE_URL must be a public https URL)");
  }
}

main().catch((error: unknown) => {
  console.error(`Stripe setup failed (${error instanceof Error ? error.name : "unknown error"}).`);
  process.exitCode = 1;
});
