import { minorToDecimalString } from "@/lib/money";
import { getExporterPricing } from "@/lib/settings/pricing";
import { getDb, getDemoExporter } from "@/server/db";
import { PricingForm } from "./pricing-form";

export const metadata = { title: "Pricing rules · ExportQuote" };

export default async function PricingSettingsPage() {
  const exporter = await getDemoExporter();
  const pricing = await getExporterPricing(getDb(), exporter.id, exporter.portOfLoading);
  if (!pricing) {
    return <p className="text-sm text-muted-foreground">No pricing rules yet. Run `pnpm db:setup` to seed the demo settings.</p>;
  }
  const { settings: s } = pricing;
  const m = (amount: number) => minorToDecimalString(amount, s.currency);
  const pct = (bps: number) => minorToDecimalString(bps, "EUR").replace(/\.?0+$/, "");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Pricing rules</h1>
        <p className="text-sm text-muted-foreground">Fixed rules used to calculate every quote. Product prices and tiers live in the catalogue.</p>
      </div>
      <PricingForm
        portOfLoading={exporter.portOfLoading}
        values={{
          currency: s.currency,
          printSetupPerColour: m(s.printSetupPerColour),
          printPerUnitPerColour: m(s.printPerUnitPerColour),
          samplePrintSetup: m(s.samplePrintSetup),
          fobChargePerUnit: m(s.fobChargePerUnit),
          fobMinCharge: m(s.fobMinCharge),
          courier: Object.fromEntries(Object.entries(s.courierByRegion).map(([r, v]) => [r, m(v)])),
          quoteValidityDays: String(s.quoteValidityDays),
          samplePackPrice: m(s.samplePackPrice),
          discountAutoMax: pct(s.discount.autoMaxBps) || "0",
          discountApprovalMax: pct(s.discount.approvalMaxBps) || "0",
          discountAllowSamples: s.discount.allowSampleDiscount,
          autoSendInBand: pricing.autoSendInBand,
        }}
      />
    </div>
  );
}
