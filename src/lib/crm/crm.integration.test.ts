import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { customers, merchants, orders } from "@/lib/db/schema";
import { nextNumber } from "@/lib/commerce/numbers";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import {
  CrmError,
  findCustomerByVerifiedIdentity,
  getCustomerContext,
  isFictionalEmail,
  isFictionalPhone,
  listCustomers,
  promoteAfterPurchase,
  updateCustomer,
  upsertCustomerByPhone,
} from "./index";

let handle: DbHandle;
let merchantId: string;
let otherMerchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  const [other] = await handle.db.insert(merchants).values({ slug: "other-shop", name: "Other Shop", country: "US", contactEmail: "hi@other.example" }).returning();
  otherMerchantId = other.id;
});
afterAll(async () => handle.close());

const priya = async () => (await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "priya.shah@mail.example" }))!;

describe("DW-04 seed customers", () => {
  it("seeds 5 fictional customers with fictional contact details", async () => {
    const rows = await handle.db.select().from(customers).where(eq(customers.merchantId, merchantId));
    expect(rows).toHaveLength(5);
    expect(rows.map((c) => c.type).sort()).toEqual(["new", "repeat", "repeat", "repeat", "wholesale"]);
    for (const c of rows) {
      expect(c.fictional).toBe(true);
      expect(isFictionalEmail(c.email!)).toBe(true);
      expect(isFictionalPhone(c.phone!)).toBe(true);
    }
  });

  it("is idempotent: re-seeding adds no customers or orders", async () => {
    const before = await handle.db.select({ n: count() }).from(orders);
    await seedDemo(handle.db);
    expect(await handle.db.select({ n: count() }).from(orders)).toEqual(before);
    expect(await handle.db.select({ n: count() }).from(customers).where(eq(customers.merchantId, merchantId))).toEqual([{ n: 5 }]);
  });
});

describe("DW-04 verified identity matching", () => {
  it("matches a customer by email in any case", async () => {
    const customer = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "  Priya.Shah@MAIL.example " });
    expect(customer?.name).toBe("Priya Shah");
  });

  it("matches the same customer by phone in any format", async () => {
    const byPhone = await findCustomerByVerifiedIdentity(handle.db, merchantId, { phone: "+1 (201) 555-0143" });
    expect(byPhone?.id).toBe((await priya()).id);
  });

  it("returns nothing for an unknown or invalid identity", async () => {
    expect(await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "nobody@mail.example" })).toBeNull();
    expect(await findCustomerByVerifiedIdentity(handle.db, merchantId, { phone: "not a number" })).toBeNull();
    expect(await findCustomerByVerifiedIdentity(handle.db, merchantId, {})).toBeNull();
  });

  it("never matches another merchant's customer", async () => {
    expect(await findCustomerByVerifiedIdentity(handle.db, otherMerchantId, { email: "priya.shah@mail.example" })).toBeNull();
    expect(await findCustomerByVerifiedIdentity(handle.db, otherMerchantId, { phone: "+12015550143" })).toBeNull();
  });
});

describe("DW-04 new WhatsApp numbers", () => {
  it("creates one new customer per new number, however it is written", async () => {
    const a = await upsertCustomerByPhone(handle.db, merchantId, "whatsapp:+1 312 555 0199");
    const b = await upsertCustomerByPhone(handle.db, merchantId, "+13125550199");
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({ type: "new", phone: "+13125550199", fictional: false });
  });

  it("creates exactly one customer when two messages arrive at once", async () => {
    const [a, b] = await Promise.all([
      upsertCustomerByPhone(handle.db, merchantId, "+13125550198"),
      upsertCustomerByPhone(handle.db, merchantId, "+13125550198"),
    ]);
    expect(a.id).toBe(b.id);
    const rows = await handle.db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.phone, "+13125550198")));
    expect(rows).toHaveLength(1);
  });

  it("returns the existing customer for a known number", async () => {
    expect((await upsertCustomerByPhone(handle.db, merchantId, "+12015550143")).id).toBe((await priya()).id);
  });

  it("rejects an invalid number", async () => {
    await expect(upsertCustomerByPhone(handle.db, merchantId, "12")).rejects.toBeInstanceOf(CrmError);
  });
});

