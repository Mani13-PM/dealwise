import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/lib/db/client";
import { pricingSettings } from "@/lib/db/schema";
import { SUPPORTED_CURRENCIES, type Currency } from "@/lib/money";
import { COURIER_REGIONS, type CourierRegion, type PricingSettings } from "@/lib/pricing";

const minor = z.number().int().nonnegative().max(100_000_000);

export const pricingSettingsInputSchema = z
  .object({
    currency: z.enum(SUPPORTED_CURRENCIES),
    printSetupPerColour: minor,
    printPerUnitPerColour: minor,
    samplePrintSetup: minor,
    fobChargePerUnit: minor,
    fobMinCharge: minor,
    courierByRegion: z.object(Object.fromEntries(COURIER_REGIONS.map((r) => [r, minor])) as Record<CourierRegion, typeof minor>),
    quoteValidityDays: z.number().int().min(1).max(365),
    samplePackPrice: minor,
    discountAutoMaxBps: z.number().int().min(0).max(5000),
    discountApprovalMaxBps: z.number().int().min(0).max(5000),
    discountAllowSamples: z.boolean(),
    autoSendInBand: z.boolean(),
  })
  .refine((s) => s.discountAutoMaxBps <= s.discountApprovalMaxBps, {
    path: ["discountApprovalMaxBps"],
    message: "The approval limit must be at or above the automatic limit",
  });

export type PricingSettingsInput = z.infer<typeof pricingSettingsInputSchema>;

export async function savePricingSettings(db: Db, exporterId: string, input: PricingSettingsInput): Promise<void> {
  const values = pricingSettingsInputSchema.parse(input);
  await db
    .insert(pricingSettings)
    .values({ exporterId, ...values })
    .onConflictDoUpdate({ target: pricingSettings.exporterId, set: { ...values, updatedAt: new Date() } });
}

export interface ExporterPricing {
  settings: PricingSettings;
  autoSendInBand: boolean;
}

export async function getExporterPricing(db: Db, exporterId: string, portOfLoading: string): Promise<ExporterPricing | null> {
  const [row] = await db.select().from(pricingSettings).where(eq(pricingSettings.exporterId, exporterId));
  if (!row) return null;
  return {
    autoSendInBand: row.autoSendInBand,
    settings: {
      currency: row.currency as Currency,
      printSetupPerColour: row.printSetupPerColour,
      printPerUnitPerColour: row.printPerUnitPerColour,
      samplePrintSetup: row.samplePrintSetup,
      fobChargePerUnit: row.fobChargePerUnit,
      fobMinCharge: row.fobMinCharge,
      courierByRegion: row.courierByRegion as Record<CourierRegion, number>,
      quoteValidityDays: row.quoteValidityDays,
      samplePackPrice: row.samplePackPrice,
      portOfLoading,
      discount: {
        autoMaxBps: row.discountAutoMaxBps,
        approvalMaxBps: row.discountApprovalMaxBps,
        allowSampleDiscount: row.discountAllowSamples,
      },
    },
  };
}
