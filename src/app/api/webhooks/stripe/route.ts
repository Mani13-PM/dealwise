import { getDb } from "@/lib/db/client";
import { receiveStripeWebhook } from "@/lib/stripe/webhook";

export async function POST(request: Request): Promise<Response> {
  const rawBody = Buffer.from(await request.arrayBuffer());
  const status = await receiveStripeWebhook(getDb(), rawBody, request.headers.get("stripe-signature"), {
    shop: process.env.STRIPE_SHOP_WEBHOOK_SECRET,
    billing: process.env.STRIPE_BILLING_WEBHOOK_SECRET,
  });
  return new Response(null, { status });
}
