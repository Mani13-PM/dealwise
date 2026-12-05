/**
 * Generated product illustrations for the fictional demo catalogue (G23). Each
 * is a simple flat SVG silhouette in the product's colours on a patterned
 * background, so the demo needs no real product photography.
 * scripts/make-catalogue-images.ts renders them to fixtures/images/<sku>.png
 * (PNG, because WhatsApp accepts only JPEG and PNG). Output contains no text,
 * scripts or external references.
 */

const COLOUR_HEX: Record<string, string> = {
  pink: "#f4b6c8",
  lavender: "#c9b6e4",
  ivory: "#f3ead8",
  gold: "#d8b45a",
  emerald: "#1f7a5a",
  "rose gold": "#e0a99a",
  blush: "#f2c9c4",
  navy: "#1f2f5c",
  ruby: "#a3203a",
  lilac: "#c8a2d6",
  sage: "#a9bfa0",
  white: "#f7f7f2",
  mint: "#b8e0cf",
  mustard: "#d9a521",
  peach: "#f6c3a1",
  black: "#26262b",
  champagne: "#ead7b7",
  teal: "#1f7f86",
  "dusty pink": "#d9a3a8",
  custom: "#e7a0c4",
  "any colour": "#e7a0c4",
  marigold: "#f2a02c",
  lemon: "#f3e27a",
  maroon: "#6e1a2b",
  "powder blue": "#b4cde8",
  red: "#c0262d",
  turquoise: "#2fb3b0",
  wine: "#6b1f3a",
  coral: "#f08a74",
  "bottle green": "#1d4d3a",
  silver: "#c4c7cc",
  indigo: "#2e3a7a",
  mauve: "#b78aa6",
  "rani pink": "#d6246e",
  rust: "#b5532a",
  "sky blue": "#9fcbe8",
  plum: "#5e2a55",
  saffron: "#f08a1c",
  cobalt: "#1f4fa8",
};

export function colourHex(name: string): string {
  return COLOUR_HEX[name.trim().toLowerCase()] ?? "#c7b8a6";
}

function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) * (1 + amount));
  const g = clamp(((n >> 8) & 255) * (1 + amount));
  const b = clamp((n & 255) * (1 + amount));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

