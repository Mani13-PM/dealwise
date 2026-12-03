import { describe, expect, it } from "vitest";
import { addDays, evaluateDeal, type DealInput, type DealLineInput, type SalesPolicyRules } from "./engine";

/** PRD section 6 defaults. */
const policy: SalesPolicyRules = {
  currency: "USD",
  maxAutoDiscountBps: 500,
  maxApprovalDiscountBps: 3000,
  minBulkQty: 10,
  customOrdersNeedApproval: true,
  specialPriceNeedsApproval: true,
  repeatBuyerDraftOnly: true,
  transitDays: 7,
};

const lehenga = { productId: "p1", version: 1, sku: "LG-102", name: "Pastel Embroidered Lehenga", currency: "USD", price: 22000, minPrice: 19500, madeToOrder: false, leadTimeDays: 4, active: true };
const bridesmaid = { productId: "p2", version: 1, sku: "AK-220", name: "Bridesmaid Anarkali, Dusty Pink", currency: "USD", price: 13500, minPrice: 11500, madeToOrder: false, leadTimeDays: 3, active: true };
const emerald = { productId: "p3", version: 2, sku: "LG-125", name: "Emerald Velvet Bridal Lehenga", currency: "USD", price: 42000, minPrice: 38000, madeToOrder: true, leadTimeDays: 21, active: true };

const line = (over: Partial<DealLineInput> = {}): DealLineInput => ({
  product: lehenga,
  variant: { id: "v1", sku: "LG-102-M-PINK", size: "M", colour: "Pink", stock: 4 },
  quantity: 1,
  ...over,
});
const bulkLine = (quantity: number, discountBps = 0): DealLineInput => ({
  product: bridesmaid,
  variant: { id: "v2", sku: "AK-220-M-DUSTYPINK", size: "M", colour: "Dusty Pink", stock: 50 },
  quantity,
  discountBps,
});
const deal = (over: Partial<DealInput> = {}): DealInput => ({ lines: [line()], customerType: "new", countriesServed: ["US", "GB"], destinationCountry: "US", today: "2026-12-04", ...over });
const codes = (input: Partial<DealInput>) => evaluateDeal(policy, deal(input)).reasons.map((r) => r.code);

describe("DW-05 pricing", () => {
  it("prices a listed product at the catalogue price", () => {
    const d = evaluateDeal(policy, deal());
    expect(d).toMatchObject({ outcome: "allowed", currency: "USD", subtotal: 22000, discountTotal: 0, total: 22000, reasons: [] });
    expect(d.lines[0]).toMatchObject({ productId: "p1", productVersion: 1, variantId: "v1", sku: "LG-102-M-PINK", unitPrice: 22000, lineTotal: 22000 });
  });

  it("rounds discounts half up in whole cents", () => {
    // 3 x $135.00 = $405.00; 5% = $20.25
    const d = evaluateDeal(policy, deal({ lines: [bulkLine(3, 500)] }));
    expect(d).toMatchObject({ discountTotal: 2025, total: 38475 });
    // $0.10 x 5% = 0.5 cents, rounds up to 1 cent
    const tiny = evaluateDeal(policy, deal({ lines: [line({ product: { ...lehenga, price: 10, minPrice: 0 }, discountBps: 500 })] }));
    expect(tiny.discountTotal).toBe(1);
  });
});

describe("DW-05 maximum automatic discount (5%)", () => {
  it("allows up to 5% without the seller", () => {
    expect(evaluateDeal(policy, deal({ lines: [line({ discountBps: 500 })] }))).toMatchObject({ outcome: "allowed", total: 20900 });
  });

  it("sends anything above 5% to the seller", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ discountBps: 501 })] }));
    expect(d.outcome).toBe("needs_approval");
    expect(d.reasons.map((r) => r.code)).toEqual(["discount_needs_approval"]);
  });

  it("refuses a discount above what the seller may approve", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ product: { ...lehenga, minPrice: 0 }, discountBps: 3001 })] }));
    expect(d.outcome).toBe("refused");
    expect(d.reasons.map((r) => r.code)).toContain("discount_above_max");
  });

  it("refuses impossible discounts and quantities", () => {
    expect(codes({ lines: [line({ discountBps: -1 })] })).toContain("discount_invalid");
    expect(codes({ lines: [line({ discountBps: 9500 })] })).toContain("discount_invalid");
    expect(codes({ lines: [line({ quantity: 0 })] })).toContain("quantity_invalid");
    expect(codes({ lines: [line({ quantity: 1.5 })] })).toContain("quantity_invalid");
    expect(codes({ lines: [] })).toEqual(["empty"]);
  });
});

