/**
 * Reads Meta's webhook payload. Only the fields used here are typed; the
 * payload is untrusted and every field is checked before use.
 */

export interface InboundMessage {
  /** The sender's number as Meta gives it: digits, no "+". */
  from: string;
  /** Meta's message id (wamid), used to skip redeliveries. */
  id: string;
  type: string;
  /** The text to store: the message body, an interactive reply's title, or "[<type> message]". */
  text: string;
  /** True when the message carried text the assistant can read. */
  readable: boolean;
  profileName: string;
}

/** Matches the text stored for a message type the assistant can't read. */
export const UNSUPPORTED_TEXT = /^\[[a-z_]{1,30} message\]$/;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function textOf(m: Record<string, unknown>, type: string): string | null {
  if (type === "text") return str(obj(m.text)?.body);
  if (type === "interactive") {
    const i = obj(m.interactive);
    return str(obj(i?.button_reply)?.title) ?? str(obj(i?.list_reply)?.title);
  }
  if (type === "button") return str(obj(m.button)?.text);
  return null;
}

/** The buyer messages in a webhook for our phone number id. Statuses (sent, delivered, read) are ignored. */
export function parseInbound(payload: unknown, phoneNumberId: string): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const entry of arr(obj(payload)?.entry)) {
    for (const change of arr(obj(entry)?.changes)) {
      const value = obj(obj(change)?.value);
      if (!value || str(obj(value.metadata)?.phone_number_id) !== phoneNumberId) continue;
      const contacts = arr(value.contacts).map(obj);
      for (const raw of arr(value.messages)) {
        const m = obj(raw);
        const from = str(m?.from);
        const id = str(m?.id);
        const type = str(m?.type) ?? "unknown";
        if (!m || !from || !id || id.length > 200) continue;
        const contact = contacts.find((c) => str(c?.wa_id) === from) ?? contacts[0];
        const body = textOf(m, type)?.trim();
        const safeType = /^[a-z_]{1,30}$/.test(type) ? type : "unknown";
        out.push({
          from,
          id,
          type: safeType,
          text: body ? body : `[${safeType} message]`,
          readable: !!body,
          profileName: (str(obj(contact?.profile)?.name) ?? "").trim().slice(0, 120),
        });
      }
    }
  }
  return out;
}
