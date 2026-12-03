import { describe, expect, it } from "vitest";
import type { FamilyAttribute } from "./attributes";
import { parseCatalogueCsv, parseVariants, safeCell } from "./csv";

const families = (code: string): FamilyAttribute[] | undefined =>
  code === "ethnicwear"
    ? [{ code: "embellishment", label: "Embellishment", type: "multiselect", localizable: false, options: [{ code: "thread", label: "Thread" }, { code: "zari", label: "Zari" }], validation: {}, groupCode: "design", required: true, position: 0 }]
    : undefined;

const HEADER = "sku,name,family,category,currency,price,min_price,lead_time_days,variants,attr.embellishment";

describe("DW-01 parseVariants", () => {
  it("parses size/colour:stock", () => {
    const errors: string[] = [];
    expect(parseVariants("S/Pink:2| M/Dusty Pink : 4", errors)).toEqual([
      { size: "S", colour: "Pink", stock: 2 },
      { size: "M", colour: "Dusty Pink", stock: 4 },
    ]);
    expect(errors).toEqual([]);
  });

  it("explains bad variants", () => {
    const errors: string[] = [];
    parseVariants("M-Pink:2|L/Red:x", errors);
    expect(errors.join(" ")).toMatch(/should look like M\/Pink:4[\s\S]*not a whole number/);
    const none: string[] = [];
    parseVariants("", none);
    expect(none[0]).toMatch(/at least one variant/);
  });
});

describe("DW-01 parseCatalogueCsv", () => {
  it("parses a row with money as strings and builds variant SKUs", () => {
    const { rows, fileErrors } = parseCatalogueCsv(`${HEADER}\nlg-1,Lehenga,ethnicwear,Lehenga,USD,220.00,195.50,4,S/Pink:2|M/Pink:0,thread|zari\n`, families);
    expect(fileErrors).toEqual([]);
    expect(rows[0].errors).toEqual([]);
    expect(rows[0].input).toMatchObject({
      sku: "LG-1",
      price: 22000,
      minPrice: 19550,
      colours: ["Pink"],
      variants: [
        { sku: "LG-1-S-PINK", size: "S", colour: "Pink", stock: 2 },
        { sku: "LG-1-M-PINK", size: "M", colour: "Pink", stock: 0 },
      ],
      attributes: { common: { embellishment: ["thread", "zari"] } },
    });
  });

  it("handles a UTF-8 BOM and quoted commas", () => {
    const { rows } = parseCatalogueCsv(`﻿${HEADER}\nLG-2,"Lehenga, pastel",ethnicwear,Lehenga,USD,220,,4,S/Pink:1,thread\n`, families);
    expect(rows[0].input?.name).toBe("Lehenga, pastel");
  });

  it("flags bad currency, minimum above price, duplicate variants and unknown family", () => {
    const { rows } = parseCatalogueCsv(
      `${HEADER}\nA,One,ethnicwear,Lehenga,INR,10,,1,S/Pink:1,thread\nB,Two,ethnicwear,Lehenga,USD,10,12,1,S/Pink:1,thread\nC,Three,ethnicwear,Lehenga,USD,10,,1,S/Pink:1|s/pink:2,thread\nD,Four,gowns,Gown,USD,10,,1,S/Pink:1,\n`,
      families,
    );
    expect(rows[0].errors.join(" ")).toContain("currency");
    expect(rows[1].errors.join(" ")).toContain("minimum price cannot be above");
    expect(rows[2].errors.join(" ")).toContain("only once");
    expect(rows[3].errors.join(" ")).toContain('no family called "gowns"');
  });

  it("rejects missing and unknown columns", () => {
    expect(parseCatalogueCsv("sku,name,colour_code\nA,B,C\n", families).fileErrors.join(" ")).toMatch(/Missing column "category"[\s\S]*Unknown columns: colour_code/);
  });

  it("rejects a row with an unquoted comma instead of shifting columns", () => {
    const { rows } = parseCatalogueCsv(`${HEADER}\nLG-3,Lehenga, pastel,ethnicwear,Lehenga,USD,220,,4,S/Pink:1,thread\n`, families);
    expect(rows[0].errors[0]).toContain("more columns than the header");
  });
});

describe("safeCell", () => {
  it("neutralises formula injection", () => {
    expect(safeCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(safeCell("Lehenga")).toBe("Lehenga");
  });
});
