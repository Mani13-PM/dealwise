import { describe, expect, it } from "vitest";
import {
  applyBasisPointsHalfUp,
  assertMinor,
  currencyExponent,
  formatMoney,
  isCurrency,
  mulMinor,
  sumMinor,
  minorToDecimalString,
  MoneyError,
  parseDecimalToMinor,
} from "./index";

describe("parseDecimalToMinor", () => {
  it.each([
    ["2.20", 220],
    ["1.95", 195],
    ["0.25", 25],
    ["40", 4000],
    ["0.1", 10],
    ["1190.00", 119000],
    [" 3.00 ", 300],
    ["0", 0],
  ])("parses %s", (input, expected) => {
    expect(parseDecimalToMinor(input, "EUR")).toBe(expected);
  });

  it.each(["-1", "1,190.00", "1e3", "2.205", "", "abc", "1.", ".5", "€2"])("rejects %s", (input) => {
    expect(() => parseDecimalToMinor(input, "EUR")).toThrow(MoneyError);
  });
});

describe("formatting", () => {
  it("round-trips decimal strings", () => {
    expect(minorToDecimalString(119000, "EUR")).toBe("1190.00");
    expect(minorToDecimalString(5, "EUR")).toBe("0.05");
    expect(minorToDecimalString(-3570, "EUR")).toBe("-35.70");
  });

  it("formats for display", () => {
    expect(formatMoney(119000, "EUR")).toBe("€1,190.00");
    expect(formatMoney(150000, "INR")).toBe("₹1,500.00");
  });
});

describe("applyBasisPointsHalfUp", () => {
  it("computes 3% of €1,190.00", () => {
    expect(applyBasisPointsHalfUp(119000, 300)).toBe(3570);
  });

  it("rounds half up", () => {
    expect(applyBasisPointsHalfUp(50, 100)).toBe(1); // 0.5 -> 1
    expect(applyBasisPointsHalfUp(49, 100)).toBe(0); // 0.49 -> 0
    expect(applyBasisPointsHalfUp(150, 100)).toBe(2); // 1.5 -> 2
  });

  it("rejects negative input", () => {
    expect(() => applyBasisPointsHalfUp(-1, 100)).toThrow(MoneyError);
    expect(() => applyBasisPointsHalfUp(100, -1)).toThrow(MoneyError);
  });

  it("rejects fractional basis points and an intermediate past the safe-integer limit", () => {
    expect(() => applyBasisPointsHalfUp(100, 2.5)).toThrow(MoneyError);
    expect(() => applyBasisPointsHalfUp(Number.MAX_SAFE_INTEGER, 10_000)).toThrow(MoneyError);
  });
});

describe("checked arithmetic", () => {
  it("accepts only safe integers of minor units", () => {
    expect(assertMinor(0)).toBe(0);
    expect(assertMinor(-250)).toBe(-250);
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => assertMinor(bad)).toThrow(MoneyError);
    }
  });

  it("multiplies and sums without floating point drift", () => {
    expect(mulMinor(1999, 3)).toBe(5997);
    expect(sumMinor([1999, 1, 0])).toBe(2000);
    expect(sumMinor([])).toBe(0);
  });

  it("refuses fractional counts, fractional addends and overflowing results", () => {
    expect(() => mulMinor(1999, 1.5)).toThrow(MoneyError);
    expect(() => mulMinor(Number.MAX_SAFE_INTEGER, 2)).toThrow(MoneyError);
    expect(() => sumMinor([100, 0.5])).toThrow(MoneyError);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow(MoneyError);
  });
});

describe("currencies", () => {
  it("knows the supported currencies and their exponents", () => {
    expect(isCurrency("USD")).toBe(true);
    expect(isCurrency("usd")).toBe(false);
    expect(isCurrency("JPY")).toBe(false);
    expect(currencyExponent("USD")).toBe(2);
  });

  it("refuses more decimal places than the currency allows", () => {
    expect(() => parseDecimalToMinor("1.999", "USD")).toThrow(/more than 2 decimal places/);
  });
});