describe("DW-05 minimum selling price", () => {
  it("refuses any line below the product's minimum price", () => {
    // 15% off $220 = $187, below the $195 minimum
    const d = evaluateDeal(policy, deal({ lines: [line({ discountBps: 1500 })] }));
    expect(d.outcome).toBe("refused");
    expect(d.primaryReason?.code).toBe("below_min_price");
  });

  it("still refuses it after seller approval", () => {
    expect(evaluateDeal(policy, deal({ lines: [line({ discountBps: 1500 })], sellerApproved: true })).outcome).toBe("refused");
  });

  it("allows a discount that lands exactly on the minimum price once approved", () => {
    // $135 x 10 less 14.81...% would be fractional; use a minimum that 10% hits exactly: $121.50
    const product = { ...bridesmaid, minPrice: 12150 };
    const d = evaluateDeal(policy, deal({ lines: [{ ...bulkLine(10, 1000), product }], bulkRequest: true, sellerApproved: true }));
    expect(d).toMatchObject({ outcome: "allowed", total: 121500 });
  });
});

describe("DW-05 minimum bulk quantity (10)", () => {
  it("refuses bulk pricing below 10 pieces", () => {
    const d = evaluateDeal(policy, deal({ lines: [bulkLine(9)], bulkRequest: true }));
    expect(d.outcome).toBe("refused");
    expect(d.reasons.map((r) => r.code)).toEqual(["bulk_below_moq"]);
  });

  it("sends 10 or more pieces at bulk pricing to the seller", () => {
    const d = evaluateDeal(policy, deal({ lines: [bulkLine(10)], bulkRequest: true }));
    expect(d.outcome).toBe("needs_approval");
    expect(d.reasons.map((r) => r.code)).toEqual(["bulk_needs_approval"]);
  });

  it("counts pieces across lines", () => {
    const d = evaluateDeal(policy, deal({ lines: [bulkLine(6), { ...bulkLine(4), variant: { id: "v4", sku: "AK-220-S-SAGE", size: "S", colour: "Sage", stock: 4 } }], bulkRequest: true }));
    expect(d.outcome).toBe("needs_approval");
  });

  it("lets 20 pieces at 10% off through once the seller approves", () => {
    const d = evaluateDeal(policy, deal({ lines: [bulkLine(20, 1000)], bulkRequest: true, customerType: "wholesale", sellerApproved: true }));
    expect(d).toMatchObject({ outcome: "allowed", subtotal: 270000, discountTotal: 27000, total: 243000 });
  });
});

describe("DW-05 approvals", () => {
  it("sends custom orders to the seller", () => {
    expect(evaluateDeal(policy, deal({ custom: true }))).toMatchObject({ outcome: "needs_approval", reasons: [expect.objectContaining({ code: "custom_order" })] });
  });

  it("sends special price requests to the seller", () => {
    expect(evaluateDeal(policy, deal({ specialPrice: true }))).toMatchObject({ outcome: "needs_approval", reasons: [expect.objectContaining({ code: "special_price" })] });
  });

  it("keeps any discount for a repeat or wholesale buyer as a draft for the seller", () => {
    for (const customerType of ["repeat", "wholesale"] as const) {
      const d = evaluateDeal(policy, deal({ lines: [line({ discountBps: 300 })], customerType }));
      expect(d.outcome).toBe("needs_approval");
      expect(d.reasons.map((r) => r.code)).toContain("repeat_buyer_draft_only");
    }
  });

  it("lets a repeat buyer buy at the listed price", () => {
    expect(evaluateDeal(policy, deal({ customerType: "repeat" })).outcome).toBe("allowed");
  });

  it("follows the seller's settings when an approval rule is switched off", () => {
    const relaxed = { ...policy, customOrdersNeedApproval: false, specialPriceNeedsApproval: false, repeatBuyerDraftOnly: false };
    expect(evaluateDeal(relaxed, deal({ custom: true, specialPrice: true, customerType: "repeat", lines: [line({ discountBps: 300 })] })).outcome).toBe("allowed");
  });

  it("turns approval into allowed once the seller has approved", () => {
    expect(evaluateDeal(policy, deal({ lines: [line({ discountBps: 800 })], sellerApproved: true })).outcome).toBe("allowed");
  });
});

