import { describe, expect, it } from "vitest";
import type { FamilyAttribute } from "../attributes";
import { parseProductForm } from "./product-form";

const attrs: FamilyAttribute[] = [
  { code: "neckline", label: "Neckline", type: "select", localizable: false, options: [{ code: "round", label: "Round" }], validation: {}, groupCode: "design", required: true, position: 0 },
  { code: "embellishment", label: "Embellishment", type: "multiselect", localizable: false, options: [{ code: "thread", label: "Thread" }, { code: "zari", label: "Zari" }], validation: {}, groupCode: "design", required: true, position: 1 },
  { code: "tagline", label: "Tagline", type: "text", localizable: true, options: [], validation: {}, groupCode: "content", required: false, position: 2 },
];

function form(entries: [string, string][]) {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

describe("DW-01 parseProductForm", () => {
  it("parses money as strings, variants, lists and attributes", () => {
    const { input, errors } = parseProductForm(
      form([
        ["sku", "lg-200"],
        ["name", "Lehenga"],
        ["familyCode", "ethnicwear"],
        ["category", "Lehenga"],
        ["occasions", "Wedding, Sangeet ,"],
        ["colours", ""],
        ["leadTimeDays", "4"],
        ["currency", "USD"],
        ["price", "220.00"],
        ["minPrice", ""],
        ["madeToOrder", "false"],
        ["active", "on"],
        ["variants.0.size", "S"],
        ["variants.0.colour", "Pink"],
        ["variants.0.stock", "2"],
        ["variants.1.size", ""],
        ["variants.1.colour", ""],
        ["variants.1.stock", ""],
        ["variants.2.size", "M"],
        ["variants.2.colour", "Pink"],
        ["variants.2.stock", ""],
        ["attr.neckline", "round"],
        ["attr.embellishment", "thread"],
        ["attr.embellishment", "zari"],
        ["attr.tagline@en", "Light and bright"],
      ]),
      attrs,
      ["en"],
    );
    expect(errors).toEqual([]);
    expect(input).toMatchObject({
      sku: "lg-200",
      price: 22000,
      minPrice: null,
      madeToOrder: false,
      active: true,
      occasions: ["Wedding", "Sangeet"],
      variants: [
        { size: "S", colour: "Pink", stock: 2 },
        { size: "M", colour: "Pink", stock: 0 },
      ],
      attributes: { common: { neckline: "round", embellishment: ["thread", "zari"] }, locales: { en: { tagline: "Light and bright" } } },
    });
  });

  it("collects readable errors", () => {
    const { input, errors } = parseProductForm(
      form([
        ["currency", "USD"],
        ["price", "3,00"],
        ["variants.0.size", "M"],
        ["variants.0.colour", ""],
        ["variants.1.size", "L"],
        ["variants.1.colour", "Red"],
        ["variants.1.stock", "two"],
      ]),
      null,
      ["en"],
    );
    expect(input).toBeUndefined();
    const text = errors.join(" | ");
    expect(text).toContain("Variant 1 needs a size and a colour");
    expect(text).toContain("Variant 2 stock must be a whole number");
    expect(text).toContain("Lead time is required");
    expect(text).toContain("Price");
  });
});

describe("DW-18 search description in the product form", () => {
  const base: [string, string][] = [
    ["sku", "LG-200"], ["name", "Lehenga"], ["familyCode", "ethnicwear"], ["category", "Lehenga"],
    ["leadTimeDays", "4"], ["currency", "USD"], ["price", "220.00"],
    ["variants.0.size", "S"], ["variants.0.colour", "Pink"], ["variants.0.stock", "2"],
    ["attr.neckline", "round"], ["attr.embellishment", "thread"],
  ];

  it("keeps the stored value when the field is absent, and saves what is typed (trimmed, even empty) when present", () => {
    expect(parseProductForm(form(base), attrs, ["en"]).input?.searchDescription).toBeUndefined();
    expect(parseProductForm(form([...base, ["searchDescription", "  lehnga for a shaadi  "]]), attrs, ["en"]).input?.searchDescription).toBe("lehnga for a shaadi");
    expect(parseProductForm(form([...base, ["searchDescription", ""]]), attrs, ["en"]).input?.searchDescription).toBe("");
  });
});
