import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoBuyers } from "@/lib/buyers";
import type { DbHandle } from "@/lib/db/client";
import { customers, merchants, products } from "@/lib/db/schema";
import { createTestDb } from "@/test/db";
import { brandIn, checkDemoData } from "./data-check";
import { seedDemo } from "./seed";

/**
 * DW-16 step 4 against PGlite: the full demo seed (50 products, customers,
 * buyer sign-ins) is fictional, and the check catches a non-reserved email or
 * phone, an unmarked merchant and a real brand, without printing values.
 */

let handle: DbHandle;
let merchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  await seedDemoBuyers(handle.db, merchantId, "data-check-buyer-password");
}, 120_000);
afterAll(async () => handle.close());

describe("DW-16 demo data check", () => {
  it("passes on the full demo seed", async () => {
    expect((await handle.db.select().from(products)).length).toBeGreaterThanOrEqual(50);
    expect(await checkDemoData(handle.db)).toEqual([]);
  });

  it("names the row and field of anything not fictional, never the value", async () => {
    // Not reserved, and not anyone's: .invalid is not an example domain; area code 000 doesn't exist.
    const email = "buyer@shop.invalid";
    const phone = "+10000000000";
    const [customer] = await handle.db.insert(customers).values({ merchantId, name: "Test Buyer", email, phone, country: "US" }).returning({ id: customers.id });
    const [product] = await handle.db.select().from(products).where(eq(products.merchantId, merchantId)).limit(1);
    await handle.db.update(products).set({ description: `${product.description} Inspired by Sabyasachi.` }).where(eq(products.id, product.id));
    await handle.db.update(merchants).set({ fictional: false }).where(eq(merchants.id, merchantId));

    const issues = await checkDemoData(handle.db);
    expect(issues).toEqual(
      expect.arrayContaining([
        { table: "merchants", id: merchantId, field: "fictional", problem: "not marked fictional" },
        { table: "customers", id: customer.id, field: "email", problem: "not a reserved example domain" },
        { table: "customers", id: customer.id, field: "phone", problem: "not in a reserved range" },
        { table: "products", id: product.sku, field: "description", problem: "names a real brand (Sabyasachi)" },
      ]),
    );
    expect(issues).toHaveLength(4);
    expect(JSON.stringify(issues)).not.toContain(email);
    expect(JSON.stringify(issues)).not.toContain(phone);
  });

  it("matches brands as whole words, in any case", () => {
    expect(brandIn("A lehenga in the style of manish malhotra")).toBe("manish malhotra");
    expect(brandIn("Sold on AMAZON too")).toBe("AMAZON");
    expect(brandIn("Amazonite beads on a mango-yellow kurta")).toBeNull();
    expect(brandIn("Looks like H&M")).toBe("H&M");
    expect(brandIn("A Zarathustra print")).toBeNull();
    expect(brandIn("Hand-block printed cotton from Jaipur")).toBeNull();
  });
});
