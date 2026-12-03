import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/lib/db/client";
import { merchants, salesPolicies } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";
import { MAX_DISCOUNT_BPS, type SalesPolicyRules } from "./engine";

export class RulesError extends Error {
  constructor(
    public readonly code: "validation" | "not_found",
    public readonly issues: string[],
  ) {
    super(issues.join("; "));
    this.name = "RulesError";
  }
}

/** PRD section 6 defaults; also the column defaults of `sales_policies`. */
export const DEFAULT_SALES_POLICY = {
  maxAutoDiscountBps: 500,
  maxApprovalDiscountBps: 3000,
  minBulkQty: 10,
  customOrdersNeedApproval: true,
  specialPriceNeedsApproval: true,
  repeatBuyerDraftOnly: true,
  quoteValidityDays: 7,
  transitDays: 7,
} as const;

const discount = (label: string) =>
  z
    .number()
    .int()
    .min(0, `${label}: a discount cannot be negative`)
    .max(MAX_DISCOUNT_BPS, `${label}: at most 90%`);

export const salesPolicyInputSchema = z
  .object({
    maxAutoDiscountBps: discount("Automatic discount limit"),
    maxApprovalDiscountBps: discount("Approval discount limit"),
    minBulkQty: z.number().int().min(2, "Bulk quantity: at least 2 pieces").max(10_000, "Bulk quantity: at most 10,000 pieces"),
    customOrdersNeedApproval: z.boolean(),
    specialPriceNeedsApproval: z.boolean(),
    repeatBuyerDraftOnly: z.boolean(),
    quoteValidityDays: z.number().int().min(1, "Quote validity: 1 to 90 days").max(90, "Quote validity: 1 to 90 days"),
    transitDays: z.number().int().min(0, "Transit time: 0 to 60 days").max(60, "Transit time: 0 to 60 days"),
    countriesServed: z
      .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Countries served: use two-letter country codes such as US or GB"))
      .min(1, "Countries served: add at least one country")
      .max(250)
      .transform((list) => [...new Set(list)]),
  })
  .refine((p) => p.maxAutoDiscountBps <= p.maxApprovalDiscountBps, {
    path: ["maxApprovalDiscountBps"],
    message: "The approval limit must be at least the automatic limit",
  });

export type SalesPolicyInput = z.input<typeof salesPolicyInputSchema>;

export interface MerchantRules extends SalesPolicyRules {
  quoteValidityDays: number;
  countriesServed: string[];
}

/** The merchant's sales rules with the countries it serves. Creates the default policy if missing. */
export async function getSalesPolicy(db: Executor, merchantId: string): Promise<MerchantRules> {
  await db.insert(salesPolicies).values({ merchantId }).onConflictDoNothing();
  const [row] = await db
    .select({ policy: salesPolicies, currency: merchants.baseCurrency, countriesServed: merchants.countriesServed })
    .from(salesPolicies)
    .innerJoin(merchants, eq(merchants.id, salesPolicies.merchantId))
    .where(eq(salesPolicies.merchantId, merchantId));
  if (!row) throw new RulesError("not_found", ["Merchant not found"]);
  const { policy } = row;
  return {
    currency: row.currency,
    maxAutoDiscountBps: policy.maxAutoDiscountBps,
    maxApprovalDiscountBps: policy.maxApprovalDiscountBps,
    minBulkQty: policy.minBulkQty,
    customOrdersNeedApproval: policy.customOrdersNeedApproval,
    specialPriceNeedsApproval: policy.specialPriceNeedsApproval,
    repeatBuyerDraftOnly: policy.repeatBuyerDraftOnly,
    quoteValidityDays: policy.quoteValidityDays,
    transitDays: policy.transitDays,
    countriesServed: row.countriesServed,
  };
}

export async function saveSalesPolicy(db: Db, merchantId: string, input: SalesPolicyInput): Promise<MerchantRules> {
  const parsed = salesPolicyInputSchema.safeParse(input);
  if (!parsed.success) throw new RulesError("validation", parsed.error.issues.map((i) => i.message));
  const { countriesServed, ...policy } = parsed.data;
  await db.transaction(async (tx) => {
    const updated = await tx.update(merchants).set({ countriesServed, updatedAt: new Date() }).where(eq(merchants.id, merchantId)).returning({ id: merchants.id });
    if (updated.length === 0) throw new RulesError("not_found", ["Merchant not found"]);
    await tx
      .insert(salesPolicies)
      .values({ merchantId, ...policy })
      .onConflictDoUpdate({ target: salesPolicies.merchantId, set: { ...policy, updatedAt: new Date() } });
  });
  return getSalesPolicy(db, merchantId);
}
