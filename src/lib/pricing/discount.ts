import { applyBasisPointsHalfUp, assertMinor, mulMinor } from "@/lib/money";
import type { BulkQuote } from "./engine";
import type { DiscountPolicy, PricingProduct, QuoteLine, Result } from "./types";

/**
 * Discount decisions. The AI may only propose a whole number of basis points
 * and a reason; this module decides the band and computes the amount.
 */

export type DiscountBand = "none" | "auto" | "needs_approval" | "refused";

export interface DiscountDecision {
  band: DiscountBand;
  basisPoints: number;
  /** Positive minor-unit amount taken off the bulk total (0 unless auto or needs_approval). */
  amount: number;
  /** Code-generated explanation shown to the exporter. */
  explanation: string;
  /** Present when the discount is applicable (auto or needs_approval). */
  line?: QuoteLine;
}

export function validatePolicy(policy: DiscountPolicy): string | null {
  const { autoMaxBps, approvalMaxBps } = policy;
  if (!Number.isSafeInteger(autoMaxBps) || !Number.isSafeInteger(approvalMaxBps)) return "Discount limits must be whole basis points";
  if (autoMaxBps < 0 || approvalMaxBps < autoMaxBps || approvalMaxBps > 5000) {
    return "Discount limits must satisfy 0 ≤ auto ≤ approval ≤ 50%";
  }
  return null;
}

export function evaluateBulkDiscount(
  product: PricingProduct,
  bulk: BulkQuote,
  quantity: number,
  proposedBps: number,
  policy: DiscountPolicy,
): Result<DiscountDecision> {
  const policyError = validatePolicy(policy);
  if (policyError) return { ok: false, error: { code: "invalid_discount", message: policyError } };
  if (!Number.isSafeInteger(proposedBps) || proposedBps < 0 || proposedBps > 10_000) {
    return { ok: false, error: { code: "invalid_discount", message: "A discount must be a whole number of basis points from 0 to 10,000" } };
  }
  if (proposedBps === 0) {
    return { ok: true, value: { band: "none", basisPoints: 0, amount: 0, explanation: "No discount proposed." } };
  }

  const pct = formatBps(proposedBps);
  if (proposedBps > policy.approvalMaxBps) {
    return {
      ok: true,
      value: {
        band: "refused",
        basisPoints: proposedBps,
        amount: 0,
        explanation: `${pct} is above the ${formatBps(policy.approvalMaxBps)} limit, so it was not applied.`,
      },
    };
  }

  const amount = applyBasisPointsHalfUp(bulk.total, proposedBps);
  if (product.floorUnitPrice !== null) {
    const floorGoods = mulMinor(product.floorUnitPrice, quantity);
    if (assertMinor(bulk.goodsAmount - amount) < floorGoods) {
      return {
        ok: true,
        value: {
          band: "refused",
          basisPoints: proposedBps,
          amount: 0,
          explanation: `${pct} would take ${product.sku} below its floor price, so it was not applied.`,
        },
      };
    }
  }

  const band: DiscountBand = proposedBps <= policy.autoMaxBps ? "auto" : "needs_approval";
  return {
    ok: true,
    value: {
      band,
      basisPoints: proposedBps,
      amount,
      explanation:
        band === "auto"
          ? `${pct} is within the ${formatBps(policy.autoMaxBps)} automatic limit.`
          : `${pct} is above the ${formatBps(policy.autoMaxBps)} automatic limit and needs approval.`,
      line: {
        section: "bulk",
        kind: "discount",
        description: `Discount ${pct}`,
        qty: 1,
        unitAmount: -amount,
        amount: -amount,
      },
    },
  };
}

/** 300 -> "3%", 250 -> "2.5%", 1234 -> "12.34%". */
export function formatBps(bps: number): string {
  const whole = Math.floor(bps / 100);
  const fraction = (bps % 100).toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""}%`;
}
