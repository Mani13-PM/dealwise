/**
 * One-off developer script (DW-18, G23): checks fixtures/catalogue-50.json and
 * draws one PNG illustration per product into fixtures/images/<sku>.png.
 * The output is committed; the app never runs this.
 *
 *   pnpm catalogue:images
 *
 * Any invalid product, duplicate SKU or name, real brand, contact detail or
 * health claim stops the script before anything is written.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { catalogueImagePath, fixtureProblems, loadCatalogueFixture } from "../src/lib/demo/catalogue";
import { productIllustration } from "../src/lib/demo/images";

const MAX_BYTES = 300 * 1024;

function main() {
  const fixture = loadCatalogueFixture();
  const problems = fixtureProblems(fixture);
  if (problems.length) {
    console.error(`Nothing written. Fix the fixture first:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }

  mkdirSync(path.dirname(catalogueImagePath("X")), { recursive: true });
  for (const product of fixture.products) {
    const [colour, accent] = product.colours;
    const svg = productIllustration({ name: product.name, category: product.category, colour: colour ?? "Ivory", accent: accent ?? "gold", seed: product.sku, width: 800 });
    const png = new Resvg(Buffer.from(svg), { font: { loadSystemFonts: false } }).render().asPng();
    if (png.byteLength > MAX_BYTES) throw new Error(`${product.sku}: image is ${png.byteLength} bytes, over ${MAX_BYTES}`);
    writeFileSync(catalogueImagePath(product.sku), png);
  }
  console.log(`Checked ${fixture.products.length} products and wrote ${fixture.products.length} PNG illustrations.`);
}

main();
