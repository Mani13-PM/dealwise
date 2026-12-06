import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import Stripe from "stripe";
import type { Db } from "@/lib/db/client";
import { conversations, leads, orderLineItems, orders, productVariants, products, stripeEvents, usageEvents } from "@/lib/db/schema";
import { appendMessage, setLeadStage } from "@/lib/conversations";
import { promoteAfterPurchase } from "@/lib/crm";
import type { Tx } from "@/lib/pim/service";
import { markQuotePaid } from "@/lib/quotes";
import { onInvoiceEvent, onPlanCheckout, onSubscriptionEvent } from "./billing";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface WebhookSecrets {
  shop?: string;
  billing?: string;
}

/** Verifies the untouched Stripe body and processes the event transactionally. */
export async function receiveStripeWebhook(db: Db, rawBody: Buffer, signature: string | null, secrets: WebhookSecrets): Promise<number> {
  if (!signature) return 400;
  const configured = [...new Set([secrets.shop, secrets.billing].map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];
  if (configured.length === 0) return 500;

  let event: Stripe.Event | undefined;
  for (const secret of configured) {
    try {
      event = Stripe.webhooks.constructEvent(rawBody, signature, secret);
      break;
    } catch {
      // A single route can accept distinct shop and billing endpoint secrets.
    }
  }
  if (!event) return 400;

  const account = eventAccount(event);
  const objectId = "id" in event.data.object && typeof event.data.object.id === "string" ? event.data.object.id : event.id;
  try {
    await db.transaction(async (tx) => {
      await tx.insert(stripeEvents).values({ id: event.id, type: event.type, account, objectId, status: "received" }).onConflictDoNothing();
      const [stored] = await tx.select().from(stripeEvents).where(eq(stripeEvents.id, event.id)).for("update");
      if (!stored || stored.status === "processed" || stored.status === "ignored") return;

      const handled = await dispatch(tx, event);
      await tx.update(stripeEvents).set({ status: handled ? "processed" : "ignored", errorCode: null, processedAt: new Date() }).where(eq(stripeEvents.id, event.id));
    });
    return 200;
  } catch (error) {
    // The transaction rolls back all business writes. Persist a safe marker so
    // Stripe retries and operators can see that this event did not finish.
    try {
      await db.insert(stripeEvents).values({ id: event.id, type: event.type, account, objectId, status: "failed", errorCode: safeErrorCode(error) })
        .onConflictDoUpdate({ target: stripeEvents.id, set: { status: "failed", errorCode: safeErrorCode(error) } });
    } catch {
      // Returning 500 still asks Stripe to retry if persistence is unavailable.
    }
    return 500;
  }
}

function eventAccount(event: Stripe.Event): "shop" | "billing" {
  if (event.type.startsWith("invoice.") || event.type.startsWith("customer.subscription.") || event.type.startsWith("subscription_schedule.")) return "billing";
  if (event.type === "checkout.session.completed" && (event.data.object as Stripe.Checkout.Session).mode === "subscription") return "billing";
  return "shop";
}

function safeErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(error.code)) return error.code;
  return "handler_error";
}

async function dispatch(tx: Tx, event: Stripe.Event): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode === "subscription") return onPlanCheckout(tx, session);
      return session.payment_status === "paid" ? markPaid(tx, session) : false;
    }
    case "checkout.session.async_payment_succeeded":
      return markPaid(tx, event.data.object as Stripe.Checkout.Session);
    case "checkout.session.async_payment_failed":
      return noteFailedAttempt(tx, event.data.object as Stripe.Checkout.Session);
    case "checkout.session.expired":
      return findSessionOrder(tx, event.data.object as Stripe.Checkout.Session) !== null;
    case "payment_intent.payment_failed":
      return noteFailedIntent(tx, event.data.object as Stripe.PaymentIntent);
    case "charge.refunded":
      return markRefunded(tx, event.data.object as Stripe.Charge);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return onSubscriptionEvent(tx, event.data.object, event.type, event.created);
    case "invoice.finalized":
    case "invoice.paid":
    case "invoice.payment_failed":
      return onInvoiceEvent(tx, event.data.object, event.type, event.created);
    default:
      return false;
  }
}

function orderIdFromSession(session: Stripe.Checkout.Session): string | null {
  const clientReference = session.client_reference_id;
  const metadataId = session.metadata?.order_id;
  if (clientReference && metadataId && clientReference !== metadataId) return null;
  const id = clientReference ?? metadataId;
  return id && UUID.test(id) ? id : null;
}

async function findSessionOrder(tx: Tx, session: Stripe.Checkout.Session) {
  // A quote's Payment Link (DW-10): the link id is the match (G15); metadata must agree if present.
  const linkId = typeof session.payment_link === "string" ? session.payment_link : session.payment_link?.id ?? null;
  if (linkId) {
    const [order] = await tx.select().from(orders).where(eq(orders.stripePaymentLinkId, linkId));
    if (!order) return null;
    if (session.metadata?.merchant_id && session.metadata.merchant_id !== order.merchantId) return null;
    if (session.metadata?.order_id && session.metadata.order_id !== order.id) return null;
    return order;
  }
  const orderId = orderIdFromSession(session);
  const merchantId = session.metadata?.merchant_id;
  if (!orderId || !merchantId || !UUID.test(merchantId)) return null;
  const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)));
  return order ?? null;
}

