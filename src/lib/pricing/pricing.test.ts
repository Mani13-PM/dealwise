import { describe, expect, it } from "vitest";
import { MEERA_PRICING_SETTINGS as S } from "./defaults";
import { evaluateBulkDiscount, formatBps } from "./discount";
import { priceBulk, priceSamples, selectTier } from "./engine";
import { courierRegionFor } from "./regions";
import type { PricingProduct } from "./types";

const CT001: PricingProduct = {
  sku: "CT-001",
  name: "Natural cotton tote",
  currency: "EUR",
  moq: 200,
  sampleUnitPrice: 300,
  floorUnitPrice: 160,
  tiers: [
    { minQty: 200, unitPrice: 220 },
    { minQty: 500, unitPrice: 195 },
    { minQty: 2000, unitPrice: 170 },
  ],
};

function bulkTotal(quantity: number, colourCount: number, incoterm: "FOB" | "EXW") {
  const result = priceBulk(CT001, S, { quantity, colourCount, incoterm });
  if (!result.ok) throw new Error(result.error.code);
  return result.value.total;
}

function sampleTotal(quantity: number, printed: boolean, buyerCountry: string) {
  const result = priceSamples(CT001, S, { quantity, printed, buyerCountry });
  if (!result.ok) throw new Error(result.error.code);
  return result.value.total;
}

describe("spec reference calculations", () => {
  it("CT-001, 500 bags, 1 colour, FOB (Anna) = €1,190.00", () => expect(bulkTotal(500, 1, "FOB")).toBe(119000));
  it("same, EXW = €1,140.00", () => expect(bulkTotal(500, 1, "EXW")).toBe(114000));
  it("2,000 bags, 1 colour, FOB = €4,140.00", () => expect(bulkTotal(2000, 1, "FOB")).toBe(414000));
  it("499 bags, 1 colour, FOB = €1,312.55", () => expect(bulkTotal(499, 1, "FOB")).toBe(131255));
  it("500 bags, 2 colours, FOB = €1,355.00", () => expect(bulkTotal(500, 2, "FOB")).toBe(135500));
  it("150 bags is below MOQ", () => {
    const result = priceBulk(CT001, S, { quantity: 150, colourCount: 1, incoterm: "FOB" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("below_moq");
  });
  it("5 printed samples to Germany (Anna) = €45.00", () => expect(sampleTotal(5, true, "DE")).toBe(4500));
  it("5 printed samples to the US = €50.00", () => expect(sampleTotal(5, true, "US")).toBe(5000));
  it("5 plain samples to Germany = €40.00", () => expect(sampleTotal(5, false, "DE")).toBe(4000));
});

describe("engine behaviour", () => {
  it("is deterministic", () => {
    const a = priceBulk(CT001, S, { quantity: 777, colourCount: 2, incoterm: "FOB" });
    const b = priceBulk(CT001, S, { quantity: 777, colourCount: 2, incoterm: "FOB" });
    expect(a).toEqual(b);
  });

  it("line amounts add up to the total", () => {
    const result = priceBulk(CT001, S, { quantity: 500, colourCount: 1, incoterm: "FOB" });
    if (!result.ok) throw new Error("unexpected");
    expect(result.value.lines.map((l) => l.kind)).toEqual(["goods", "print_per_unit", "print_setup", "fob_charge"]);
    expect(result.value.lines.reduce((t, l) => t + l.amount, 0)).toBe(result.value.total);
  });

  it("uses the FOB minimum below 500 pieces", () => {
    const result = priceBulk(CT001, S, { quantity: 200, colourCount: 0, incoterm: "FOB" });
    if (!result.ok) throw new Error("unexpected");
    expect(result.value.lines.find((l) => l.kind === "fob_charge")?.amount).toBe(5000);
  });

  it.each([0, -5, 1.5, Number.NaN])("rejects quantity %s", (quantity) => {
    const result = priceBulk(CT001, S, { quantity, colourCount: 1, incoterm: "FOB" });
    expect(result.ok && "ok").toBe(false);
  });

  it("rejects bad colour counts and currency mismatch", () => {
    expect(priceBulk(CT001, S, { quantity: 500, colourCount: -1, incoterm: "FOB" }).ok).toBe(false);
    expect(priceBulk({ ...CT001, currency: "USD" }, S, { quantity: 500, colourCount: 1, incoterm: "FOB" }).ok).toBe(false);
  });

  it("selects the highest applicable tier regardless of order", () => {
    expect(selectTier([...CT001.tiers].reverse(), 1999)?.minQty).toBe(500);
    expect(selectTier(CT001.tiers, 199)).toBeNull();
  });

  it("maps courier regions", () => {
    expect(courierRegionFor("de")).toBe("EU");
    expect(courierRegionFor("GB")).toBe("UK");
    expect(courierRegionFor("AE")).toBe("MIDDLE_EAST");
    expect(courierRegionFor("CA")).toBe("REST_OF_WORLD");
  });
});

describe("discount bands", () => {
  const bulk = (() => {
    const r = priceBulk(CT001, S, { quantity: 500, colourCount: 1, incoterm: "FOB" });
    if (!r.ok) throw new Error("unexpected");
    return r.value;
  })();

  it("3% on Anna's quote applies automatically: €1,190.00 - €35.70", () => {
    const r = evaluateBulkDiscount(CT001, bulk, 500, 300, S.discount);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.band).toBe("auto");
    expect(r.value.amount).toBe(3570);
    expect(bulk.total + (r.value.line?.amount ?? 0)).toBe(115430);
  });

  it("5% is still automatic, 5.01% needs approval", () => {
    const at = evaluateBulkDiscount(CT001, bulk, 500, 500, S.discount);
    const above = evaluateBulkDiscount(CT001, bulk, 500, 501, S.discount);
    expect(at.ok && at.value.band).toBe("auto");
    expect(above.ok && above.value.band).toBe("needs_approval");
  });

  it("12% needs approval, above 12% is refused with no amount", () => {
    const twelve = evaluateBulkDiscount(CT001, bulk, 500, 1200, S.discount);
    const thirteen = evaluateBulkDiscount(CT001, bulk, 500, 1300, S.discount);
    expect(twelve.ok && twelve.value.band).toBe("needs_approval");
    expect(thirteen.ok && thirteen.value.band).toBe("refused");
    expect(thirteen.ok && thirteen.value.amount).toBe(0);
  });

  it("refuses a discount that breaks the floor price", () => {
    const tightFloor = { ...CT001, floorUnitPrice: 190 };
    const r = evaluateBulkDiscount(tightFloor, bulk, 500, 300, S.discount);
    expect(r.ok && r.value.band).toBe("refused");
  });

  it("rejects non-integer or out-of-range proposals and bad policies", () => {
    expect(evaluateBulkDiscount(CT001, bulk, 500, 2.5, S.discount).ok).toBe(false);
    expect(evaluateBulkDiscount(CT001, bulk, 500, -1, S.discount).ok).toBe(false);
    expect(evaluateBulkDiscount(CT001, bulk, 500, 100, { ...S.discount, autoMaxBps: 2000, approvalMaxBps: 1000 }).ok).toBe(false);
  });

  it("zero is no discount", () => {
    const r = evaluateBulkDiscount(CT001, bulk, 500, 0, S.discount);
    expect(r.ok && r.value.band).toBe("none");
  });

  it("formats basis points", () => {
    expect(formatBps(300)).toBe("3%");
    expect(formatBps(250)).toBe("2.5%");
    expect(formatBps(1234)).toBe("12.34%");
  });
});
