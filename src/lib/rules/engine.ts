import { applyBasisPointsHalfUp, formatMoney, isCurrency } from "@/lib/money";

/**
 * Sales rules engine (PRD section 6). Plain, deterministic code with no AI in
 * it: given a proposed cart or quote and the customer, it prices every line
 * from catalogue facts and says whether the deal is allowed, needs the
 * seller's approval, or is refused, with reasons.
 *
 * The assistant may only propose; every price shown, quoted or charged comes
 * from `evaluateDeal`. The same check runs when the assistant proposes, when
 * the seller approves, and right before payment is requested. All money is
 * integer minor units.
 */

export interface SalesPolicyRules {
  currency: string;
  /** Largest discount the assistant may apply on its own, in basis points (500 = 5%). */
  maxAutoDiscountBps: number;
  /** Largest discount the seller may approve, in basis points. */
  maxApprovalDiscountBps: number;
  /** Bulk pricing starts at this many pieces. */
  minBulkQty: number;
  customOrdersNeedApproval: boolean;
  specialPriceNeedsApproval: boolean;
  /** Discounts for repeat and wholesale buyers are drafts for the seller, never final. */
  repeatBuyerDraftOnly: boolean;
  /** Door-to-door shipping days, added to the lead time for delivery estimates. */
  transitDays: number;
}

export interface DealProduct {
  productId: string;
  version: number;
  sku: string;
  name: string;
  currency: string;
  price: number;
  minPrice: number | null;
  madeToOrder: boolean;
  leadTimeDays: number;
  active: boolean;
}

export interface DealVariant {
  id: string;
  sku: string;
  size: string;
  colour: string;
  stock: number;
}

export interface DealLineInput {
  product: DealProduct;
  variant: DealVariant;
  quantity: number;
  /** Discount on this line in basis points (500 = 5%). */
  discountBps?: number;
}

export interface DealInput {
  lines: DealLineInput[];
  customerType: "new" | "repeat" | "wholesale" | null;
  /** ISO 3166-1 alpha-2 destination, if known. */
  destinationCountry?: string | null;
  countriesServed: string[];
  /** YYYY-MM-DD the buyer needs it by, if known. */
  neededBy?: string | null;
  /** YYYY-MM-DD today in UTC; passed in so results are reproducible. */
  today: string;
  /** The buyer asked for customisation (colour, fit, design changes). */
  custom?: boolean;
  /** The buyer asked for a lower price without a specific discount. */
  specialPrice?: boolean;
  /** The buyer asked for bulk pricing. */
  bulkRequest?: boolean;
  /** The seller has approved this exact deal (quote approval). */
  sellerApproved?: boolean;
}

export type RuleOutcome = "allowed" | "needs_approval" | "refused";

/** Reason codes in evaluation order: stock, destination, minimum price, MOQ, discount, then other approvals. */
export const RULE_ORDER = [
  "empty",
  "quantity_invalid",
  "discount_invalid",
  "currency_mismatch",
  "inactive",
  "out_of_stock",
  "insufficient_stock",
  "destination_unsupported",
  "below_min_price",
  "bulk_below_moq",
  "bulk_needs_approval",
  "discount_above_max",
  "discount_needs_approval",
  "special_price",
  "repeat_buyer_draft_only",
  "custom_order",
  "late_delivery",
] as const;

export type RuleCode = (typeof RULE_ORDER)[number];

export interface RuleReason {
  code: RuleCode;
  outcome: RuleOutcome | "warning";
  message: string;
  sku?: string;
}

export interface PricedLine {
  productId: string;
  productVersion: number;
  variantId: string;
  sku: string;
  name: string;
  size: string;
  colour: string;
  quantity: number;
  unitPrice: number;
  discountBps: number;
  gross: number;
  discount: number;
  lineTotal: number;
}

export interface DealDecision {
  outcome: RuleOutcome;
  /** Every rule that fired, in evaluation order. */
  reasons: RuleReason[];
  /** The reason that decided the outcome: the first refusal, else the first approval needed. */
  primaryReason: RuleReason | null;
  /** True when the conversation should go to the seller (e.g. unsupported destination). */
  handoff: boolean;
  lines: PricedLine[];
  currency: string;
  subtotal: number;
  discountTotal: number;
  total: number;
  /** Longest lead time plus transit, in days. */
  estimatedDeliveryDays: number;
  /** YYYY-MM-DD estimated arrival. */
  estimatedArrival: string;
}

export const MAX_QUANTITY = 1000;
export const MAX_DISCOUNT_BPS = 9000;

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const money = (minor: number, currency: string) => (isCurrency(currency) ? formatMoney(minor, currency) : `${currency} ${(minor / 100).toFixed(2)}`);
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
const variantLabel = (product: DealProduct, variant: DealVariant) => `${product.name} in ${variant.size}, ${variant.colour}`;

