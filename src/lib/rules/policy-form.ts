import type { SalesPolicyInput } from "./policy";

/** Converts the rules settings form into a policy input. Percentages ("5", "7.5") become basis points. */
export function parseSalesPolicyForm(form: Pick<FormData, "get">): { input: SalesPolicyInput | null; errors: string[] } {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const errors: string[] = [];
  const percent = (name: string, label: string) => {
    const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text(name));
    if (!match) {
      errors.push(`${label}: enter a percentage such as 5 or 7.5`);
      return 0;
    }
    return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  };
  const whole = (name: string, label: string) => {
    const value = text(name);
    if (!/^\d{1,6}$/.test(value)) {
      errors.push(`${label}: enter a whole number`);
      return 0;
    }
    return Number(value);
  };

  const input: SalesPolicyInput = {
    maxAutoDiscountBps: percent("maxAutoDiscount", "Automatic discount limit"),
    maxApprovalDiscountBps: percent("maxApprovalDiscount", "Approval discount limit"),
    minBulkQty: whole("minBulkQty", "Bulk quantity"),
    customOrdersNeedApproval: form.get("customOrdersNeedApproval") === "on",
    specialPriceNeedsApproval: form.get("specialPriceNeedsApproval") === "on",
    repeatBuyerDraftOnly: form.get("repeatBuyerDraftOnly") === "on",
    quoteValidityDays: whole("quoteValidityDays", "Quote validity"),
    transitDays: whole("transitDays", "Transit time"),
    countriesServed: text("countriesServed")
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
  };
  return errors.length ? { input: null, errors } : { input, errors };
}
