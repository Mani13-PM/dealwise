import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { adapterFromEnv, DEFAULT_GRAPH_VERSION, metaAdapter, parseInbound, verifySignature, whatsappConfigFromEnv, whatsappMode } from "./index";

describe("WhatsApp mode and configuration", () => {
  it("is mock unless WHATSAPP_MODE is exactly meta, so mock mode is explicit and never a silent fallback", () => {
    expect(whatsappMode({})).toBe("mock");
    expect(whatsappMode({ WHATSAPP_MODE: "mock" })).toBe("mock");
    expect(whatsappMode({ WHATSAPP_MODE: "Meta" })).toBe("mock");
    expect(whatsappMode({ WHATSAPP_MODE: " meta " })).toBe("meta");
  });

  it("mock mode shares one process-wide outbox; meta mode refuses to start without its token and phone number id", () => {
    const a = adapterFromEnv({});
    expect(a.mode).toBe("mock");
    expect(adapterFromEnv({ WHATSAPP_MODE: "mock" })).toBe(a);
    expect(() => adapterFromEnv({ WHATSAPP_MODE: "meta", WHATSAPP_PHONE_NUMBER_ID: "1" })).toThrow(/WHATSAPP_ACCESS_TOKEN/);
    expect(() => adapterFromEnv({ WHATSAPP_MODE: "meta", WHATSAPP_ACCESS_TOKEN: "t" })).toThrow(/WHATSAPP_PHONE_NUMBER_ID/);
    expect(adapterFromEnv({ WHATSAPP_MODE: "meta", WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" }).mode).toBe("meta");
  });

  it("uses Graph v26.0 unless WHATSAPP_GRAPH_VERSION says otherwise", async () => {
    expect(DEFAULT_GRAPH_VERSION).toBe("v26.0");
    const urls: string[] = [];
    const fetch = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    await metaAdapter({ accessToken: "t", phoneNumberId: "123", graphVersion: DEFAULT_GRAPH_VERSION, fetch }).sendText("+12015550100", "hi");
    expect(urls).toEqual(["https://graph.facebook.com/v26.0/123/messages"]);
  });

  it("trims configuration and leaves missing values empty, which the signature check refuses", () => {
    const config = whatsappConfigFromEnv({ WHATSAPP_APP_SECRET: " s ", WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_PHONE_NUMBER_ID: " 1 " });
    expect(config).toEqual({ appSecret: "s", verifyToken: "v", phoneNumberId: "1" });
    const empty = whatsappConfigFromEnv({});
    const body = "{}";
    const signed = `sha256=${createHmac("sha256", "").update(body).digest("hex")}`;
    expect(verifySignature(body, signed, empty.appSecret)).toBe(false);
  });
});

describe("WhatsApp payload parsing (untrusted input)", () => {
  const value = (messages: unknown[], phoneNumberId = "1") => ({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: "12015550100", profile: { name: "  Test Buyer  " } }], messages } }] }],
  });

  it("skips malformed messages and odd types, and never trusts a type name as text", () => {
    const parsed = parseInbound(
      value([
        null,
        { from: "12015550100", type: "text" },
        { from: "12015550100", id: "x".repeat(201), type: "text", text: { body: "too long id" } },
        { from: "12015550100", id: "wamid.1", type: "<script>", text: { body: "" } },
        { from: "12015550100", id: "wamid.2", type: "button", button: { text: "Yes please" } },
      ]),
      "1",
    );
    expect(parsed.map((m) => [m.id, m.type, m.text, m.readable, m.profileName])).toEqual([
      ["wamid.1", "unknown", "[unknown message]", false, "Test Buyer"],
      ["wamid.2", "button", "Yes please", true, "Test Buyer"],
    ]);
  });

  it("ignores payloads that aren't objects or are for another number", () => {
    expect(parseInbound(null, "1")).toEqual([]);
    expect(parseInbound("text", "1")).toEqual([]);
    expect(parseInbound(value([{ from: "1", id: "w", type: "text", text: { body: "hi" } }], "2"), "1")).toEqual([]);
  });
});
