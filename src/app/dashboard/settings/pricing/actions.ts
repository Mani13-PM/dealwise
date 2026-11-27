"use server";

import { revalidatePath } from "next/cache";
import { isCurrency, MoneyError, parseDecimalToMinor, type Currency } from "@/lib/money";
import { COURIER_REGIONS } from "@/lib/pricing";
import { pricingSettingsInputSchema, savePricingSettings } from "@/lib/settings/pricing";
import { getDb, getDemoExporter } from "@/server/db";
import { requireSession } from "@/server/session";

export interface PricingFormState {
  errors: string[];
  saved?: boolean;
}

/** "5" or "2.5" percent -> basis points, without floats. */
function percentToBps(text: string): number {
  return parseDecimalToMinor(text, "EUR");
}

export async function savePricingAction(_prev: PricingFormState, formData: FormData): Promise<PricingFormState> {
  await requireSession();
  const exporter = await getDemoExporter();
  const errors: string[] = [];
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const currencyText = text("currency");
  if (!isCurrency(currencyText)) return { errors: ["Currency is not supported"] };
  const currency: Currency = currencyText;

  const money = (name: string, label: string) => {
    try {
      return parseDecimalToMinor(text(name), currency);
    } catch (error) {
      errors.push(`${label}: ${error instanceof MoneyError ? error.message : "invalid amount"}`);
      return 0;
    }
  };
  const percent = (name: string, label: string) => {
    try {
      return percentToBps(text(name));
    } catch {
      errors.push(`${label}: use a plain number of percent, e.g. 5 or 2.5`);
      return 0;
    }
  };
  const int = (name: string, label: string) => {
    if (!/^\d+$/.test(text(name))) {
      errors.push(`${label} must be a whole number`);
      return 0;
    }
    return Number(text(name));
  };

  const candidate = {
    currency,
    printSetupPerColour: money("printSetupPerColour", "Print setup per colour"),
    printPerUnitPerColour: money("printPerUnitPerColour", "Print per bag per colour"),
    samplePrintSetup: money("samplePrintSetup", "Sample print setup"),
    fobChargePerUnit: money("fobChargePerUnit", "FOB charge per bag"),
    fobMinCharge: money("fobMinCharge", "FOB minimum"),
    courierByRegion: Object.fromEntries(COURIER_REGIONS.map((r) => [r, money(`courier.${r}`, `Courier ${r}`)])),
    quoteValidityDays: int("quoteValidityDays", "Quote validity"),
    samplePackPrice: money("samplePackPrice", "Sample pack price"),
    discountAutoMaxBps: percent("discountAutoMax", "Automatic discount limit"),
    discountApprovalMaxBps: percent("discountApprovalMax", "Approval discount limit"),
    discountAllowSamples: formData.get("discountAllowSamples") === "on",
    autoSendInBand: formData.get("autoSendInBand") === "on",
  };
  if (errors.length) return { errors };
  const parsed = pricingSettingsInputSchema.safeParse(candidate);
  if (!parsed.success) return { errors: parsed.error.issues.map((issue) => issue.message) };
  await savePricingSettings(getDb(), exporter.id, parsed.data);
  revalidatePath("/dashboard/settings/pricing");
  return { errors: [], saved: true };
}
