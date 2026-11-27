import { assertMinor, mulMinor, sumMinor } from "@/lib/money";
import { courierRegionFor, type CourierRegion } from "./regions";
import type {
  BulkInput,
  PriceTier,
  PricingError,
  PricingProduct,
  PricingSettings,
  QuoteLine,
  Result,
  SampleInput,
} from "./types";

/**
 * Deterministic, integer-only pricing. Same input always returns the same
 * output. No I/O, no clock, no floats.
 */

function fail<T>(code: PricingError["code"], message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

function isWholePositive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** The tier with the highest minQty not above `quantity`. */
export function selectTier(tiers: readonly PriceTier[], quantity: number): PriceTier | null {
  let chosen: PriceTier | null = null;
  for (const tier of tiers) {
    if (tier.minQty <= quantity && (chosen === null || tier.minQty > chosen.minQty)) {
      chosen = tier;
    }
  }
  return chosen;
}

export interface BulkQuote {
  lines: QuoteLine[];
  goodsAmount: number;
  total: number;
  tier: PriceTier;
}

export function priceBulk(product: PricingProduct, settings: PricingSettings, input: BulkInput): Result<BulkQuote> {
  if (product.currency !== settings.currency) {
    return fail("currency_mismatch", `Product ${product.sku} is in ${product.currency}, settings are in ${settings.currency}`);
  }
  if (!isWholePositive(input.quantity)) {
    return fail("invalid_quantity", "Quantity must be a whole number above zero");
  }
  if (!Number.isSafeInteger(input.colourCount) || input.colourCount < 0 || input.colourCount > 8) {
    return fail("invalid_colour_count", "Colour count must be a whole number from 0 to 8");
  }
  if (input.quantity < product.moq) {
    return fail("below_moq", `Quantity ${input.quantity} is below the ${product.sku} minimum order of ${product.moq}`);
  }
  const tier = selectTier(product.tiers, input.quantity);
  if (!tier) {
    return fail("no_tier", `No price tier covers ${input.quantity} pieces of ${product.sku}`);
  }

  const qty = input.quantity;
  const colours = input.colourCount;
  const lines: QuoteLine[] = [];

  const goodsAmount = mulMinor(tier.unitPrice, qty);
  lines.push({
    section: "bulk",
    kind: "goods",
    description: `${product.name} (${product.sku}), ${tier.minQty}+ tier, ex-works`,
    qty,
    unitAmount: tier.unitPrice,
    amount: goodsAmount,
  });

  if (colours > 0) {
    const perUnit = mulMinor(settings.printPerUnitPerColour, colours);
    lines.push({
      section: "bulk",
      kind: "print_per_unit",
      description: `Printing, ${colours} colour${colours > 1 ? "s" : ""}`,
      qty,
      unitAmount: perUnit,
      amount: mulMinor(perUnit, qty),
    });
    lines.push({
      section: "bulk",
      kind: "print_setup",
      description: "Print setup per colour",
      qty: colours,
      unitAmount: settings.printSetupPerColour,
      amount: mulMinor(settings.printSetupPerColour, colours),
    });
  }

  if (input.incoterm === "FOB") {
    const fob = Math.max(mulMinor(settings.fobChargePerUnit, qty), settings.fobMinCharge);
    lines.push({
      section: "bulk",
      kind: "fob_charge",
      description: `FOB ${settings.portOfLoading} charge`,
      qty: 1,
      unitAmount: fob,
      amount: fob,
    });
  }

  return { ok: true, value: { lines, goodsAmount, total: sumMinor(lines.map((l) => l.amount)), tier } };
}

export interface SampleQuote {
  lines: QuoteLine[];
  total: number;
  region: CourierRegion;
}

export function priceSamples(product: PricingProduct, settings: PricingSettings, input: SampleInput): Result<SampleQuote> {
  if (product.currency !== settings.currency) {
    return fail("currency_mismatch", `Product ${product.sku} is in ${product.currency}, settings are in ${settings.currency}`);
  }
  if (!isWholePositive(input.quantity)) {
    return fail("invalid_quantity", "Sample quantity must be a whole number above zero");
  }
  const region = courierRegionFor(input.buyerCountry);
  const lines: QuoteLine[] = [
    {
      section: "sample",
      kind: "sample_goods",
      description: `${input.printed ? "Printed" : "Plain"} samples: ${product.name} (${product.sku})`,
      qty: input.quantity,
      unitAmount: product.sampleUnitPrice,
      amount: mulMinor(product.sampleUnitPrice, input.quantity),
    },
  ];
  if (input.printed) {
    lines.push({
      section: "sample",
      kind: "sample_print_setup",
      description: "Sample print setup",
      qty: 1,
      unitAmount: settings.samplePrintSetup,
      amount: settings.samplePrintSetup,
    });
  }
  const courier = assertMinor(settings.courierByRegion[region], `courier for ${region}`);
  lines.push({ section: "sample", kind: "courier", description: `Courier (${region.replace("_", " ").toLowerCase()})`, qty: 1, unitAmount: courier, amount: courier });
  return { ok: true, value: { lines, total: sumMinor(lines.map((l) => l.amount)), region } };
}
