import { after } from "next/server";
import { getDb } from "@/lib/db/client";
import { deactivateClosedLinks } from "@/lib/quotes";
import { billingGateway, shopCheckoutGateway } from "@/lib/stripe";
import { flushAllPendingUsage } from "@/lib/stripe/billing";
import { receiveStripeWebhook } from "@/lib/stripe/webhook";
import { demoSellerEnv } from "@/server/keys";

export async function POST(request: Request): Promise<Response> {
  const rawBody = Buffer.from(await request.arrayBuffer());
  const db = getDb();
  // The shop's signing secret is the one saved in Settings, else the environment's (DW-15).
  const env = await demoSellerEnv();
  const status = await receiveStripeWebhook(db, rawBody, request.headers.get("stripe-signature"), {
    shop: env.STRIPE_SHOP_WEBHOOK_SECRET,
    billing: process.env.STRIPE_BILLING_WEBHOOK_SECRET,
  });
  // Best effort after the answer: the usage rows are already saved as pending,
  // and the Billing page and the next webhook flush them again.
  if (status === 200) {
    after(async () => {
      try {
        await flushAllPendingUsage(db, billingGateway());
      } catch {
        // A key problem in test mode: the rows stay pending and the Billing page shows the error.
      }
      // Paid, expired and cancelled quotes keep their Payment Link until it is switched off here
      // or on the next Quotes page load (DW-10). A link is limited to one payment anyway.
      try {
        await deactivateClosedLinks(db, shopCheckoutGateway(env));
      } catch {
        // Left for the next run: the quote has no linkDeactivatedAt yet.
      }
    });
  }
  return new Response(null, { status });
}
