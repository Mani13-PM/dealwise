/**
 * Text matching shared by product search and the seller's search words
 * (DW-03, DW-19): lower-case ASCII words, without accents or stop words,
 * with simple plurals and a few built-in spellings folded together.
 */

const STOPWORDS = new Set(
  "a an and any are around at be below budget can cheap colour color do does dress dresses for from have i im in is it looking me my need of on or outfit outfits please show size some something than that the to under up want wear with you your".split(" "),
);

/** A few spellings buyers use for the same garment. Sellers add more as search words (DW-19). */
const SPELLINGS: Record<string, string> = { sari: "saree", kurti: "kurta", lengha: "lehenga", lehnga: "lehenga", ghagra: "lehenga", gharara: "sharara" };

/** Broad colour words mapped to the shades in a boutique catalogue. */
export const COLOUR_FAMILIES: Record<string, string[]> = {
  pink: ["pink", "blush", "rose"],
  red: ["red", "ruby", "maroon", "wine"],
  blue: ["blue", "navy", "teal"],
  green: ["green", "emerald", "mint", "sage", "teal"],
  purple: ["purple", "lavender", "lilac"],
  yellow: ["yellow", "mustard"],
  orange: ["orange", "peach"],
  white: ["white", "ivory", "cream"],
  gold: ["gold", "champagne"],
  black: ["black"],
};

export function normalise(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/co-ord/g, "coord")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Singular, with built-in spellings folded: "ghararas" → "sharara", "sarees" → "saree". */
export function stem(word: string): string {
  if (SPELLINGS[word]) return SPELLINGS[word];
  const single = word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
  return SPELLINGS[single] ?? single;
}

export function words(value: string): string[] {
  const n = normalise(value);
  return n ? n.split(" ").map(stem) : [];
}

export function searchTokens(q: string | undefined): string[] {
  if (!q) return [];
  return [...new Set(normalise(q).split(" ").filter((w) => w && !STOPWORDS.has(w) && !/^\d+$/.test(w)).map(stem))];
}

/** True when a catalogue colour (e.g. "Dusty Pink") satisfies a requested colour (e.g. "pink"). */
export function colourMatches(catalogueColour: string, requested: string): boolean {
  const have = words(catalogueColour);
  const wanted = words(requested);
  if (wanted.length === 0) return true;
  if (wanted.every((w) => have.includes(w))) return true;
  if (wanted.length === 1) {
    const family = COLOUR_FAMILIES[wanted[0]];
    if (family) return have.some((w) => family.includes(w));
  }
  return false;
}
