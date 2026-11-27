import { describe, expect, it } from "vitest";
import type { FamilyAttribute } from "./attributes";
import { parseCatalogueCsv, parseTiers, safeCell } from "./csv";

const family: FamilyAttribute[] = [
  { code: "colour_options", label: "Colours", type: "multiselect", localizable: false, options: [{ code: "natural", label: "Natural" }], validation: {}, groupCode: "specs", required: false, position: 0 },
  { code: "unit_weight", label: "Weight", type: "measurement", localizable: false, options: [], validation: { units: ["g"] }, groupCode: "specs", required: false, position: 1 },
  { code: "label_price", label: "Label price", type: "price", localizable: false, options: [], validation: {}, groupCode: "specs", required: false, position: 2 },
];
const lookup = (code: string) => (code === "bags" ? family : undefined);

describe("parseTiers", () => {
  it("parses string money without floats", () => {
    const errors: string[] = [];
    expect(parseTiers("200:2.20 | 500:1.95|2000=1.7", "EUR", errors)).toEqual([
      { minQty: 200, unitPrice: 220 },
      { minQty: 500, unitPrice: 195 },
      { minQty: 2000, unitPrice: 170 },
    ]);
    expect(errors).toEqual([]);
  });

  it("explains bad tiers", () => {
    const errors: string[] = [];
    parseTiers("200:2.205|x:1", "EUR", errors);
    expect(errors).toHaveLength(2);
  });
});

describe("parseCatalogueCsv", () => {
  it("parses typed attribute cells", () => {
    const csv =
      "sku,name,family,moq,lead_time_days,currency,sample_unit_price,tiers,attr.colour_options,attr.unit_weight,attr.label_price\n" +
      "b-1,Bag,bags,10,5,EUR,1.00,10:0.90,natural,120 g,4.99 EUR\n";
    const { rows, fileErrors } = parseCatalogueCsv(csv, lookup);
    expect(fileErrors).toEqual([]);
    expect(rows[0].errors).toEqual([]);
    expect(rows[0].input?.sku).toBe("B-1");
    expect(rows[0].input?.attributes.common).toEqual({
      colour_options: ["natural"],
      unit_weight: { amount: "120", unit: "g" },
      label_price: { amount: 499, currency: "EUR" },
    });
  });

  it("handles a UTF-8 BOM and quoted commas", () => {
    const csv = "﻿sku,name,moq,lead_time_days,currency,sample_unit_price,tiers\nA-1,\"Bag, large\",10,5,EUR,1,10:1\n";
    const { rows } = parseCatalogueCsv(csv, lookup);
    expect(rows[0].input?.name).toBe("Bag, large");
  });

  it("flags unknown family and wrong attributes", () => {
    const csv = "sku,name,family,moq,lead_time_days,currency,sample_unit_price,tiers,attr.colour_options\nA-1,Bag,nope,10,5,EUR,1,10:1,natural\nA-2,Bag,,10,5,XYZ,1,10:1,natural\n";
    const { rows } = parseCatalogueCsv(csv, lookup);
    expect(rows[0].errors.join(" ")).toContain('no family called "nope"');
    expect(rows[1].errors.join(" ")).toContain("currency");
    expect(rows[1].errors.join(" ")).toContain("not an attribute");
  });
});

describe("column count", () => {
  it("rejects a row with an unquoted comma instead of shifting columns", () => {
    const csv = "sku,name,moq,lead_time_days,currency,sample_unit_price,tiers\nA-1,Bag,10,5,EUR,1,10:1,50\nA-2,Bag,10,5,EUR,1,10:1\n";
    const { rows } = parseCatalogueCsv(csv, lookup);
    expect(rows[0].errors[0]).toContain("more columns than the header");
    expect(rows[1].errors).toEqual([]);
  });
});

describe("safeCell", () => {
  it("neutralises formula injection", () => {
    expect(safeCell("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(safeCell("+1")).toBe("'+1");
    expect(safeCell("Natural cotton")).toBe("Natural cotton");
  });
});