describe("DW-05 stock and availability", () => {
  it("never offers an out-of-stock variant", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ variant: { id: "v3", sku: "LG-102-L-PINK", size: "L", colour: "Pink", stock: 0 } })], sellerApproved: true }));
    expect(d.outcome).toBe("refused");
    expect(d.primaryReason?.code).toBe("out_of_stock");
  });

  it("refuses more pieces than are in stock", () => {
    expect(codes({ lines: [line({ quantity: 5 })] })).toEqual(["insufficient_stock"]);
  });

  it("refuses an inactive product", () => {
    expect(codes({ lines: [line({ product: { ...lehenga, active: false } })] })).toContain("inactive");
  });

  it("allows made-to-order items without stock and adds the lead time", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ product: emerald, variant: { id: "v5", sku: "LG-125-M-EMERALD", size: "M", colour: "Emerald", stock: 0 } })] }));
    expect(d).toMatchObject({ outcome: "allowed", estimatedDeliveryDays: 28, estimatedArrival: "2027-01-01" });
  });

  it("warns, without blocking, when delivery is later than the date needed", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ product: emerald, variant: { id: "v5", sku: "LG-125-M-EMERALD", size: "M", colour: "Emerald", stock: 0 } })], neededBy: "2026-12-20" }));
    expect(d.outcome).toBe("allowed");
    expect(d.reasons).toEqual([expect.objectContaining({ code: "late_delivery", outcome: "warning" })]);
  });

  it("does not warn when delivery lands on the date needed", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ product: emerald, variant: { id: "v5", sku: "LG-125-M-EMERALD", size: "M", colour: "Emerald", stock: 0 } })], neededBy: "2027-01-01" }));
    expect(d.reasons).toEqual([]);
  });
});

describe("DW-05 destination and currency", () => {
  it("hands an unsupported destination to the seller", () => {
    const d = evaluateDeal(policy, deal({ destinationCountry: "br" }));
    expect(d).toMatchObject({ outcome: "needs_approval", handoff: true });
    expect(d.reasons.map((r) => r.code)).toEqual(["destination_unsupported"]);
  });

  it("allows a supported destination and an unknown one", () => {
    expect(evaluateDeal(policy, deal({ destinationCountry: "gb" })).outcome).toBe("allowed");
    expect(evaluateDeal(policy, deal({ destinationCountry: null })).outcome).toBe("allowed");
  });

  it("refuses products priced in another currency", () => {
    expect(codes({ lines: [line({ product: { ...lehenga, currency: "GBP" } })] })).toEqual(["currency_mismatch"]);
  });
});

describe("DW-05 evaluation order", () => {
  it("reports stock, destination, minimum price, MOQ, then discount; the first refusal wins", () => {
    const d = evaluateDeal(policy, {
      ...deal(),
      lines: [line({ quantity: 5, discountBps: 1500 })],
      destinationCountry: "BR",
      bulkRequest: true,
    });
    expect(d.outcome).toBe("refused");
    expect(d.reasons.map((r) => r.code)).toEqual(["insufficient_stock", "destination_unsupported", "below_min_price", "bulk_below_moq", "discount_needs_approval"]);
    expect(d.primaryReason?.code).toBe("insufficient_stock");
  });

  it("explains every reason in plain words", () => {
    const d = evaluateDeal(policy, deal({ lines: [line({ discountBps: 1500 })] }));
    expect(d.primaryReason?.message).toBe("Pastel Embroidered Lehenga cannot go below $195.00 per piece.");
  });

  it("is deterministic for the same input", () => {
    const input = deal({ lines: [bulkLine(12, 800)], bulkRequest: true, neededBy: "2026-12-10" });
    expect(evaluateDeal(policy, input)).toEqual(evaluateDeal(policy, input));
  });
});

describe("DW-05 dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});
