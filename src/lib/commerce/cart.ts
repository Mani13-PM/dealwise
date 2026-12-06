import { and, asc, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db } from "@/lib/db/client";
import { buyerAccounts, conversations, customers, leads, orderLineItems, orders } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";
import { getSalesPolicy } from "@/lib/rules/policy";
import { evaluateDeal, type DealLineInput, type DealProduct, type DealVariant, type DealDecision, type PricedLine } from "@/lib/rules/engine";
import { listProducts, type ProductSummary } from "@/lib/pim/service";
import { nextNumber } from "./numbers";

const MAX_QUANTITY = 50;
const PAY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export class CartError extends Error {
  constructor(public readonly code: "empty" | "not_found" | "unavailable" | "needs_approval" | "refused" | "discount_already_used", message: string) {
    super(message);
    this.name = "CartError";
  }
}

export interface CartLine {
  id: string;
  /** Product SKU, used to safely re-price the line from the current catalogue. */
  sku: string;
  /** Variant SKU stored on the immutable order line. */
  variantSku: string;
  name: string;
  size: string;
  colour: string;
  quantity: number;
  unitPrice: number;
  discountBps: number;
  lineTotal: number;
}

export interface Cart {
  id: string;
  currency: string;
  subtotal: number;
  discountTotal: number;
  total: number;
  lines: CartLine[];
}

interface CartContext {
  conversationId: string;
  conversation: typeof conversations.$inferSelect;
  order: typeof orders.$inferSelect;
  lines: CartLine[];
  discountBps: number;
}

const utcDate = (date: Date) => date.toISOString().slice(0, 10);

export function randomPayCode(): string {
  const bytes = randomBytes(8);
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && result.length < 12) {
      bits -= 5;
      result += PAY_ALPHABET[(value >>> bits) & 31];
    }
  }
  return result;
}

async function getCartContext(db: Executor, merchantId: string, conversationId: string, create: boolean): Promise<CartContext> {
  const [conversation] = await db.select().from(conversations).where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, conversationId)));
  if (!conversation) throw new CartError("not_found", "Conversation not found.");
  const policy = await getSalesPolicy(db, merchantId);
  if (create) {
    await db.insert(orders).values({ merchantId, conversationId, currency: policy.currency }).onConflictDoNothing({
      target: orders.conversationId,
      where: sql`${orders.status} = 'cart'`,
    });
  }
  const [order] = await db.select().from(orders).where(and(eq(orders.merchantId, merchantId), eq(orders.conversationId, conversationId), eq(orders.status, "cart"))).for("update");
  if (!order) throw new CartError("empty", "Your bag is empty.");
  const rows = await db.select().from(orderLineItems).where(eq(orderLineItems.orderId, order.id)).orderBy(asc(orderLineItems.position));
  const productById = new Map((await listProducts(db, merchantId, { includeInactive: true })).map((product) => [product.id, product.sku]));
  const lines = rows.map((line) => ({
    id: line.id,
    sku: (line.productId && productById.get(line.productId)) || line.sku,
    variantSku: line.sku,
    name: line.name,
    size: line.size,
    colour: line.colour,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountBps: line.discountBps,
    lineTotal: line.lineTotal,
  }));
  return { conversationId, conversation, order, lines, discountBps: lines[0]?.discountBps ?? 0 };
}

function cartFrom(context: CartContext): Cart {
  return {
    id: context.order.id,
    currency: context.order.currency,
    subtotal: context.order.subtotal,
    discountTotal: context.order.discountTotal,
    total: context.order.total,
    lines: context.lines,
  };
}

async function catalogueFor(db: Executor, merchantId: string): Promise<Map<string, ProductSummary>> {
  return new Map((await listProducts(db, merchantId, { includeInactive: true })).map((product) => [product.sku, product]));
}

/** A line to price: the product SKU, the exact variant, the quantity and the discount asked for. */
export interface RequestedLine {
  sku: string;
  size: string;
  colour: string;
  quantity: number;
  discountBps: number;
}

/** What else the buyer asked for, passed to the rules engine as-is. */
export interface DealFlags {
  now?: Date;
  bulkRequest?: boolean;
  specialPrice?: boolean;
  custom?: boolean;
  sellerApproved?: boolean;
  /** Warn when delivery would be later than the lead's needed-by date (quotes). */
  checkNeededBy?: boolean;
}

/**
 * Prices lines from the current catalogue and checks them against the shop's
 * rules for this conversation's buyer (customer type, destination). Unknown
 * products or variants are a CartError. Shared by the cart and quotes (DW-10).
 */
export async function evaluateRequest(db: Executor, merchantId: string, conversation: { id: string; customerId: string | null }, requested: RequestedLine[], opts: DealFlags = {}): Promise<DealDecision> {
  return evaluateLines(db, merchantId, { conversationId: conversation.id, conversation: { customerId: conversation.customerId } }, requested, opts);
}

