/**
 * Money helpers. All amounts are integer minor units (cents, paise) with an
 * ISO 4217 currency code. Nothing in this module uses floating point for money.
 */

export const SUPPORTED_CURRENCIES = ["EUR", "INR", "USD", "GBP"] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

/** Minor-unit exponent per currency (all supported currencies use 2). */
const EXPONENT: Record<Currency, number> = { EUR: 2, INR: 2, USD: 2, GBP: 2 };

export function isCurrency(value: string): value is Currency {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

export function currencyExponent(currency: Currency): number {
  return EXPONENT[currency];
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

/** Throws unless `value` is a safe integer. Use on every computed amount. */
export function assertMinor(value: number, label = "amount"): number {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a safe integer of minor units, got ${value}`);
  }
  return value;
}

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

/**
 * Parses a plain decimal string such as "2.20" or "1190" into minor units
 * using string arithmetic only. Rejects signs, thousands separators,
 * exponents, and more fraction digits than the currency allows.
 */
export function parseDecimalToMinor(input: string, currency: Currency): number {
  const text = input.trim();
  const match = DECIMAL_PATTERN.exec(text);
  if (!match) {
    throw new MoneyError(`"${input}" is not a plain decimal amount (use digits and an optional "." only)`);
  }
  const exponent = EXPONENT[currency];
  const whole = match[1];
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) {
    throw new MoneyError(`"${input}" has more than ${exponent} decimal places for ${currency}`);
  }
  const digits = (whole + fraction.padEnd(exponent, "0")).replace(/^0+(?=\d)/, "");
  const value = Number(digits);
  return assertMinor(value, `"${input}"`);
}

/** Formats minor units as a plain decimal string, e.g. 119000 -> "1190.00". */
export function minorToDecimalString(amount: number, currency: Currency): string {
  assertMinor(amount);
  const exponent = EXPONENT[currency];
  const negative = amount < 0;
  const digits = Math.abs(amount).toString().padStart(exponent + 1, "0");
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  return `${negative ? "-" : ""}${whole}${exponent > 0 ? `.${fraction}` : ""}`;
}

/** Display formatting, e.g. 119000 EUR -> "€1,190.00". Never used for math. */
export function formatMoney(amount: number, currency: Currency, locale = "en-GB"): string {
  const plain = minorToDecimalString(amount, currency);
  const [whole, fraction] = plain.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const symbol = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value ?? currency;
  return `${amount < 0 ? "-" : ""}${symbol}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** amount × count, checked. */
export function mulMinor(amount: number, count: number): number {
  assertMinor(amount);
  assertMinor(count, "count");
  return assertMinor(amount * count, "product");
}

/** Sum of minor amounts, checked. */
export function sumMinor(amounts: readonly number[]): number {
  return assertMinor(amounts.reduce((total, value) => total + assertMinor(value), 0), "sum");
}

/**
 * amount × basisPoints / 10,000, rounded half up (away from zero for the
 * positive amounts used here). Integer-only.
 */
export function applyBasisPointsHalfUp(amount: number, basisPoints: number): number {
  assertMinor(amount);
  assertMinor(basisPoints, "basis points");
  if (amount < 0 || basisPoints < 0) {
    throw new MoneyError("applyBasisPointsHalfUp expects non-negative inputs");
  }
  const numerator = assertMinor(amount * basisPoints, "intermediate");
  const quotient = Math.floor(numerator / 10_000);
  const remainder = numerator - quotient * 10_000;
  return remainder * 2 >= 10_000 ? quotient + 1 : quotient;
}
