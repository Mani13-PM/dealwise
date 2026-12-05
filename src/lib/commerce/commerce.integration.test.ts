import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { conversations, orders, salesPolicies } from "@/lib/db/schema";
import { listProducts } from "@/lib/pim/service";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { addToCart, getCart, openPayLink, setCartDiscount, startCheckout } from "./index";
import { FakeStripe } from "@/lib/stripe";
import { FakeSetupGateway, runStripeSetup, WEBHOOK_EVENTS } from "@/lib/stripe/setup";

let handle: DbHandle;
let merchantId: string;
let sku: string;
let size: string;
let colour: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  const products = await listProducts(handle.db, merchantId);
  const first = products.find((product) => product.stock.some((variant) => variant.stock > 0));
  if (!first) throw new Error("Seeded catalogue has no in-stock product.");
  const variant = first.stock.find((item) => item.stock > 0)!;
  sku = first.sku;
  size = variant.size;
  colour = variant.colour;
});
afterAll(async () => handle.close());

async function conversation(label: string) {
  const [row] = await handle.db.insert(conversations).values({ merchantId, channel: "web", externalId: `dw09-${label}-${crypto.randomUUID()}` }).returning();
  return row;
}

describe("DW-09 cart and checkout", () => {
  it("prices allowed cart lines through the rules engine and saves nothing needing approval", async () => {
    const allowed = await conversation("allowed");
    const cart = await addToCart(handle.db, merchantId, allowed.id, { sku, size, colour, quantity: 1 });
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]).toMatchObject({ sku, size, colour, discountBps: 0 });
    expect(cart.total).toBe(cart.lines[0].lineTotal);

    const approval = await conversation("approval");
    await addToCart(handle.db, merchantId, approval.id, { sku, size, colour, quantity: 1 });
    await expect(setCartDiscount(handle.db, merchantId, approval.id, 6)).rejects.toMatchObject({ code: "needs_approval" });
    expect((await getCart(handle.db, merchantId, approval.id))?.lines[0].discountBps).toBe(0);
  });

  it("applies the automatic 5% discount and refuses approval-only and prohibited discounts without saving", async () => {
    const automatic = await conversation("discount-auto");
    await addToCart(handle.db, merchantId, automatic.id, { sku, size, colour, quantity: 1 });
    const discounted = await setCartDiscount(handle.db, merchantId, automatic.id, 5);
    expect(discounted.lines[0].discountBps).toBe(500);
    await expect(setCartDiscount(handle.db, merchantId, automatic.id, 1)).rejects.toMatchObject({ code: "discount_already_used" });

    const approval = await conversation("discount-approval");
    await addToCart(handle.db, merchantId, approval.id, { sku, size, colour, quantity: 1 });
    await expect(setCartDiscount(handle.db, merchantId, approval.id, 6)).rejects.toMatchObject({ code: "needs_approval" });
    expect((await getCart(handle.db, merchantId, approval.id))?.lines[0].discountBps).toBe(0);

    const refused = await conversation("discount-refused");
    await addToCart(handle.db, merchantId, refused.id, { sku, size, colour, quantity: 1 });
    await expect(setCartDiscount(handle.db, merchantId, refused.id, 31)).rejects.toMatchObject({ code: "refused" });
    expect((await getCart(handle.db, merchantId, refused.id))?.lines[0].discountBps).toBe(0);
  });

  it("refuses unavailable and insufficient stock", async () => {
    const products = await listProducts(handle.db, merchantId);
    const soldOut = products.find((product) => !product.madeToOrder && product.stock.some((variant) => variant.stock === 0));
    if (soldOut) {
      const variant = soldOut.stock.find((item) => item.stock === 0)!;
      await expect(addToCart(handle.db, merchantId, (await conversation("sold-out")).id, { sku: soldOut.sku, size: variant.size, colour: variant.colour, quantity: 1 })).rejects.toMatchObject({ code: "refused" });
    }
    const inStock = products.find((product) => !product.madeToOrder && product.stock.some((variant) => variant.stock > 0));
    const variant = inStock?.stock.find((item) => item.stock > 0);
    if (!inStock || !variant) throw new Error("Seeded catalogue has no finite stock variant.");
    await expect(addToCart(handle.db, merchantId, (await conversation("insufficient")).id, { sku: inStock.sku, size: variant.size, colour: variant.colour, quantity: variant.stock + 1 })).rejects.toMatchObject({ code: "refused" });
  });

  it("starts checkout with a pay code, order number and frozen, backend-priced lines", async () => {
    const conv = await conversation("checkout");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    const started = await startCheckout(handle.db, merchantId, conv.id, { now: new Date("2026-12-05T00:00:00Z") });
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, started.orderId));
    expect(order).toMatchObject({ status: "pending_payment", number: expect.stringMatching(/^ORD-\d+$/), payCode: expect.stringMatching(/^[A-Z2-7]{12}$/) });
    expect(order.payExpiresAt?.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    expect(started.cart.total).toBe(started.cart.subtotal - started.cart.discountTotal);
  });

  it("creates Stripe only from the saved order lines with free shipping, country limits and metadata", async () => {
    const conv = await conversation("pay-session");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    const started = await startCheckout(handle.db, merchantId, conv.id);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, started.orderId));
    const gateway = new FakeStripe();
    const result = await openPayLink(handle.db, merchantId, started.payCode, { gateway, appBaseUrl: "https://shop.example" });
    expect(result.kind).toBe("redirect");
    expect(gateway.created).toHaveLength(1);
    const params = gateway.created[0].params;
    const amounts = params.line_items?.map((item) => item.price_data?.unit_amount ?? 0) ?? [];
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(order.total);
    expect(params.shipping_address_collection?.allowed_countries).toEqual(["US", "GB", "CA", "AU"]);
    expect(params.shipping_options).toEqual([{ shipping_rate: "shr_mock_free_delivery" }]);
    expect(params.metadata).toMatchObject({ order_id: order.id, merchant_id: merchantId });
    expect(params.payment_intent_data?.metadata).toMatchObject({ order_id: order.id, merchant_id: merchantId });
    expect(params.line_items?.[0]).toMatchObject({ quantity: 1 });
    expect(params.line_items?.[0].price_data?.product_data?.name).toContain("× 1");
  });

  it("expires the previous open session before creating another", async () => {
    const conv = await conversation("replace-session");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    const started = await startCheckout(handle.db, merchantId, conv.id);
    const gateway = new FakeStripe();
    await openPayLink(handle.db, merchantId, started.payCode, { gateway, appBaseUrl: "https://shop.example" });
    const oldId = gateway.created[0].id;
    await openPayLink(handle.db, merchantId, started.payCode, { gateway, appBaseUrl: "https://shop.example" });
    expect(gateway.expired).toEqual([oldId]);
    expect(gateway.created).toHaveLength(2);
    expect(gateway.created[1].idempotencyKey).toBe(`${started.orderId}:2`);
  });

  it("does not create sessions for paid or expired orders", async () => {
    const paidConv = await conversation("already-paid");
    await addToCart(handle.db, merchantId, paidConv.id, { sku, size, colour, quantity: 1 });
    const paid = await startCheckout(handle.db, merchantId, paidConv.id);
    await handle.db.update(orders).set({ status: "paid" }).where(eq(orders.id, paid.orderId));
    const gateway = new FakeStripe();
    expect(await openPayLink(handle.db, merchantId, paid.payCode, { gateway, appBaseUrl: "https://shop.example" })).toEqual({ kind: "paid" });

    const expiredConv = await conversation("already-expired");
    await addToCart(handle.db, merchantId, expiredConv.id, { sku, size, colour, quantity: 1 });
    const expired = await startCheckout(handle.db, merchantId, expiredConv.id, { now: new Date("2026-12-05T00:00:00Z") });
    expect(await openPayLink(handle.db, merchantId, expired.payCode, { gateway, appBaseUrl: "https://shop.example", now: new Date("2026-12-13T00:00:00Z") })).toEqual({ kind: "expired" });
    expect(gateway.created).toHaveLength(0);
  });

  it("rechecks changed seller rules immediately before creating a Stripe session", async () => {
    const conv = await conversation("rules-recheck");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    await setCartDiscount(handle.db, merchantId, conv.id, 5);
    const started = await startCheckout(handle.db, merchantId, conv.id);
    await handle.db.update(salesPolicies).set({ maxAutoDiscountBps: 0 }).where(eq(salesPolicies.merchantId, merchantId));
    const gateway = new FakeStripe();
    const result = await openPayLink(handle.db, merchantId, started.payCode, { gateway, appBaseUrl: "https://shop.example" });
    await handle.db.update(salesPolicies).set({ maxAutoDiscountBps: 500 }).where(eq(salesPolicies.merchantId, merchantId));
    expect(result).toEqual({ kind: "unavailable" });
    expect(gateway.created).toHaveLength(0);
  });

  it("creates Stripe setup objects once and refreshes existing webhook event subscriptions", async () => {
    const gateway = new FakeSetupGateway();
    const first = await runStripeSetup(gateway, { appBaseUrl: "https://shop.example" });
    expect(gateway.creates).toHaveLength(5);
    expect(first.webhook?.created).toBe(true);
    const second = await runStripeSetup(gateway, { appBaseUrl: "https://shop.example" });
    expect(gateway.creates).toHaveLength(5);
    expect(second.webhook?.created).toBe(false);
    expect(gateway.webhookUpdates).toHaveLength(1);
    expect(gateway.webhookUpdates[0].events).toEqual(WEBHOOK_EVENTS);
    expect(WEBHOOK_EVENTS).toContain("payment_intent.payment_failed");
    expect(second.meter.created).toBe(false);
    expect(second.product.created).toBe(false);
    expect(second.price.created).toBe(false);
    expect(second.shippingRate.created).toBe(false);
  });
});