async function evaluateLines(
  db: Executor,
  merchantId: string,
  context: { conversationId: string; conversation: { customerId: string | null } },
  requested: RequestedLine[],
  opts: DealFlags = {},
): Promise<DealDecision> {
  const policy = await getSalesPolicy(db, merchantId);
  const catalogue = await catalogueFor(db, merchantId);
  const lines: DealLineInput[] = [];
  for (const item of requested) {
    const product = catalogue.get(item.sku.toUpperCase());
    if (!product || !product.active) throw new CartError("not_found", `We couldn't find ${item.sku} in the current catalogue.`);
    const stock = product.stock.find((variant) => variant.size.toLowerCase() === item.size.toLowerCase() && variant.colour.toLowerCase() === item.colour.toLowerCase());
    if (!stock) throw new CartError("not_found", `That size and colour of ${product.name} aren't available.`);
    const dealProduct: DealProduct = {
      productId: product.id,
      version: product.version,
      sku: product.sku,
      name: product.name,
      currency: product.currency,
      price: product.price,
      minPrice: product.minPrice,
      madeToOrder: product.madeToOrder,
      leadTimeDays: product.leadTimeDays,
      active: product.active,
    };
    const variant: DealVariant = { id: stock.id, sku: stock.sku, size: stock.size, colour: stock.colour, stock: stock.stock };
    lines.push({ product: dealProduct, variant, quantity: item.quantity, discountBps: item.discountBps });
  }
  const [lead] = await db.select().from(leads).where(and(eq(leads.merchantId, merchantId), eq(leads.conversationId, context.conversationId)));
  const [customer] = context.conversation.customerId
    ? await db.select({ type: customers.type }).from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.id, context.conversation.customerId)))
    : [];
  return evaluateDeal(policy, {
    lines,
    customerType: customer?.type ?? null,
    destinationCountry: lead?.details.destinationCountry,
    countriesServed: policy.countriesServed,
    today: utcDate(opts.now ?? new Date()),
    bulkRequest: opts.bulkRequest,
    specialPrice: opts.specialPrice,
    custom: opts.custom,
    sellerApproved: opts.sellerApproved,
    neededBy: opts.checkNeededBy ? lead?.details.neededBy : undefined,
  });
}

async function writeDecision(db: Executor, merchantId: string, orderId: string, decision: DealDecision): Promise<CartLine[]> {
  await db.delete(orderLineItems).where(eq(orderLineItems.orderId, orderId));
  const inserted = decision.lines.length
    ? await db.insert(orderLineItems).values(decision.lines.map((line: PricedLine, position) => ({
        orderId,
        productId: line.productId,
        productVersion: line.productVersion,
        variantId: line.variantId,
        sku: line.sku,
        name: line.name,
        size: line.size,
        colour: line.colour,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountBps: line.discountBps,
        lineTotal: line.lineTotal,
        position,
      }))).returning()
    : [];
  await db.update(orders).set({ subtotal: decision.subtotal, discountTotal: decision.discountTotal, total: decision.total, updatedAt: new Date() }).where(eq(orders.id, orderId));
  const productById = new Map((await listProducts(db, merchantId, { includeInactive: true })).map((product) => [product.id, product.sku]));
  return inserted.map((line) => ({ id: line.id, sku: (line.productId && productById.get(line.productId)) || line.sku, variantSku: line.sku, name: line.name, size: line.size, colour: line.colour, quantity: line.quantity, unitPrice: line.unitPrice, discountBps: line.discountBps, lineTotal: line.lineTotal }));
}

function requireAllowed(decision: DealDecision): void {
  if (decision.outcome === "needs_approval") throw new CartError("needs_approval", decision.primaryReason?.message ?? "The shop owner needs to approve this request.");
  if (decision.outcome === "refused") throw new CartError("refused", decision.primaryReason?.message ?? "This change isn't allowed by the shop's rules.");
}

export async function getCart(db: Db, merchantId: string, conversationId: string): Promise<Cart | null> {
  try {
    return cartFrom(await getCartContext(db, merchantId, conversationId, false));
  } catch (error) {
    if (error instanceof CartError && error.code === "empty") return null;
    throw error;
  }
}

export async function addToCart(
  db: Db,
  merchantId: string,
  conversationId: string,
  input: { sku: string; size: string; colour: string; quantity: number },
  opts: { now?: Date } = {},
): Promise<Cart> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_QUANTITY) throw new CartError("refused", `Quantity must be from 1 to ${MAX_QUANTITY}.`);
  return db.transaction(async (tx) => {
    const context = await getCartContext(tx, merchantId, conversationId, true);
    const combined = [...context.lines];
    const existing = combined.find((line) => line.sku.toLowerCase() === input.sku.toLowerCase() && line.size.toLowerCase() === input.size.toLowerCase() && line.colour.toLowerCase() === input.colour.toLowerCase());
    if (existing) existing.quantity += input.quantity;
    else combined.push({ id: "", sku: input.sku, variantSku: "", name: "", size: input.size, colour: input.colour, quantity: input.quantity, unitPrice: 0, discountBps: context.discountBps, lineTotal: 0 });
    const decision = await evaluateLines(tx, merchantId, context, combined.map(({ sku, size, colour, quantity }) => ({ sku, size, colour, quantity, discountBps: context.discountBps })), { ...opts, bulkRequest: combined.some((line) => line.quantity >= 10) });
    await requireAllowed(decision);
    const lines = await writeDecision(tx, merchantId, context.order.id, decision);
    const [order] = await tx.select().from(orders).where(eq(orders.id, context.order.id));
    return cartFrom({ ...context, order, lines });
  });
}

