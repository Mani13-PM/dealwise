import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { buyerAccounts, conversations, customers, merchants, orderLineItems, orders, productVariants, products, salesPolicies } from "@/lib/db/schema";
import { listProducts } from "@/lib/pim/service";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { addToCart, getCart, openPayLink, setCartDiscount, setCartQuantity, startCheckout } from "./index";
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

  it("returns no cart before anything is added and refuses an unknown conversation", async () => {
    expect(await getCart(handle.db, merchantId, (await conversation("no-cart")).id)).toBeNull();
    await expect(getCart(handle.db, merchantId, crypto.randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(addToCart(handle.db, merchantId, crypto.randomUUID(), { sku, size, colour, quantity: 1 })).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses out-of-range quantities and unknown products, sizes and colours", async () => {
    const conv = await conversation("bad-input");
    for (const quantity of [0, 51, 1.5]) {
      await expect(addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity })).rejects.toMatchObject({ code: "refused" });
    }
    await expect(addToCart(handle.db, merchantId, conv.id, { sku: "NO-SUCH-SKU", size, colour, quantity: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(addToCart(handle.db, merchantId, conv.id, { sku, size: "XXXXL", colour, quantity: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(addToCart(handle.db, merchantId, conv.id, { sku, size, colour: "Ultraviolet", quantity: 1 })).rejects.toMatchObject({ code: "not_found" });
    expect((await getCart(handle.db, merchantId, conv.id))?.lines ?? []).toHaveLength(0);
  });

  it("merges a repeated item into one line, matching SKU, size and colour without case", async () => {
    const conv = await conversation("merge");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    const cart = await addToCart(handle.db, merchantId, conv.id, { sku: sku.toLowerCase(), size: size.toUpperCase(), colour: colour.toUpperCase(), quantity: 1 });
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0].quantity).toBe(2);
    expect(cart.lines[0].lineTotal).toBe(cart.lines[0].unitPrice * 2);
  });

  it("changes and removes cart lines, re-pricing from the catalogue and refusing bad changes", async () => {
    const products = await listProducts(handle.db, merchantId);
    const pairs = products.flatMap((product) => product.stock.filter((variant) => variant.stock >= 3).map((variant) => ({ sku: product.sku, size: variant.size, colour: variant.colour, stock: variant.stock })));
    if (pairs.length < 2) throw new Error("Seeded catalogue needs two variants with stock of at least 3.");
    const [first, second] = pairs;
    const conv = await conversation("quantities");
    await addToCart(handle.db, merchantId, conv.id, { sku: first.sku, size: first.size, colour: first.colour, quantity: 1 });
    const both = await addToCart(handle.db, merchantId, conv.id, { sku: second.sku, size: second.size, colour: second.colour, quantity: 1 });
    const [lineA, lineB] = both.lines;

    for (const quantity of [-1, 51, 2.5]) {
      await expect(setCartQuantity(handle.db, merchantId, conv.id, lineA.id, quantity)).rejects.toMatchObject({ code: "refused" });
    }
    await expect(setCartQuantity(handle.db, merchantId, conv.id, crypto.randomUUID(), 1)).rejects.toMatchObject({ code: "not_found" });
    await expect(setCartQuantity(handle.db, merchantId, conv.id, lineA.id, first.stock + 1)).rejects.toMatchObject({ code: "refused" });

    const doubled = await setCartQuantity(handle.db, merchantId, conv.id, lineA.id, 2);
    const changed = doubled.lines.find((line) => line.sku === first.sku && line.size === first.size && line.colour === first.colour)!;
    expect(changed.quantity).toBe(2);
    expect(doubled.subtotal).toBe(doubled.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));

    const onlyA = await setCartQuantity(handle.db, merchantId, conv.id, doubled.lines.find((line) => line.sku === second.sku && line.size === second.size && line.colour === second.colour)!.id, 0);
    expect(onlyA.lines).toHaveLength(1);
    expect(onlyA.lines[0]).toMatchObject({ sku: first.sku, quantity: 2 });
    expect(lineB.id).not.toBe(onlyA.lines[0].id);

    const empty = await setCartQuantity(handle.db, merchantId, conv.id, onlyA.lines[0].id, 0);
    expect(empty).toMatchObject({ lines: [], subtotal: 0, discountTotal: 0, total: 0 });
    await expect(setCartDiscount(handle.db, merchantId, conv.id, 5)).rejects.toMatchObject({ code: "empty" });
    await expect(startCheckout(handle.db, merchantId, conv.id)).rejects.toMatchObject({ code: "empty" });
  });

  it("refuses discounts outside 0% to 90% before touching the cart", async () => {
    const conv = await conversation("discount-range");
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    for (const percent of [-1, 91, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(setCartDiscount(handle.db, merchantId, conv.id, percent)).rejects.toMatchObject({ code: "refused" });
    }
  });

  it("links a signed-in buyer's order to their customer and buyer account and prefills their email", async () => {
    const [customer] = await handle.db.insert(customers).values({ merchantId, name: "Asha Test", email: `asha-${crypto.randomUUID()}@mail.example` }).returning();
    const [account] = await handle.db.insert(buyerAccounts).values({ merchantId, email: customer.email!, passwordHash: "not-used-in-this-test", customerId: customer.id }).returning();
    const conv = await conversation("signed-in");
    await handle.db.update(conversations).set({ customerId: customer.id }).where(eq(conversations.id, conv.id));
    await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
    const started = await startCheckout(handle.db, merchantId, conv.id);
    const [order] = await handle.db.select().from(orders).where(eq(orders.id, started.orderId));
    expect(order).toMatchObject({ customerId: customer.id, buyerAccountId: account.id });
    const gateway = new FakeStripe();
    expect((await openPayLink(handle.db, merchantId, started.payCode, { gateway, appBaseUrl: "https://shop.example/some/path" })).kind).toBe("redirect");
    expect(gateway.created[0].params.customer_email).toBe(customer.email);
    expect(gateway.created[0].params.success_url).toBe(`https://shop.example/pay/${started.payCode}/thanks?session_id={CHECKOUT_SESSION_ID}`);
  });

  describe("pay links that must not create a Stripe session", () => {
    async function pendingOrder(label: string) {
      const conv = await conversation(label);
      await addToCart(handle.db, merchantId, conv.id, { sku, size, colour, quantity: 1 });
      return startCheckout(handle.db, merchantId, conv.id);
    }
    const open = (code: string, gateway = new FakeStripe()) => openPayLink(handle.db, merchantId, code, { gateway, appBaseUrl: "https://shop.example" });

    it("treats malformed and unknown codes as not found", async () => {
      const gateway = new FakeStripe();
      for (const code of ["", "abc", "abcdefghijkl", "ABCDEFGHIJK1", "ABCDEFGHIJKLM"]) expect(await open(code, gateway)).toEqual({ kind: "not_found" });
      expect(await open("ABCDEFGHIJKL", gateway)).toEqual({ kind: "not_found" });
      expect(gateway.created).toHaveLength(0);
    });

    it("treats cancelled orders as expired and marks a lapsed order expired once", async () => {
      const cancelled = await pendingOrder("pay-cancelled");
      await handle.db.update(orders).set({ status: "cancelled" }).where(eq(orders.id, cancelled.orderId));
      expect(await open(cancelled.payCode)).toEqual({ kind: "expired" });

      const lapsed = await pendingOrder("pay-lapsed");
      await handle.db.update(orders).set({ payExpiresAt: new Date(Date.now() - 1000) }).where(eq(orders.id, lapsed.orderId));
      expect(await open(lapsed.payCode)).toEqual({ kind: "expired" });
      expect((await handle.db.select().from(orders).where(eq(orders.id, lapsed.orderId)))[0].status).toBe("expired");
      expect(await open(lapsed.payCode)).toEqual({ kind: "expired" });
    });

    it("refuses refunded orders, lines that lost their product, inactive products and short stock", async () => {
      const refunded = await pendingOrder("pay-refunded");
      await handle.db.update(orders).set({ status: "refunded" }).where(eq(orders.id, refunded.orderId));
      expect(await open(refunded.payCode)).toEqual({ kind: "unavailable" });

      const orphan = await pendingOrder("pay-orphan-line");
      await handle.db.update(orderLineItems).set({ variantId: null }).where(eq(orderLineItems.orderId, orphan.orderId));
      expect(await open(orphan.payCode)).toEqual({ kind: "unavailable" });

      const inactive = await pendingOrder("pay-inactive");
      const [line] = await handle.db.select().from(orderLineItems).where(eq(orderLineItems.orderId, inactive.orderId));
      await handle.db.update(products).set({ active: false }).where(eq(products.id, line.productId!));
      try {
        expect(await open(inactive.payCode)).toEqual({ kind: "unavailable" });
      } finally {
        await handle.db.update(products).set({ active: true }).where(eq(products.id, line.productId!));
      }

      const short = await pendingOrder("pay-short-stock");
      const [shortLine] = await handle.db.select().from(orderLineItems).where(eq(orderLineItems.orderId, short.orderId));
      const [variant] = await handle.db.select().from(productVariants).where(eq(productVariants.id, shortLine.variantId!));
      const [product] = await handle.db.select().from(products).where(eq(products.id, shortLine.productId!));
      if (!product.madeToOrder) {
        await handle.db.update(productVariants).set({ stock: 0 }).where(eq(productVariants.id, variant.id));
        try {
          expect(await open(short.payCode)).toEqual({ kind: "unavailable" });
        } finally {
          await handle.db.update(productVariants).set({ stock: variant.stock }).where(eq(productVariants.id, variant.id));
        }
      }
    });

    it("reports a paid previous session as confirming instead of opening a second one", async () => {
      const order = await pendingOrder("pay-confirming");
      const gateway = new FakeStripe();
      expect((await open(order.payCode, gateway)).kind).toBe("redirect");
      gateway.complete(gateway.created[0].id);
      expect(await open(order.payCode, gateway)).toEqual({ kind: "confirming" });
      expect(gateway.created).toHaveLength(1);
    });

    it("refuses when the seller serves no countries", async () => {
      const order = await pendingOrder("pay-no-countries");
      const [merchant] = await handle.db.select().from(merchants).where(eq(merchants.id, merchantId));
      await handle.db.update(merchants).set({ countriesServed: [] }).where(eq(merchants.id, merchantId));
      const gateway = new FakeStripe();
      try {
        expect(await open(order.payCode, gateway)).toEqual({ kind: "unavailable" });
      } finally {
        await handle.db.update(merchants).set({ countriesServed: merchant.countriesServed }).where(eq(merchants.id, merchantId));
      }
      expect(gateway.created).toHaveLength(0);
    });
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