export function evaluateDeal(policy: SalesPolicyRules, input: DealInput): DealDecision {
  const reasons: RuleReason[] = [];
  const add = (outcome: RuleReason["outcome"], code: RuleCode, message: string, sku?: string) => reasons.push({ code, outcome, message, sku });
  let handoff = false;

  if (input.lines.length === 0) add("refused", "empty", "There is nothing in the cart.");

  // Stock, currency and per-line pricing.
  const lines: PricedLine[] = [];
  for (const { product, variant, quantity, discountBps = 0 } of input.lines) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      add("refused", "quantity_invalid", `Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`, variant.sku);
      continue;
    }
    if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > MAX_DISCOUNT_BPS) {
      add("refused", "discount_invalid", `Discount must be between 0% and ${pct(MAX_DISCOUNT_BPS)}.`, variant.sku);
      continue;
    }
    if (product.currency !== policy.currency) add("refused", "currency_mismatch", `${product.name} is priced in ${product.currency}; this shop sells in ${policy.currency}.`, variant.sku);
    if (!product.active) add("refused", "inactive", `${product.name} is no longer available.`, variant.sku);
    else if (!product.madeToOrder) {
      if (variant.stock <= 0) add("refused", "out_of_stock", `${variantLabel(product, variant)} is out of stock.`, variant.sku);
      else if (variant.stock < quantity) add("refused", "insufficient_stock", `Only ${variant.stock} of ${variantLabel(product, variant)} in stock.`, variant.sku);
    }

    const gross = product.price * quantity;
    const discount = applyBasisPointsHalfUp(gross, discountBps);
    const lineTotal = gross - discount;
    const minPrice = product.minPrice ?? product.price;
    if (lineTotal < minPrice * quantity) {
      add("refused", "below_min_price", `${product.name} cannot go below ${money(minPrice, product.currency)} per piece.`, variant.sku);
    }
    lines.push({
      productId: product.productId,
      productVersion: product.version,
      variantId: variant.id,
      sku: variant.sku,
      name: product.name,
      size: variant.size,
      colour: variant.colour,
      quantity,
      unitPrice: product.price,
      discountBps,
      gross,
      discount,
      lineTotal,
    });
  }

  // Destination: the seller decides whether to ship somewhere new.
  const destination = input.destinationCountry?.toUpperCase();
  if (destination && !input.countriesServed.includes(destination)) {
    add("needs_approval", "destination_unsupported", `We don't ship to ${destination} yet, so the seller will follow up.`);
    handoff = true;
  }

  // MOQ and discounts.
  const pieces = lines.reduce((s, l) => s + l.quantity, 0);
  const isBulk = pieces >= policy.minBulkQty;
  const maxDiscount = lines.reduce((m, l) => Math.max(m, l.discountBps), 0);
  if (input.bulkRequest) {
    if (isBulk) add("needs_approval", "bulk_needs_approval", `Bulk orders of ${policy.minBulkQty} or more pieces are confirmed by the seller.`);
    else add("refused", "bulk_below_moq", `Bulk pricing starts at ${policy.minBulkQty} pieces.`);
  }
  if (maxDiscount > policy.maxApprovalDiscountBps) {
    add("refused", "discount_above_max", `A ${pct(maxDiscount)} discount is more than the shop allows.`);
  } else if (maxDiscount > policy.maxAutoDiscountBps && !(input.bulkRequest && isBulk)) {
    add("needs_approval", "discount_needs_approval", `A ${pct(maxDiscount)} discount needs the seller's approval.`);
  }

  // Other approvals.
  if (input.specialPrice && policy.specialPriceNeedsApproval) add("needs_approval", "special_price", "Special prices are confirmed by the seller.");
  if (maxDiscount > 0 && policy.repeatBuyerDraftOnly && (input.customerType === "repeat" || input.customerType === "wholesale")) {
    add("needs_approval", "repeat_buyer_draft_only", "Offers for returning customers are prepared as a draft for the seller.");
  }
  if (input.custom && policy.customOrdersNeedApproval) add("needs_approval", "custom_order", "Custom orders are confirmed by the seller.");

  // Delivery estimate.
  const longestLead = input.lines.reduce((m, l) => Math.max(m, l.product.leadTimeDays), 0);
  const estimatedDeliveryDays = longestLead + policy.transitDays;
  const estimatedArrival = addDays(input.today, estimatedDeliveryDays);
  if (input.neededBy && estimatedArrival > input.neededBy) {
    add("warning", "late_delivery", `Estimated arrival is ${estimatedArrival}, after the ${input.neededBy} needed date.`);
  }

  reasons.sort((a, b) => RULE_ORDER.indexOf(a.code) - RULE_ORDER.indexOf(b.code));
  const firstRefusal = reasons.find((r) => r.outcome === "refused");
  const firstApproval = reasons.find((r) => r.outcome === "needs_approval");
  const outcome: RuleOutcome = firstRefusal ? "refused" : firstApproval && !input.sellerApproved ? "needs_approval" : "allowed";
  const subtotal = lines.reduce((s, l) => s + l.gross, 0);
  const discountTotal = lines.reduce((s, l) => s + l.discount, 0);

  return {
    outcome,
    reasons,
    primaryReason: firstRefusal ?? (outcome === "needs_approval" ? firstApproval! : null),
    handoff,
    lines,
    currency: policy.currency,
    subtotal,
    discountTotal,
    total: subtotal - discountTotal,
    estimatedDeliveryDays,
    estimatedArrival,
  };
}
