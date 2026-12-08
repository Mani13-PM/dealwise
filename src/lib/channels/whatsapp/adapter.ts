import { randomUUID } from "node:crypto";
import { maskPhone } from "@/lib/crm";

/**
 * The one place that sends WhatsApp messages. WHATSAPP_MODE=mock keeps sends
 * in an in-memory outbox (tests and demos without Meta); WHATSAPP_MODE=meta
 * calls the Cloud API. Nothing here logs a message body, a full phone number
 * or a token.
 */

export type SendResult = { ok: true; wamid: string } | { ok: false; errorCode: string };

export interface WhatsAppAdapter {
  readonly mode: "mock" | "meta";
  sendText(to: string, body: string): Promise<SendResult>;
  /** An image by public link, with an optional caption (at most 1024 characters). */
  sendImage(to: string, link: string, caption?: string): Promise<SendResult>;
}

export interface OutboxEntry {
  to: string;
  type: "text" | "image";
  body: string;
  link?: string;
  wamid: string;
  at: Date;
}

export interface MockAdapter extends WhatsAppAdapter {
  readonly mode: "mock";
  readonly outbox: OutboxEntry[];
}

/** Records sends instead of making them. `fail` makes every send fail with that error code. */
export function mockAdapter(opts: { fail?: string } = {}): MockAdapter {
  const outbox: OutboxEntry[] = [];
  const record = async (entry: Omit<OutboxEntry, "wamid" | "at">): Promise<SendResult> => {
    if (opts.fail) return { ok: false, errorCode: opts.fail };
    const wamid = `wamid.mock.${randomUUID()}`;
    outbox.push({ ...entry, wamid, at: new Date() });
    return { ok: true, wamid };
  };
  return {
    mode: "mock",
    outbox,
    sendText: (to, body) => record({ to, type: "text", body }),
    sendImage: (to, link, caption = "") => record({ to, type: "image", body: caption, link }),
  };
}

export interface MetaConfig {
  accessToken: string;
  phoneNumberId: string;
  graphVersion: string;
  /** Test hook; defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Test hook; delay before the one retry. */
  retryDelayMs?: number;
}

export const SEND_TIMEOUT_MS = 10_000;

/** Calls the WhatsApp Cloud API: POST /<version>/<phone number id>/messages. */
export function metaAdapter(config: MetaConfig): WhatsAppAdapter {
  const doFetch = config.fetch ?? fetch;
  const url = `https://graph.facebook.com/${encodeURIComponent(config.graphVersion)}/${encodeURIComponent(config.phoneNumberId)}/messages`;

  async function attempt(body: unknown): Promise<SendResult & { retry?: boolean }> {
    try {
      const response = await doFetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const json = (await response.json().catch(() => null)) as { messages?: { id?: string }[]; error?: { code?: number } } | null;
      const wamid = json?.messages?.[0]?.id;
      if (response.ok && typeof wamid === "string") return { ok: true, wamid };
      const code = typeof json?.error?.code === "number" ? `meta_${json.error.code}` : `http_${response.status}`;
      return { ok: false, errorCode: code, retry: response.status === 429 || response.status >= 500 };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return { ok: false, errorCode: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", retry: true };
    }
  }

  async function send(to: string, message: Record<string, unknown>): Promise<SendResult> {
    const body = { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), ...message };
    let result = await attempt(body);
    if (!result.ok && result.retry) {
      await new Promise((r) => setTimeout(r, config.retryDelayMs ?? 1000));
      result = await attempt(body);
    }
    if (!result.ok) console.warn(`[whatsapp] send to ${maskPhone(to)} failed: ${result.errorCode}`);
    return result.ok ? { ok: true, wamid: result.wamid } : { ok: false, errorCode: result.errorCode };
  }

  return {
    mode: "meta",
    sendText: (to, body) => send(to, { type: "text", text: { preview_url: false, body } }),
    sendImage: (to, link, caption) => send(to, { type: "image", image: caption ? { link, caption } : { link } }),
  };
}

const globalForMock = globalThis as unknown as { __whatsappMockAdapter?: MockAdapter };

/** The latest Graph API version on Meta's versions page (released 29 Jul 2026); WHATSAPP_GRAPH_VERSION overrides it. */
export const DEFAULT_GRAPH_VERSION = "v26.0";

/** "meta" only when WHATSAPP_MODE says so; anything else is the visible mock mode. */
export function whatsappMode(env: Record<string, string | undefined> = process.env): "mock" | "meta" {
  return env.WHATSAPP_MODE?.trim() === "meta" ? "meta" : "mock";
}

/**
 * The adapter WHATSAPP_MODE asks for. Mock mode shares one process-wide outbox.
 * Pass `sellerEnv(...)` (DW-15) so keys saved in Settings win.
 */
export function adapterFromEnv(env: Record<string, string | undefined>): WhatsAppAdapter {
  if (whatsappMode(env) === "meta") {
    const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    if (!accessToken || !phoneNumberId) throw new Error("WHATSAPP_MODE=meta needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID");
    return metaAdapter({ accessToken, phoneNumberId, graphVersion: env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION });
  }
  globalForMock.__whatsappMockAdapter ??= mockAdapter();
  return globalForMock.__whatsappMockAdapter;
}
