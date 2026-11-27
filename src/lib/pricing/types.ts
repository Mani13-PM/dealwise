import type { Currency } from "@/lib/money";
import type { CourierRegion } from "./regions";

export type Incoterm = "FOB" | "EXW";

export interface PriceTier {
  /** Minimum quantity (inclusive) at which this tier applies. */
  minQty: number;
  /** Ex-works unit price in minor units. */
  unitPrice: number;
}

/** The product fields pricing needs, taken from an immutable catalogue snapshot. */
export interface PricingProduct {
  sku: string;
  name: string;
  currency: Currency;
  moq: number;
  sampleUnitPrice: number;
  /** Lowest goods unit price a discount may reach, in minor units. */
  floorUnitPrice: number | null;
  tiers: readonly PriceTier[];
}

export interface DiscountPolicy {
  /** Discounts up to and including this many basis points apply automatically. */
  autoMaxBps: number;
  /** Discounts above auto and up to this many basis points need exporter approval. */
  approvalMaxBps: number;
  /** Whether sample totals may be discounted. */
  allowSampleDiscount: boolean;
}

export interface PricingSettings {
  currency: Currency;
  printSetupPerColour: number;
  printPerUnitPerColour: number;
  samplePrintSetup: number;
  fobChargePerUnit: number;
  fobMinCharge: number;
  courierByRegion: Record<CourierRegion, number>;
  quoteValidityDays: number;
  samplePackPrice: number;
  portOfLoading: string;
  discount: DiscountPolicy;
}

export interface BulkInput {
  quantity: number;
  /** 0 means plain (no print). */
  colourCount: number;
  incoterm: Incoterm;
}

export interface SampleInput {
  quantity: number;
  printed: boolean;
  /** ISO 3166-1 alpha-2 buyer country. */
  buyerCountry: string;
}

export type LineKind =
  | "goods"
  | "print_per_unit"
  | "print_setup"
  | "fob_charge"
  | "discount"
  | "sample_goods"
  | "sample_print_setup"
  | "courier";

export interface QuoteLine {
  section: "bulk" | "sample";
  kind: LineKind;
  description: string;
  qty: number;
  /** Minor units; negative for discounts. */
  unitAmount: number;
  /** Minor units; negative for discounts. */
  amount: number;
}

export type PricingErrorCode =
  | "invalid_quantity"
  | "below_moq"
  | "no_tier"
  | "invalid_colour_count"
  | "currency_mismatch"
  | "invalid_discount";

export interface PricingError {
  code: PricingErrorCode;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: PricingError };
