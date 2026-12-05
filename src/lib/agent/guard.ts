/**
 * Checks the assistant's reply before it is stored (GAPS.md G4). Any money
 * amount in the text must be one that a tool returned this turn, or one the
 * buyer said themselves; anything else is replaced. Links are allowed only to
 * this shop's own site.
 */

const AMOUNT = /(?:US\$|\$|USD\s?)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(?:USD|dollars?)\b/gi;
const LINK = /\bhttps?:\/\/[^\s)<>"']+/gi;

export const PRICE_REPLACEMENT = "the price shown on the card";

function toCents(whole: string, fraction: string | undefined): number {
  const units = Number(whole.replace(/,/g, ""));
  const cents = fraction ? Number(fraction.padEnd(2, "0")) : 0;
  return units * 100 + cents;
}

/** Every money amount written in the text, in cents. */
export function amountsIn(text: string): number[] {
  return [...text.matchAll(AMOUNT)].map((m) => (m[1] !== undefined ? toCents(m[1], m[2]) : toCents(m[3], m[4])));
}

export interface GuardResult {
  text: string;
  /** True when a price or link was taken out. */
  changed: boolean;
}

export function guardReply(text: string, allowedCents: Iterable<number>, appOrigin: string | null): GuardResult {
  const allowed = new Set(allowedCents);
  let changed = false;
  let out = text.replace(AMOUNT, (match, w1: string | undefined, f1: string | undefined, w2: string | undefined, f2: string | undefined) => {
    const cents = w1 !== undefined ? toCents(w1, f1) : toCents(w2!, f2);
    if (allowed.has(cents)) return match;
    changed = true;
    return PRICE_REPLACEMENT;
  });
  out = out.replace(LINK, (url) => {
    try {
      if (appOrigin && new URL(url).origin === appOrigin) return url;
    } catch {
      // not a valid URL: drop it
    }
    changed = true;
    return "";
  });
  return { text: changed ? out.replace(/[ \t]{2,}/g, " ").trim() : out, changed };
}
