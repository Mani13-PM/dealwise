import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { sniffImageType } from "@/lib/pim";
import { colourHex, productIllustration } from "./images";

const svgText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const CATEGORIES = ["Lehenga", "Anarkali", "Saree", "Kurta Set", "Sharara Set", "Dupatta", "Jacket", "Gown"];

describe("DW-18 product illustrations (G23)", () => {
  it("draws a different garment for each category, with a lehenga as the fallback", () => {
    const drawn = CATEGORIES.map((category) => svgText(productIllustration({ name: "Test", category, colour: "Ruby", seed: "same" })));
    expect(new Set(drawn).size).toBe(CATEGORIES.length);
    const fallback = svgText(productIllustration({ name: "Test", category: "Something new", colour: "Ruby", seed: "same" }));
    expect(fallback).toBe(drawn[0]);
    // Co-ord sets share the kurta drawing.
    expect(svgText(productIllustration({ name: "Test", category: "Co-ord Set", colour: "Ruby", seed: "same" }))).toBe(drawn[3]);
  });

  it("contains no script, link, external reference or text, and escapes the product name", () => {
    const svg = svgText(productIllustration({ name: `Rani "<script>alert('x')</script>" & co`, category: "Saree", colour: "Rani Pink" }));
    expect(svg).not.toMatch(/<script|<text|<image|<foreignObject|href=|on[a-z]+=/i);
    expect(svg.match(/https?:\/\//g)).toEqual(["http://"]); // only the SVG namespace
    expect(svg).toContain('aria-label="Rani &#34;&#60;script&#62;alert(&#39;x&#39;)&#60;/script&#62;&#34; &#38; co in Rani Pink"');
  });

  it("uses the product's colours, ignoring case and spaces, with a neutral fallback", () => {
    expect(colourHex("Emerald")).toBe("#1f7a5a");
    expect(colourHex("  rose GOLD ")).toBe("#e0a99a");
    expect(colourHex("Not a colour")).toBe("#c7b8a6");
    const svg = svgText(productIllustration({ name: "Test", category: "Saree", colour: "Emerald", accent: "Gold" }));
    expect(svg).toContain('fill="#1f7a5a"');
    expect(svg).toContain('fill="#d8b45a"');
  });

  it("is deterministic per SKU and varies the background between SKUs", () => {
    const draw = (seed: string) => svgText(productIllustration({ name: "Test", category: "Lehenga", colour: "Ruby", seed }));
    expect(draw("LG-102")).toBe(draw("LG-102"));
    const patterns = new Set(Array.from({ length: 20 }, (_, i) => draw(`SKU-${i}`).match(/<pattern[^>]*>(.*?)<\/pattern>/)?.[1]));
    expect(patterns.size).toBe(4);
  });

  it("keeps a 4:5 shape at any width and renders to a valid PNG for every category", () => {
    for (const category of CATEGORIES) {
      const svg = productIllustration({ name: "Test", category, colour: "Navy", width: 800 });
      expect(svgText(svg)).toContain('width="800" height="1000"');
      const png = new Resvg(Buffer.from(svg), { font: { loadSystemFonts: false } }).render();
      expect([png.width, png.height], category).toEqual([800, 1000]);
      expect(sniffImageType(new Uint8Array(png.asPng())), category).toBe("image/png");
    }
    expect(svgText(productIllustration({ name: "Test", category: "Saree", colour: "Navy" }))).toContain('width="400" height="500"');
  });
});
