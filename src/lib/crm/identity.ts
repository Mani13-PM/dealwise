/**
 * Identity helpers for CRM-lite. Customers are matched on a normalised email
 * or E.164 phone number, and phone numbers are shown masked to the last four
 * digits everywhere outside the customer record itself.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(email: string): string | null {
  const value = email.trim().toLowerCase();
  return EMAIL.test(value) && value.length <= 254 ? value : null;
}

/** Strips spaces, punctuation and a "whatsapp:" prefix. Null when not a plausible E.164 number. */
export function normalisePhone(phone: string): string | null {
  const digits = phone.replace(/^whatsapp:/i, "").replace(/[^\d+]/g, "");
  const e164 = digits.startsWith("+") ? digits : `+${digits}`;
  return /^\+[1-9]\d{6,14}$/.test(e164) ? e164 : null;
}

/** Shows only the last 4 digits, e.g. "+•••••••0143". */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  return `+${"•".repeat(Math.max(0, phone.length - 5))}${phone.slice(-4)}`;
}

/** Reserved example domains (RFC 2606 / 6761). */
export function isFictionalEmail(email: string): boolean {
  return /@([a-z0-9-]+\.)*(example|example\.com|example\.org|example\.net)$/i.test(email.trim());
}

/** North American 555-0100…0199 numbers and the UK Ofcom drama range 07700 900000…900999. */
export function isFictionalPhone(phone: string): boolean {
  return /^\+1\d{3}55501\d{2}$/.test(phone) || /^\+447700900\d{3}$/.test(phone);
}