describe("DW-04 history and lifetime value", () => {
  it("returns past orders, newest first, with what was bought", async () => {
    const ctx = await getCustomerContext(handle.db, merchantId, (await priya()).id);
    expect(ctx?.orders.map((o) => o.lines[0].sku)).toEqual(["KS-410-M-WHITE", "AK-210-M-ROSEGOLD"]);
    expect(ctx?.orders[0]).toMatchObject({ status: "paid", total: 9500, currency: "USD" });
    expect(ctx?.orders[0].lines[0]).toMatchObject({ name: "Chikankari Kurta Set", size: "M", colour: "White", quantity: 1 });
  });

  it("counts only paid orders towards lifetime value", async () => {
    const customer = await priya();
    await handle.db.insert(orders).values({ merchantId, number: await nextNumber(handle.db, merchantId, "order"), customerId: customer.id, status: "pending_payment", currency: "USD", subtotal: 50000, total: 50000 });
    const ctx = await getCustomerContext(handle.db, merchantId, customer.id);
    expect(ctx).toMatchObject({ paidOrderCount: 2, lifetimeValue: 28000, currency: "USD" });
    expect(ctx?.orders.map((o) => o.status)).toContain("pending_payment");
  });

  it("applies the wholesale discount in the seeded history", async () => {
    const brooks = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "orders@brooksbridal.example" });
    const ctx = await getCustomerContext(handle.db, merchantId, brooks!.id);
    // 12 x $135.00 = $1,620.00, less 10% = $1,458.00
    expect(ctx).toMatchObject({ paidOrderCount: 1, lifetimeValue: 145800 });
    expect(ctx?.customer.type).toBe("wholesale");
  });

  it("returns nothing for another merchant's customer", async () => {
    expect(await getCustomerContext(handle.db, otherMerchantId, (await priya()).id)).toBeNull();
  });

  it("lists customers with paid orders, lifetime value and last order date", async () => {
    const list = await listCustomers(handle.db, merchantId);
    expect(list.find((c) => c.name === "Priya Shah")).toMatchObject({ paidOrders: 2, lifetimeValue: 28000, lastOrderAt: new Date("2026-03-02T18:05:00Z") });
    expect(list.find((c) => c.name === "Meera Iyer")).toMatchObject({ paidOrders: 0, lifetimeValue: 0, lastOrderAt: null });
  });
});

describe("DW-04 notes and preferences", () => {
  it("saves notes, preferences and type", async () => {
    const customer = await priya();
    await updateCustomer(handle.db, merchantId, customer.id, {
      type: "repeat",
      notes: "  Wants a lehenga for her sister's sangeet in March.  ",
      preferences: { sizes: ["M", "M", " L "], colours: ["Pink"], styles: [], occasions: ["Sangeet"] },
    });
    const saved = await priya();
    expect(saved.notes).toBe("Wants a lehenga for her sister's sangeet in March.");
    expect(saved.preferences).toEqual({ sizes: ["M", "L"], colours: ["Pink"], styles: [], occasions: ["Sangeet"] });
  });

  it("rejects notes over 2,000 characters", async () => {
    const customer = await priya();
    await expect(updateCustomer(handle.db, merchantId, customer.id, { type: "repeat", notes: "x".repeat(2001), preferences: {} })).rejects.toBeInstanceOf(CrmError);
  });

  it("will not update another merchant's customer", async () => {
    const customer = await priya();
    await expect(updateCustomer(handle.db, otherMerchantId, customer.id, { type: "new", notes: "hijack", preferences: {} })).rejects.toMatchObject({ code: "not_found" });
    expect((await priya()).notes).not.toBe("hijack");
  });

  it("promotes a new customer to repeat after a purchase, but leaves wholesale alone", async () => {
    const fresh = await upsertCustomerByPhone(handle.db, merchantId, "+13125550197");
    await promoteAfterPurchase(handle.db, merchantId, fresh.id);
    expect((await findCustomerByVerifiedIdentity(handle.db, merchantId, { phone: "+13125550197" }))?.type).toBe("repeat");
    const brooks = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "orders@brooksbridal.example" });
    await promoteAfterPurchase(handle.db, merchantId, brooks!.id);
    expect((await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "orders@brooksbridal.example" }))?.type).toBe("wholesale");
  });
});

describe("DW-04 order numbers", () => {
  it("issues unique, increasing numbers per merchant, even concurrently", async () => {
    const numbers = await Promise.all(Array.from({ length: 5 }, () => nextNumber(handle.db, otherMerchantId, "order")));
    expect(new Set(numbers).size).toBe(5);
    expect([...numbers].sort()).toEqual(["ORD-1001", "ORD-1002", "ORD-1003", "ORD-1004", "ORD-1005"]);
    expect(await nextNumber(handle.db, otherMerchantId, "quote")).toBe("Q-1001");
  });
});
