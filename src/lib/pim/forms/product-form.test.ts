import { describe, expect, it } from "vitest";
import type { FamilyAttribute } from "../attributes";
import { parseProductForm } from "./product-form";

const attrs: FamilyAttribute[] = [
  { code: "marketing_name", label: "Marketing name", type: "text", localizable: true, options: [], validation: {}, groupCode: "content", required: true, position: 0 },
  { code: "colour_options", label: "Colours", type: "multiselect", localizable: false, options: [{ code: "natural", label: "Natural" }, { code: "black", label: "Black" }], validation: {}, groupCode: "specs", required: true, position: 1 },
  { code: "print_area", label: "Print area", type: "measurement", localizable: false, options: [], validation: { units: ["cm"] }, groupCode: "specs", required: false, position: 2 },
  { code: "max_print_colours", label: "Max colours", type: "integer", localizable: false, options: [], validation: {}, groupCode: "specs", required: false, position: 3 },
];

function form(entries: [string, string][]) {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

describe("parseProductForm", () => {
  it("parses money as strings and builds attributes", () => {
    const { input, errors } = parseProductForm(
      form([
        ["sku", "ct-009"],
        ["name", "Bag"],
        ["familyCode", "tote_bags"],
        ["moq", "200"],
        ["leadTimeDays", "25"],
        ["currency", "EUR"],
        ["sampleUnitPrice", "3.00"],
        ["floorUnitPrice", ""],
        ["active", "on"],
        ["tiers.0.minQty", "200"],
        ["tiers.0.unitPrice", "2.20"],
        ["tiers.1.minQty", ""],
        ["tiers.1.unitPrice", ""],
        ["tiers.2.minQty", "500"],
        ["tiers.2.unitPrice", "1.95"],
        ["attr.marketing_name@de", "Tragetasche"],
        ["attr.marketing_name@en", ""],
        ["attr.colour_options", "natural"],
        ["attr.colour_options", "black"],
        ["attr.print_area.amount", "30"],
        ["attr.print_area.unit", "cm"],
        ["attr.max_print_colours", "4"],
      ]),
      attrs,
      ["en", "de"],
    );
    expect(errors).toEqual([]);
    expect(input).toMatchObject({
      sku: "ct-009",
      sampleUnitPrice: 300,
      floorUnitPrice: null,
      active: true,
      tiers: [
        { minQty: 200, unitPrice: 220 },
        { minQty: 500, unitPrice: 195 },
      ],
      attributes: {
        common: { colour_options: ["natural", "black"], print_area: { amount: "30", unit: "cm" }, max_print_colours: 4 },
        locales: { de: { marketing_name: "Tragetasche" } },
      },
    });
  });

  it("collects readable errors", () => {
    const { input, errors } = parseProductForm(
      form([
        ["currency", "EUR"],
        ["moq", "2.5"],
        ["sampleUnitPrice", "3,00"],
        ["tiers.0.minQty", "100"],
        ["tiers.0.unitPrice", "abc"],
      ]),
      null,
      ["en"],
    );
    expect(input).toBeUndefined();
    expect(errors.join(" | ")).toMatch(/MOQ must be a whole number[\s\S]*Lead time is required/);
    expect(errors.join(" ")).toContain("Sample unit price");
    expect(errors.join(" ")).toContain("Tier 1 price");
  });
});