function silhouette(category: string, fill: string, trim: string): string {
  const dark = shade(fill, -0.25);
  const c = category.toLowerCase();
  const head = `<circle cx="200" cy="70" r="26" fill="#e9d3c0"/><rect x="190" y="92" width="20" height="16" fill="#e9d3c0"/>`;
  if (c.includes("saree")) {
    return `${head}<path d="M150 110 L250 110 L262 190 L138 190 Z" fill="${dark}"/><path d="M138 190 L262 190 L300 470 L100 470 Z" fill="${fill}"/><path d="M250 110 L290 120 L170 470 L130 470 L240 190 Z" fill="${trim}" opacity="0.55"/><path d="M100 455 L300 455 L300 470 L100 470 Z" fill="${trim}"/>`;
  }
  if (c.includes("dupatta")) {
    // A dupatta draped over a hanger.
    return `<path d="M170 70 Q200 40 230 70" stroke="#8a7a6a" stroke-width="6" fill="none"/><path d="M110 90 L290 90 L300 102 L100 102 Z" fill="#8a7a6a"/><path d="M110 100 L180 100 L200 470 L120 470 Z" fill="${fill}"/><path d="M220 100 L290 100 L280 470 L200 470 Z" fill="${dark}"/><path d="M120 452 L200 452 L200 470 L120 470 Z M200 452 L280 452 L280 470 L200 470 Z" fill="${trim}"/><path d="M146 160 l8 8 l-8 8 l-8 -8 Z M150 260 l8 8 l-8 8 l-8 -8 Z M156 360 l8 8 l-8 8 l-8 -8 Z M246 200 l8 8 l-8 8 l-8 -8 Z M242 310 l8 8 l-8 8 l-8 -8 Z" fill="${trim}"/>`;
  }
  if (c.includes("jacket")) {
    // An open-front jacket over a plain under-layer.
    return `${head}<path d="M160 112 L240 112 L246 420 L154 420 Z" fill="#efe6da"/><path d="M146 110 L192 110 L186 430 L132 430 Z M208 110 L254 110 L268 430 L214 430 Z" fill="${fill}"/><path d="M146 110 L112 300 L130 306 L162 150 Z M254 110 L288 300 L270 306 L238 150 Z" fill="${dark}"/><path d="M186 110 L192 110 L186 430 L178 430 Z M208 110 L214 110 L222 430 L214 430 Z M132 418 L186 418 L186 430 L132 430 Z M214 418 L268 418 L268 430 L214 430 Z" fill="${trim}"/><path d="M164 440 L196 440 L194 470 L166 470 Z M204 440 L236 440 L234 470 L206 470 Z" fill="#cdbfae"/>`;
  }
  if (c.includes("kurta") || c.includes("co-ord")) {
    return `${head}<path d="M148 110 L252 110 L270 330 L130 330 Z" fill="${fill}"/><path d="M148 110 L120 230 L136 236 L160 140 Z M252 110 L280 230 L264 236 L240 140 Z" fill="${dark}"/><path d="M150 330 L198 330 L192 470 L156 470 Z M202 330 L250 330 L244 470 L208 470 Z" fill="${dark}"/><path d="M130 318 L270 318 L270 330 L130 330 Z" fill="${trim}"/>`;
  }
  if (c.includes("sharara")) {
    return `${head}<path d="M150 110 L250 110 L262 270 L138 270 Z" fill="${fill}"/><path d="M150 270 L200 270 L196 470 L110 470 Z M200 270 L250 270 L290 470 L204 470 Z" fill="${dark}"/><path d="M138 258 L262 258 L262 270 L138 270 Z" fill="${trim}"/>`;
  }
  if (c.includes("gown")) {
    return `${head}<path d="M155 110 L245 110 L250 210 L150 210 Z" fill="${dark}"/><path d="M150 210 L250 210 L310 470 L90 470 Z" fill="${fill}"/><path d="M150 112 L100 300 L120 300 L170 130 Z M250 112 L300 300 L280 300 L230 130 Z" fill="${fill}" opacity="0.45"/><rect x="150" y="204" width="100" height="12" fill="${trim}"/>`;
  }
  if (c.includes("anarkali")) {
    return `${head}<path d="M152 110 L248 110 L252 190 L148 190 Z" fill="${dark}"/><path d="M148 190 L252 190 L320 470 L80 470 Z" fill="${fill}"/><path d="M152 110 L128 260 L142 264 L166 140 Z M248 110 L272 260 L258 264 L234 140 Z" fill="${dark}"/><path d="M148 182 L252 182 L252 194 L148 194 Z M84 456 L316 456 L320 470 L80 470 Z" fill="${trim}"/>`;
  }
  // Lehenga and default: short blouse, wide skirt, dupatta.
  return `${head}<path d="M156 110 L244 110 L248 170 L152 170 Z" fill="${dark}"/><path d="M146 190 L254 190 L330 470 L70 470 Z" fill="${fill}"/><path d="M244 112 L292 160 L240 470 L214 470 L262 170 Z" fill="${trim}" opacity="0.5"/><path d="M74 452 L326 452 L330 470 L70 470 Z" fill="${trim}"/><path d="M146 184 L254 184 L254 196 L146 196 Z" fill="${trim}"/>`;
}

const PATTERNS = ["dots", "diamonds", "stripes", "paisley"] as const;

/** A light repeating motif behind the figure, picked from the SKU so products differ. */
function backgroundPattern(seed: string, tint: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const kind = PATTERNS[hash % PATTERNS.length];
  const motif =
    kind === "dots"
      ? `<circle cx="10" cy="10" r="3" fill="${tint}"/><circle cx="30" cy="30" r="3" fill="${tint}"/>`
      : kind === "diamonds"
        ? `<path d="M20 4 L28 20 L20 36 L12 20 Z" fill="${tint}"/>`
        : kind === "stripes"
          ? `<rect x="0" y="0" width="8" height="40" fill="${tint}"/>`
          : `<path d="M14 26 C6 18 12 6 22 8 C30 10 30 22 22 24 C18 25 17 21 20 19" fill="none" stroke="${tint}" stroke-width="2"/>`;
  return `<defs><pattern id="bg" width="40" height="40" patternUnits="userSpaceOnUse">${motif}</pattern></defs><rect width="400" height="500" fill="url(#bg)" opacity="0.35"/>`;
}

/**
 * An illustration of one product, as SVG bytes. `colour` fills the garment,
 * `accent` (a colour name) trims it. Drawn on a 400×500 canvas and sized by
 * `width` (default 400; the fixture PNGs use 800 for an 800×1000 image).
 */
export function productIllustration(opts: { name: string; category: string; colour: string; accent?: string; seed?: string; width?: number }): Uint8Array {
  const fill = colourHex(opts.colour);
  const trim = colourHex(opts.accent ?? "gold");
  const width = opts.width ?? 400;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" width="${width}" height="${(width * 5) / 4}" role="img" aria-label="${escapeXml(`${opts.name} in ${opts.colour}`)}"><rect width="400" height="500" fill="#f6f1ea"/>${backgroundPattern(opts.seed ?? opts.name, shade(fill, -0.1))}<rect x="20" y="20" width="360" height="460" rx="18" fill="${shade(fill, 0.75)}" opacity="0.5"/>${silhouette(opts.category, fill, trim)}</svg>`;
  return new TextEncoder().encode(svg);
}