async function markPaid(tx: Tx, session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.mode !== "payment" || session.payment_status !== "paid" || !session.currency || session.amount_total === null) return false;
  const order = await findSessionOrder(tx, session);
  if (!order) return false;
  const [locked] = await tx.select().from(orders).where(and(eq(orders.id, order.id), eq(orders.merchantId, order.merchantId))).for("update");
  if (!locked) return false;

  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  // Paid through the quote's Payment Link: its first completed session is the expected one.
  const viaLink = Boolean(locked.stripePaymentLinkId) && session.payment_link !== null && session.payment_link !== undefined;
  if (locked.status === "paid" || locked.status === "refunded") {
    if ((paymentIntentId && locked.stripePaymentIntentId !== paymentIntentId) || locked.stripeCheckoutSessionId !== session.id) await addOrderFlag(tx, locked.merchantId, locked.id, "double_payment");
    return true;
  }

  const lines = await tx.select().from(orderLineItems).where(eq(orderLineItems.orderId, locked.id)).orderBy(orderLineItems.variantId);
  if (lines.length === 0) return false;
  const flags = new Set(locked.flags);
  if (locked.stripeCheckoutSessionId !== session.id && !(viaLink && !locked.stripeCheckoutSessionId)) flags.add("double_payment");

  for (const line of lines) {
    if (!line.variantId || !line.productId) {
      flags.add("oversold");
      continue;
    }
    const [product] = await tx.select({ madeToOrder: products.madeToOrder }).from(products)
      .where(and(eq(products.id, line.productId), eq(products.merchantId, locked.merchantId)));
    if (!product) {
      flags.add("oversold");
      continue;
    }
    if (product.madeToOrder) continue;
    const [updated] = await tx.update(productVariants)
      .set({ stock: sql`${productVariants.stock} - ${line.quantity}` })
      .where(and(eq(productVariants.id, line.variantId), eq(productVariants.merchantId, locked.merchantId), gte(productVariants.stock, line.quantity)))
      .returning({ id: productVariants.id });
    if (!updated) flags.add("oversold");
  }

  await tx.update(orders).set({
    status: "paid",
    paidAt: new Date(),
    stripePaymentIntentId: paymentIntentId,
    ...(viaLink ? { stripeCheckoutSessionId: session.id } : {}),
    presentmentCurrency: session.currency.toLowerCase(),
    presentmentTotal: session.amount_total,
    shipCountry: session.collected_information?.shipping_details?.address?.country ?? null,
    flags: [...flags],
    updatedAt: new Date(),
  }).where(and(eq(orders.id, locked.id), eq(orders.merchantId, locked.merchantId)));

  if (locked.quoteId) await markQuotePaid(tx, locked.quoteId);
  if (locked.customerId) await promoteAfterPurchase(tx, locked.merchantId, locked.customerId);
  if (locked.conversationId) {
    const [conversation] = await tx.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.id, locked.conversationId), eq(conversations.merchantId, locked.merchantId)));
    if (conversation) {
      const [lead] = await tx.select({ id: leads.id }).from(leads)
        .where(and(eq(leads.conversationId, conversation.id), eq(leads.merchantId, locked.merchantId)));
      if (lead) await setLeadStage(tx, locked.merchantId, conversation.id, "won");
      await appendMessage(tx, locked.merchantId, conversation.id, {
        role: "assistant",
        text: `Payment received for ${locked.number ?? "your order"}. The shop will confirm the delivery timing shortly.`,
      });
    }
  }
  await tx.insert(usageEvents).values({ merchantId: locked.merchantId, orderId: locked.id, kind: "order_paid", identifier: locked.id, value: 1 }).onConflictDoNothing();
  return true;
}

async function noteFailedAttempt(tx: Tx, session: Stripe.Checkout.Session): Promise<boolean> {
  const order = await findSessionOrder(tx, session);
  if (!order || order.status === "paid" || order.status === "refunded") return Boolean(order);
  await addOrderFlag(tx, order.merchantId, order.id, "payment_failed_attempt");
  return true;
}

async function noteFailedIntent(tx: Tx, intent: Stripe.PaymentIntent): Promise<boolean> {
  const orderId = intent.metadata?.order_id;
  const merchantId = intent.metadata?.merchant_id;
  if (!orderId || !merchantId || !UUID.test(orderId) || !UUID.test(merchantId)) return false;
  const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)));
  if (!order || order.status === "paid" || order.status === "refunded") return Boolean(order);
  await addOrderFlag(tx, order.merchantId, order.id, "payment_failed_attempt");
  return true;
}

async function markRefunded(tx: Tx, charge: Stripe.Charge): Promise<boolean> {
  const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId || charge.amount <= 0 || charge.amount_refunded < charge.amount) return Boolean(intentId);
  const [order] = await tx.select().from(orders).where(eq(orders.stripePaymentIntentId, intentId)).for("update");
  if (!order) return false;
  if (order.status !== "paid") return true;

  await tx.update(orders).set({ status: "refunded", updatedAt: new Date() }).where(and(eq(orders.id, order.id), eq(orders.merchantId, order.merchantId)));
  await tx.insert(usageEvents).values({
    merchantId: order.merchantId,
    orderId: order.id,
    kind: "order_refunded",
    identifier: `${order.id}:refund`,
    value: -1,
  }).onConflictDoNothing();
  return true;
}

async function addOrderFlag(tx: Tx, merchantId: string, orderId: string, flag: string): Promise<void> {
  await tx.update(orders).set({ flags: sql`CASE WHEN ${flag} = ANY(${orders.flags}) THEN ${orders.flags} ELSE array_append(${orders.flags}, ${flag}) END`, updatedAt: new Date() })
    .where(and(eq(orders.merchantId, merchantId), eq(orders.id, orderId)));
}
