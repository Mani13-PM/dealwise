/** Small display helpers shared by the shop pages. */

export function categorySlug(category: string): string {
  return category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function categoryHref(category: string): string {
  return `/c/${categorySlug(category)}`;
}

const COUNTRY_NAMES: Record<string, string> = { US: "the US", GB: "the UK", CA: "Canada", AU: "Australia", IN: "India" };

/** "the US, the UK, Canada and Australia" */
export function countryList(codes: string[]): string {
  const names = codes.map((c) => COUNTRY_NAMES[c] ?? c);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "US, UK, CA, AU" */
export function countryCodes(codes: string[]): string {
  return codes.map((c) => (c === "GB" ? "UK" : c)).join(", ");
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
