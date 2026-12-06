import { and, asc, eq, inArray } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db } from "@/lib/db/client";
import { buyerAccounts, conversations, customers, leads, merchants, orderLineItems, orders, productVariants, products, quotes } from "@/lib/db/schema";
import type { CheckoutGateway, CheckoutSessionParams } from "@/lib/stripe";
import type Stripe from "stripe";
import { getProductVersion } from "@/lib/pim/service";
import { evaluateDeal, type DealLineInput } from "@/lib/rules/engine";
import { getSalesPolicy } from "@/lib/rules/policy";

export type OpenPayResult =
  | { kind: "redirect"; url: string; sessionId: string }
  /** An approved quote's order: its Stripe Payment Link (DW-10). */
  | { kind: "link"; url: string }
  | { kind: "not_found" | "paid" | "expired" | "unavailable" | "confirming" };

export async function openPayLink(
  db: Db,
  merchantId: string,
  code: string,
  options: { gateway: CheckoutGateway; appBaseUrl: string; now?: Date },
): Promise<OpenPayResult> {
  if (!/^[A-Z2-7]{12}$/.test(code)) return { kind: "not_found" };
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(and(eq(orders.merchantId, merchantId), eq(orders.payCode, code))).for("update");
    if (!order) return { kind: "not_found" };
    if (order.status === "paid") return { kind: "paid" };
    if (order.status === "expired" || order.status === "cancelled" || !order.payExpiresAt) return { kind: "expired" };
    const now = options.now ?? new Date();
    if (now >= order.payExpiresAt) {
      await tx.update(orders).set({ status: "expired", updatedAt: now }).where(eq(orders.id, order.id));
      return { kind: "expired" };
    }
    if (order.status !== "pending_payment") return { kind: "unavailable" };
    if (order.quoteId) {
      // The quote's prices were checked when the seller approved it and are fixed in its Payment Link.
      const [quote] = await tx.select({ status: quotes.status, url: quotes.paymentLinkUrl }).from(quotes).where(and(eq(quotes.merchantId, merchantId), eq(quotes.id, order.quoteId)));
      return quote?.status === "sent" && quote.url ? { kind: "link", url: quote.url } : { kind: "unavailable" };
    }

    const lines = await tx.select().from(orderLineItems).where(eq(orderLineItems.orderId, order.id)).orderBy(asc(orderLineItems.position));
    if (!lines.length || lines.some((line) => !line.productId || !line.variantId)) return { kind: "unavailable" };
    const productIds = [...new Set(lines.map((line) => line.productId!))];
    const variantIds = [...new Set(lines.map((line) => line.variantId!))];
    const productRows = await tx.select({ id: products.id, active: products.active, madeToOrder: products.madeToOrder }).from(products)
      .where(and(eq(products.merchantId, merchantId), inArray(products.id, productIds)));
    const variantRows = await tx.select({ id: productVariants.id, stock: productVariants.stock }).from(productVariants)
      .where(and(eq(productVariants.merchantId, merchantId), inArray(productVariants.id, variantIds)));
    const productMap = new Map(productRows.map((product) => [product.id, product]));
    const stockMap = new Map(variantRows.map((variant) => [variant.id, variant.stock]));
    const unavailable = lines.some((line) => {
      const product = productMap.get(line.productId!);
      return !product || !product.active || (!product.madeToOrder && (stockMap.get(line.variantId!) ?? -1) < line.quantity);
    });
    if (unavailable) return { kind: "unavailable" };

    const [policy, conversation, customer, lead, ...snapshots] = await Promise.all([
      getSalesPolicy(tx, merchantId),
      order.conversationId ? tx.select().from(conversations).where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, order.conversationId))).then((rows) => rows[0] ?? null) : Promise.resolve(null),
      order.customerId ? tx.select({ type: customers.type }).from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.id, order.customerId))).then((rows) => rows[0] ?? null) : Promise.resolve(null),
      order.conversationId ? tx.select().from(leads).where(and(eq(leads.merchantId, merchantId), eq(leads.conversationId, order.conversationId))).then((rows) => rows[0] ?? null) : Promise.resolve(null),
      ...lines.map((line) => line.productId ? getProductVersion(tx, line.productId, line.productVersion) : Promise.resolve(null)),
    ]);
    if (!conversation) return { kind: "unavailable" };
    const decisionLines: DealLineInput[] = [];
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const snapshot = snapshots[index];
      const liveProduct = productMap.get(line.productId!);
      const stock = stockMap.get(line.variantId!);
      if (!snapshot || !liveProduct || stock === undefined) return { kind: "unavailable" };
      decisionLines.push({
        product: {
          productId: line.productId!,
          version: snapshot.version,
          sku: snapshot.sku,
          name: snapshot.name,
          currency: snapshot.currency,
          price: line.unitPrice,
          minPrice: snapshot.minPrice,
          madeToOrder: snapshot.madeToOrder,
          leadTimeDays: snapshot.leadTimeDays,
          active: liveProduct.active,
        },
        variant: { id: line.variantId!, sku: line.sku, size: line.size, colour: line.colour, stock },
        quantity: line.quantity,
        discountBps: line.discountBps,
      });
    }
    const decision = evaluateDeal(policy, {
      lines: decisionLines,
      customerType: customer?.type ?? null,
      destinationCountry: lead?.details.destinationCountry,
      countriesServed: policy.countriesServed,
      today: now.toISOString().slice(0, 10),
    });
    if (decision.outcome !== "allowed" || decision.subtotal !== order.subtotal || decision.discountTotal !== order.discountTotal || decision.total !== order.total) return { kind: "unavailable" };

    if (order.stripeCheckoutSessionId) {
      const expired = await options.gateway.expireCheckoutSession(order.stripeCheckoutSessionId);
      if (expired === "complete") return { kind: "confirming" };
    }

    const [merchant] = await tx.select().from(merchants).where(and(eq(merchants.id, merchantId), eq(merchants.id, order.merchantId)));
    if (!merchant || !merchant.countriesServed.length) return { kind: "unavailable" };
    const [buyer] = order.buyerAccountId
      ? await tx.select({ email: buyerAccounts.email }).from(buyerAccounts).where(and(eq(buyerAccounts.id, order.buyerAccountId), eq(buyerAccounts.merchantId, merchantId)))
      : [];
    const attempt = order.checkoutAttempts + 1;
    const shippingRateId = await options.gateway.freeShippingRateId();
    const baseUrl = new URL(options.appBaseUrl).origin;
    const params: CheckoutSessionParams = {
      mode: "payment",
      currency: order.currency.toLowerCase(),
      line_items: lines.map((line) => ({
        quantity: 1,
        price_data: {
          currency: order.currency.toLowerCase(),
          unit_amount: line.lineTotal,
          product_data: { name: `${line.name} · ${line.size} · ${line.colour} × ${line.quantity}` },
        },
      })),
      shipping_address_collection: { allowed_countries: merchant.countriesServed as NonNullable<Stripe.Checkout.SessionCreateParams["shipping_address_collection"]>["allowed_countries"] },
      shipping_options: [{ shipping_rate: shippingRateId }],
      ...(buyer ? { customer_email: buyer.email } : {}),
      client_reference_id: order.id,
      metadata: { order_id: order.id, merchant_id: merchantId },
      payment_intent_data: { metadata: { order_id: order.id, merchant_id: merchantId } },
      success_url: `${baseUrl}/pay/${code}/thanks?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/bag`,
      expires_at: Math.floor((now.getTime() + 31 * 60 * 1000) / 1000),
      adaptive_pricing: { enabled: true },
      integration_identifier: `dealwise_checkout_${randomLabel()}`,
    };
    const session = await options.gateway.createCheckoutSession(params, `${order.id}:${attempt}`);
    await tx.update(orders).set({ stripeCheckoutSessionId: session.id, checkoutAttempts: attempt, updatedAt: now }).where(eq(orders.id, order.id));
    return { kind: "redirect", url: session.url, sessionId: session.id };
  });
}

function randomLabel(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  const bytes = randomBytes(8);
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

