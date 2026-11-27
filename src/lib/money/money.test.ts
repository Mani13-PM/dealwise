import { describe, expect, it } from "vitest";
import {
  applyBasisPointsHalfUp,
  formatMoney,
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
  });
});
