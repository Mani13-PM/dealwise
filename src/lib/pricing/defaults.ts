import type { PricingSettings } from "./types";

/** Meera Textiles' demo pricing settings from the product spec (EUR minor units). */
export const MEERA_PRICING_SETTINGS: PricingSettings = {
  currency: "EUR",
  printSetupPerColour: 4000,
  printPerUnitPerColour: 25,
  samplePrintSetup: 500,
  fobChargePerUnit: 10,
  fobMinCharge: 5000,
  courierByRegion: { EU: 2500, UK: 2500, US: 3000, MIDDLE_EAST: 2200, REST_OF_WORLD: 3500 },
  quoteValidityDays: 30,
  samplePackPrice: 3000,
  portOfLoading: "Chennai",
  discount: { autoMaxBps: 500, approvalMaxBps: 1200, allowSampleDiscount: false },
};
