import { describe, expect, it } from "vitest";
import { parseSalesPolicyForm } from "./policy-form";

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(entries)) data.set(k, v);
  return data;
};

describe("DW-05 rules form", () => {
  it("reads percentages as basis points and checkboxes as booleans", () => {
    const parsed = parseSalesPolicyForm(
      form({ maxAutoDiscount: "5", maxApprovalDiscount: "12.5", minBulkQty: "10", customOrdersNeedApproval: "on", quoteValidityDays: "7", transitDays: "6", countriesServed: "us, gb ,CA" }),
    );
    expect(parsed).toEqual({
      input: {
        maxAutoDiscountBps: 500,
        maxApprovalDiscountBps: 1250,
        minBulkQty: 10,
        customOrdersNeedApproval: true,
        specialPriceNeedsApproval: false,
        repeatBuyerDraftOnly: false,
        quoteValidityDays: 7,
        transitDays: 6,
        countriesServed: ["US", "GB", "CA"],
      },
      errors: [],
    });
  });

  it("explains values that are not numbers", () => {
    const parsed = parseSalesPolicyForm(form({ maxAutoDiscount: "five", maxApprovalDiscount: "5.555", minBulkQty: "ten", quoteValidityDays: "7", transitDays: "7", countriesServed: "US" }));
    expect(parsed.input).toBeNull();
    expect(parsed.errors).toEqual([
      "Automatic discount limit: enter a percentage such as 5 or 7.5",
      "Approval discount limit: enter a percentage such as 5 or 7.5",
      "Bulk quantity: enter a whole number",
    ]);
  });
});
