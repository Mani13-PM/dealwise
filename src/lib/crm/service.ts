import { and, asc, desc, eq, inArray, max, sql, sum, count } from "drizzle-orm";
import { z } from "zod";
import { customers, merchants, orderLineItems, orders, type CustomerPreferences } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";
import { normaliseEmail, normalisePhone } from "./identity";

/**
 * CRM-lite. Customers are matched only on a verified identity: a storefront
 * sign-in or the WhatsApp sender number. Nothing a buyer types in chat links
 * them to a customer record, so chat cannot be used to read someone else's history.
 */

export type Customer = typeof customers.$inferSelect;
export type CustomerType = Customer["type"];

export class CrmError extends Error {
  constructor(
    public readonly code: "validation" | "not_found",
    public readonly issues: string[],
  ) {
    super(issues.join("; "));
    this.name = "CrmError";
  }
}

export interface CustomerOrderSummary {
  id: string;
  number: string | null;
  status: string;
  total: number;
  currency: string;
  placedAt: Date;
  lines: { sku: string; name: string; size: string; colour: string; quantity: number }[];
}

export interface CustomerContext {
  customer: Customer;
  /** Paid and awaiting-payment orders, newest first. */
  orders: CustomerOrderSummary[];
  paidOrderCount: number;
  /** Sum of paid orders in `currency` (the merchant's base currency), minor units. */
  lifetimeValue: number;
  currency: string;
}

export async function findCustomerByVerifiedIdentity(db: Executor, merchantId: string, identity: { email?: string; phone?: string }): Promise<Customer | null> {
  const email = identity.email ? normaliseEmail(identity.email) : null;
  if (email) {
    const [row] = await db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.email, email)));
    if (row) return row;
  }
  const phone = identity.phone ? normalisePhone(identity.phone) : null;
  if (phone) {
    const [row] = await db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.phone, phone)));
    if (row) return row;
  }
  return null;
}

/** The customer for a verified WhatsApp number, created on first contact. Safe when two messages arrive at once. */
export async function upsertCustomerByPhone(db: Executor, merchantId: string, phone: string, name = ""): Promise<Customer> {
  const e164 = normalisePhone(phone);
  if (!e164) throw new CrmError("validation", ["phone: not a valid international number"]);
  const [created] = await db.insert(customers).values({ merchantId, phone: e164, name }).onConflictDoNothing().returning();
  if (created) return created;
  const existing = await findCustomerByVerifiedIdentity(db, merchantId, { phone: e164 });
  if (!existing) throw new CrmError("not_found", ["customer disappeared while being created"]);
  return existing;
}

export async function getCustomer(db: Executor, merchantId: string, customerId: string): Promise<Customer | null> {
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return null;
  const [row] = await db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.id, customerId)));
  return row ?? null;
}

async function baseCurrency(db: Executor, merchantId: string): Promise<string> {
  const [row] = await db.select({ currency: merchants.baseCurrency }).from(merchants).where(eq(merchants.id, merchantId));
  return row?.currency ?? "USD";
}

export async function getCustomerContext(db: Executor, merchantId: string, customerId: string): Promise<CustomerContext | null> {
  const customer = await getCustomer(db, merchantId, customerId);
  if (!customer) return null;
  const currency = await baseCurrency(db, merchantId);
  const orderRows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.merchantId, merchantId), eq(orders.customerId, customerId), inArray(orders.status, ["paid", "pending_payment"])))
    .orderBy(desc(sql`coalesce(${orders.paidAt}, ${orders.createdAt})`));
  const lines = orderRows.length
    ? await db.select().from(orderLineItems).where(inArray(orderLineItems.orderId, orderRows.map((o) => o.id))).orderBy(asc(orderLineItems.position))
    : [];
  const paid = orderRows.filter((o) => o.status === "paid");
  return {
    customer,
    orders: orderRows.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      total: o.total,
      currency: o.currency,
      placedAt: o.paidAt ?? o.createdAt,
      lines: lines
        .filter((l) => l.orderId === o.id)
        .map((l) => ({ sku: l.sku, name: l.name, size: l.size, colour: l.colour, quantity: l.quantity })),
    })),
    paidOrderCount: paid.length,
    lifetimeValue: paid.filter((o) => o.currency === currency).reduce((s, o) => s + o.total, 0),
    currency,
  };
}

export interface CustomerListItem extends Customer {
  paidOrders: number;
  lifetimeValue: number;
  lastOrderAt: Date | null;
}

export async function listCustomers(db: Executor, merchantId: string): Promise<CustomerListItem[]> {
  const currency = await baseCurrency(db, merchantId);
  const [rows, stats] = await Promise.all([
    db.select().from(customers).where(eq(customers.merchantId, merchantId)).orderBy(asc(customers.name), asc(customers.createdAt)),
    db
      .select({ customerId: orders.customerId, paid: count(), value: sum(orders.total).mapWith(Number), last: max(orders.paidAt) })
      .from(orders)
      .where(and(eq(orders.merchantId, merchantId), eq(orders.status, "paid"), eq(orders.currency, currency)))
      .groupBy(orders.customerId),
  ]);
  const byCustomer = new Map(stats.map((s) => [s.customerId, s]));
  return rows.map((c) => {
    const s = byCustomer.get(c.id);
    return { ...c, paidOrders: s?.paid ?? 0, lifetimeValue: s?.value ?? 0, lastOrderAt: s?.last ?? null };
  });
}

const tags = (max: number, each: number) =>
  z
    .array(z.string().trim().min(1).max(each))
    .max(max)
    .transform((list) => [...new Set(list)]);

export const customerUpdateSchema = z.object({
  type: z.enum(["new", "repeat", "wholesale"]),
  notes: z.string().trim().max(2000, "notes: at most 2,000 characters"),
  preferences: z.object({
    sizes: tags(10, 20).optional(),
    colours: tags(20, 40).optional(),
    styles: tags(10, 40).optional(),
    occasions: tags(10, 40).optional(),
  }),
});

export type CustomerUpdate = z.input<typeof customerUpdateSchema>;

export async function updateCustomer(db: Executor, merchantId: string, customerId: string, input: CustomerUpdate): Promise<Customer> {
  const parsed = customerUpdateSchema.safeParse(input);
  if (!parsed.success) throw new CrmError("validation", parsed.error.issues.map((i) => i.message));
  const value = parsed.data;
  const [row] = await db
    .update(customers)
    .set({ type: value.type, notes: value.notes, preferences: value.preferences as CustomerPreferences, updatedAt: new Date() })
    .where(and(eq(customers.merchantId, merchantId), eq(customers.id, customerId)))
    .returning();
  if (!row) throw new CrmError("not_found", ["Customer not found"]);
  return row;
}

/** After a paid order, a new customer becomes a repeat customer (wholesale stays wholesale). */
export async function promoteAfterPurchase(db: Executor, merchantId: string, customerId: string): Promise<void> {
  await db
    .update(customers)
    .set({ type: "repeat", updatedAt: new Date() })
    .where(and(eq(customers.merchantId, merchantId), eq(customers.id, customerId), eq(customers.type, "new")));
}
