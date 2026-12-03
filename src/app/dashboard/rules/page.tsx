import { getSalesPolicy } from "@/lib/rules";
import { getDb, getDemoMerchant } from "@/server/db";
import { RulesForm } from "./rules-form";

export const metadata = { title: "Sales rules · Dealwise AI Assistant" };

const percent = (bps: number) => (bps % 100 === 0 ? String(bps / 100) : (bps / 100).toFixed(2).replace(/0$/, ""));

export default async function RulesPage() {
  const merchant = await getDemoMerchant();
  const policy = await getSalesPolicy(getDb(), merchant.id);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Sales rules</h1>
        <p className="text-sm text-muted-foreground">
          The assistant can only propose. These rules decide what it may offer on its own, what comes to you for approval, and what is refused. Prices are in {policy.currency}.
        </p>
      </div>
      <RulesForm
        values={{
          maxAutoDiscount: percent(policy.maxAutoDiscountBps),
          maxApprovalDiscount: percent(policy.maxApprovalDiscountBps),
          minBulkQty: String(policy.minBulkQty),
          customOrdersNeedApproval: policy.customOrdersNeedApproval,
          specialPriceNeedsApproval: policy.specialPriceNeedsApproval,
          repeatBuyerDraftOnly: policy.repeatBuyerDraftOnly,
          quoteValidityDays: String(policy.quoteValidityDays),
          transitDays: String(policy.transitDays),
          countriesServed: policy.countriesServed.join(", "),
        }}
      />
    </div>
  );
}