export async function setCartQuantity(db: Db, merchantId: string, conversationId: string, lineId: string, quantity: number, opts: { now?: Date } = {}): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) throw new CartError("refused", `Quantity must be from 0 to ${MAX_QUANTITY}.`);
  return db.transaction(async (tx) => {
    const context = await getCartContext(tx, merchantId, conversationId, false);
    const selected = context.lines.find((line) => line.id === lineId);
    if (!selected) throw new CartError("not_found", "That item isn't in your bag.");
    const requested = context.lines.filter((line) => line.id !== lineId || quantity > 0).map((line) => ({
      sku: line.sku,
      size: line.size,
      colour: line.colour,
      quantity: line.id === lineId ? quantity : line.quantity,
      discountBps: line.discountBps,
    }));
    if (requested.length) {
      const decision = await evaluateLines(tx, merchantId, context, requested, { ...opts, bulkRequest: requested.some((line) => line.quantity >= 10) });
      await requireAllowed(decision);
      const lines = await writeDecision(tx, merchantId, context.order.id, decision);
      const [order] = await tx.select().from(orders).where(eq(orders.id, context.order.id));
      return cartFrom({ ...context, order, lines });
    }
    await tx.delete(orderLineItems).where(eq(orderLineItems.orderId, context.order.id));
    await tx.update(orders).set({ subtotal: 0, discountTotal: 0, total: 0, updatedAt: new Date() }).where(eq(orders.id, context.order.id));
    const [order] = await tx.select().from(orders).where(eq(orders.id, context.order.id));
    return cartFrom({ ...context, order, lines: [] });
  });
}

export async function setCartDiscount(db: Db, merchantId: string, conversationId: string, percent: number, opts: { now?: Date } = {}): Promise<Cart> {
  if (!Number.isFinite(percent) || percent < 0 || percent > 90) throw new CartError("refused", "Discount must be between 0% and 90%.");
  return db.transaction(async (tx) => {
    const context = await getCartContext(tx, merchantId, conversationId, false);
    if (context.discountBps > 0) throw new CartError("discount_already_used", "A discount has already been applied to this bag.");
    if (!context.lines.length) throw new CartError("empty", "Your bag is empty.");
    const decision = await evaluateLines(tx, merchantId, context, context.lines.map((line) => ({ ...line, discountBps: Math.round(percent * 100) })), { ...opts, bulkRequest: context.lines.some((line) => line.quantity >= 10) });
    await requireAllowed(decision);
    const lines = await writeDecision(tx, merchantId, context.order.id, decision);
    const [order] = await tx.select().from(orders).where(eq(orders.id, context.order.id));
    return cartFrom({ ...context, order, lines });
  });
}

export async function startCheckout(db: Db, merchantId: string, conversationId: string, opts: { now?: Date } = {}): Promise<{ payCode: string; orderId: string; cart: Cart }> {
  return db.transaction(async (tx) => {
    const context = await getCartContext(tx, merchantId, conversationId, false);
    if (!context.lines.length) throw new CartError("empty", "Your bag is empty.");
    const requested = context.lines.map((line) => ({ sku: line.sku, size: line.size, colour: line.colour, quantity: line.quantity, discountBps: line.discountBps }));
    const decision = await evaluateLines(tx, merchantId, context, requested, { ...opts, bulkRequest: context.lines.some((line) => line.quantity >= 10) });
    await requireAllowed(decision);
    const lines = await writeDecision(tx, merchantId, context.order.id, decision);
    const policy = await getSalesPolicy(tx, merchantId);
    const [row] = await tx.select().from(orders).where(eq(orders.id, context.order.id));
    const [buyerAccount] = context.conversation.customerId
      ? await tx.select({ id: buyerAccounts.id }).from(buyerAccounts).where(and(eq(buyerAccounts.merchantId, merchantId), eq(buyerAccounts.customerId, context.conversation.customerId)))
      : [];
    const payCode = randomPayCode();
    const now = opts.now ?? new Date();
    const [order] = await tx.update(orders).set({
      status: "pending_payment",
      number: await nextNumber(tx, merchantId, "order"),
      payCode,
      payExpiresAt: new Date(now.getTime() + policy.quoteValidityDays * 24 * 60 * 60 * 1000),
      customerId: context.conversation.customerId,
      buyerAccountId: buyerAccount?.id ?? null,
      updatedAt: now,
    }).where(and(eq(orders.merchantId, merchantId), eq(orders.id, row.id), eq(orders.status, "cart"))).returning();
    if (!order) throw new CartError("unavailable", "Checkout has already started. Refresh your bag.");
    return { payCode, orderId: order.id, cart: cartFrom({ ...context, order, lines }) };
  });
}

