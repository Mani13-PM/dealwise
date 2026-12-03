import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { merchants, salesPolicies } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { DEFAULT_SALES_POLICY, getSalesPolicy, RulesError, saveSalesPolicy, type SalesPolicyInput } from "./index";

let handle: DbHandle;
let merchantId: string;
let otherMerchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  const [other] = await handle.db.insert(merchants).values({ slug: "other-shop", name: "Other Shop", country: "US", contactEmail: "hi@other.example", countriesServed: ["US"] }).returning();
  otherMerchantId = other.id;
});
afterAll(async () => handle.close());

const valid = (): SalesPolicyInput => ({
  maxAutoDiscountBps: 500,
  maxApprovalDiscountBps: 3000,
  minBulkQty: 10,
  customOrdersNeedApproval: true,
  specialPriceNeedsApproval: true,
  repeatBuyerDraftOnly: true,
  quoteValidityDays: 7,
  transitDays: 7,
  countriesServed: ["US", "GB"],
});

describe("DW-05 sales policy per merchant", () => {
  it("seeds the PRD defaults for the demo shop", async () => {
    expect(await getSalesPolicy(handle.db, merchantId)).toMatchObject({ ...DEFAULT_SALES_POLICY, currency: "USD" });
    expect(DEFAULT_SALES_POLICY).toMatchObject({ maxAutoDiscountBps: 500, minBulkQty: 10, customOrdersNeedApproval: true, specialPriceNeedsApproval: true, repeatBuyerDraftOnly: true });
  });

  it("includes the countries the shop serves", async () => {
    expect((await getSalesPolicy(handle.db, merchantId)).countriesServed).toEqual(expect.arrayContaining(["US", "GB", "CA"]));
  });

  it("creates the default policy for a merchant that has none", async () => {
    expect(await handle.db.select().from(salesPolicies).where(eq(salesPolicies.merchantId, otherMerchantId))).toHaveLength(0);
    expect(await getSalesPolicy(handle.db, otherMerchantId)).toMatchObject({ maxAutoDiscountBps: 500, countriesServed: ["US"] });
  });

  it("saves a merchant's changes without touching another merchant", async () => {
    await saveSalesPolicy(handle.db, otherMerchantId, { ...valid(), maxAutoDiscountBps: 300, minBulkQty: 20, countriesServed: ["us", "ca", "us"] });
    expect(await getSalesPolicy(handle.db, otherMerchantId)).toMatchObject({ maxAutoDiscountBps: 300, minBulkQty: 20, countriesServed: ["US", "CA"] });
    expect(await getSalesPolicy(handle.db, merchantId)).toMatchObject({ maxAutoDiscountBps: 500, minBulkQty: 10 });
  });

  it("keeps the seller's settings when the demo is seeded again", async () => {
    await saveSalesPolicy(handle.db, merchantId, { ...valid(), transitDays: 9, countriesServed: ["US", "GB", "IN"] });
    await seedDemo(handle.db);
    expect(await getSalesPolicy(handle.db, merchantId)).toMatchObject({ transitDays: 9, countriesServed: ["US", "GB", "IN"] });
  });
});

describe("DW-05 settings validation", () => {
  const rejects = async (input: Partial<SalesPolicyInput>, message: RegExp) => {
    const error = await saveSalesPolicy(handle.db, merchantId, { ...valid(), ...input }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RulesError);
    expect((error as RulesError).issues.join(" ")).toMatch(message);
  };

  it("needs the approval limit to be at least the automatic limit", () => rejects({ maxAutoDiscountBps: 1000, maxApprovalDiscountBps: 500 }, /approval limit/i));
  it("caps discounts at 90%", () => rejects({ maxApprovalDiscountBps: 9500 }, /90%/));
  it("rejects negative discounts", () => rejects({ maxAutoDiscountBps: -1 }, /discount/i));
  it("needs a bulk quantity of at least 2", () => rejects({ minBulkQty: 1 }, /bulk/i));
  it("keeps quote validity between 1 and 90 days", () => rejects({ quoteValidityDays: 0 }, /quote/i));
  it("keeps transit time between 0 and 60 days", () => rejects({ transitDays: 61 }, /transit/i));
  it("needs at least one valid country code", async () => {
    await rejects({ countriesServed: [] }, /country/i);
    await rejects({ countriesServed: ["USA"] }, /country/i);
  });

  it("is also enforced by the database", async () => {
    await expect(handle.db.update(salesPolicies).set({ maxAutoDiscountBps: 4000, maxApprovalDiscountBps: 3000 }).where(eq(salesPolicies.merchantId, merchantId))).rejects.toThrow();
  });
});
