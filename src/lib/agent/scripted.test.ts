import { describe, expect, it } from "vitest";
import { budgetIn } from "./scripted";

/**
 * How scripted mode reads a budget. A buyer answering "What's your budget per
 * outfit, in US dollars?" with a plain "200" used to be ignored, so the
 * assistant asked the same question forever (found on the deployed demo,
 * 10 Dec 2026).
 */
describe("scripted budget reading", () => {
  it.each([
    ["under $250 please", 250],
    ["around 300", 300],
    ["$200", 200],
    ["150 usd", 150],
    ["200 dollars", 200],
    ["200 US dollars", 200],
    ["USD 200", 200],
    ["US$300", 300],
    ["250$", 250],
    ["$1,000", 1000],
    ["100-200 dollars", 200],
    ["between 100 and 200 usd", 200],
  ])("understands %j anywhere in a message as %i", (text, expected) => {
    expect(budgetIn(text)).toBe(expected);
  });

  it.each(["200", "100-200", "size 10", "I need 20 pieces", "for the 25th", "hello"])("does not take %j as a budget unprompted", (text) => {
    expect(budgetIn(text)).toBeUndefined();
  });

  it.each([
    ["200", 200],
    ["200.", 200],
    [" 150 ", 150],
    ["100 - 200", 200],
    ["100 to 200", 200],
    ["1,500", 1500],
    ["about 150", 150],
  ])("right after asking for the budget, takes a bare %j as %i", (text, expected) => {
    expect(budgetIn(text, { expectingBudget: true })).toBe(expected);
  });

  it.each(["5", "M", "size 10", "20 pieces", "not sure", "200 or 300 maybe later"])("still ignores %j after asking for the budget", (text) => {
    expect(budgetIn(text, { expectingBudget: true })).toBeUndefined();
  });
});
