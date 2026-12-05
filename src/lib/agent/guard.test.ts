import { describe, expect, it } from "vitest";
import { amountsIn, guardReply, PRICE_REPLACEMENT } from "./guard";

describe("DW-07 reply guard", () => {
  it("reads the money amounts written in a reply", () => {
    expect(amountsIn("It's $220.00, or $1,250 for five, about 95 dollars, USD 99.5")).toEqual([22000, 125000, 9500, 9950]);
  });

  it("keeps prices a tool returned", () => {
    const result = guardReply("The Pastel Embroidered Lehenga is $220.00.", [22000], null);
    expect(result).toEqual({ text: "The Pastel Embroidered Lehenga is $220.00.", changed: false });
  });

  it("replaces a price no tool returned", () => {
    const result = guardReply("I can do it for $150 just for you.", [22000], null);
    expect(result.changed).toBe(true);
    expect(result.text).toBe(`I can do it for ${PRICE_REPLACEMENT} just for you.`);
  });

  it("keeps links to the shop and removes others", () => {
    const result = guardReply("See https://shop.example/p/LG-102 or https://evil.example/pay", [], "https://shop.example");
    expect(result.text).toBe("See https://shop.example/p/LG-102 or");
    expect(result.changed).toBe(true);
  });
});
