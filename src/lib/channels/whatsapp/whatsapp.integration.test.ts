import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveAssistantSettings, type ModelClient } from "@/lib/agent";
import { appendMessage, getOrCreateConversation, listMessages, setConversationStatus } from "@/lib/conversations";
import type { DbHandle } from "@/lib/db/client";
import { agentRuns, conversations, customers, messages, products } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { addProductImage, makeMainImage } from "@/lib/pim/images";
import { createTestDb } from "@/test/db";
import { deliver, handleWebhook, metaAdapter, mockAdapter, processWhatsApp, renderForWhatsApp, retryStaleRuns, verifyChallenge, type WhatsAppDeps } from "./index";

const SECRET = "test-app-secret";
const VERIFY = "test-verify-token";
const PHONE_ID = "100000000000001";
const ORIGIN = "https://shop.example";
const PRIYA = "+12015550143";

let handle: DbHandle;
let merchantId: string;
let adapter: ReturnType<typeof mockAdapter>;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
}, 120_000);
afterAll(async () => handle.close());
beforeEach(() => {
  adapter = mockAdapter();
});

function deps(overrides: Partial<WhatsAppDeps> = {}): WhatsAppDeps {
  return {
    db: handle.db,
    merchantId,
    config: { appSecret: SECRET, verifyToken: VERIFY, phoneNumberId: PHONE_ID },
    adapter,
    model: null,
    appOrigin: ORIGIN,
    ...overrides,
  };
}

let wamidCounter = 0;
const wamid = () => `wamid.TEST${++wamidCounter}`;

type TestMessage = { id?: string; type?: string; text?: string; interactive?: unknown; name?: string };

function payload(sender: string, items: TestMessage[]) {
  const from = sender.replace(/^\+/, "");
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550100000", phone_number_id: PHONE_ID },
              contacts: [{ profile: { name: items[0]?.name ?? "Test Buyer" }, wa_id: from }],
              messages: items.map((m) => {
                const type = m.type ?? "text";
                return {
                  from,
                  id: m.id ?? wamid(),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type,
                  ...(type === "text" ? { text: { body: m.text ?? "Hi" } } : {}),
                  ...(type === "interactive" ? { interactive: m.interactive } : {}),
                  ...(type === "image" ? { image: { id: "MEDIA_ID", mime_type: "image/jpeg" } } : {}),
                };
              }),
            },
          },
        ],
      },
    ],
  };
}

const sign = (raw: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

/** Posts a signed webhook and runs the after-response work, as the route does. */
async function post(body: unknown, d = deps()) {
  const raw = JSON.stringify(body);
  const result = await handleWebhook(d, raw, sign(raw));
  await result.afterResponse();
  return result;
}

async function conversationFor(phone: string) {
  const [row] = await handle.db
    .select()
    .from(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.channel, "whatsapp"), eq(conversations.externalId, phone)));
  return row;
}

async function runsFor(conversationId: string) {
  return handle.db.select().from(agentRuns).where(eq(agentRuns.conversationId, conversationId));
}

const failingModel: ModelClient = {
  async turn() {
    throw new Error("model down");
  },
};

describe("DW-13 WhatsApp webhook security", () => {
  it("answers Meta's verification with the challenge only for the right token", () => {
    const ok = verifyChallenge(new URL(`https://x.example/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`), VERIFY);
    expect(ok).toEqual({ status: 200, body: "12345" });
    const wrong = verifyChallenge(new URL("https://x.example/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345"), VERIFY);
    expect(wrong.status).toBe(403);
    const unset = verifyChallenge(new URL("https://x.example/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=&hub.challenge=1"), "");
    expect(unset.status).toBe(403);
  });

  it("rejects a bad or missing signature with 401 and stores nothing", async () => {
    const before = await handle.db.select().from(messages);
    const raw = JSON.stringify(payload("+12015550101", [{ text: "Hello" }]));
    for (const header of [null, "", sign(raw, "wrong-secret"), "sha256=deadbeef", sign(`${raw} `)]) {
      const result = await handleWebhook(deps(), raw, header);
      expect(result.status).toBe(401);
      await result.afterResponse();
    }
    expect(await handle.db.select().from(messages)).toHaveLength(before.length);
    expect(await conversationFor("+12015550101")).toBeUndefined();
    expect(adapter.outbox).toEqual([]);
  });

  it("ignores messages for another phone number id", async () => {
    const body = payload("+12015550102", [{ text: "Hello" }]);
    body.entry[0].changes[0].value.metadata.phone_number_id = "999";
    const result = await post(body);
    expect(result.status).toBe(200);
    expect(await conversationFor("+12015550102")).toBeUndefined();
  });
});

describe("DW-13 WhatsApp inbound messages", () => {
  it("creates one customer and one conversation for a new number, even with two concurrent webhooks", async () => {
    const phone = "+12015550110";
    const a = JSON.stringify(payload(phone.slice(1), [{ text: "Hi there" }]));
    const b = JSON.stringify(payload(phone.slice(1), [{ text: "Are you open?" }]));
    const [ra, rb] = await Promise.all([handleWebhook(deps(), a, sign(a)), handleWebhook(deps(), b, sign(b))]);
    expect([ra.status, rb.status]).toEqual([200, 200]);

    const custs = await handle.db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.phone, phone)));
    expect(custs).toHaveLength(1);
    const convs = await handle.db.select().from(conversations).where(and(eq(conversations.channel, "whatsapp"), eq(conversations.externalId, phone)));
    expect(convs).toHaveLength(1);
    expect(convs[0].customerId).toBe(custs[0].id);
    const stored = await listMessages(handle.db, merchantId, convs[0].id);
    expect(stored.filter((m) => m.role === "buyer").map((m) => m.text).sort()).toEqual(["Are you open?", "Hi there"]);
  });

  it("welcomes the known demo number by name", async () => {
    await post(payload(PRIYA.slice(1), [{ text: "Hi", name: "Priya" }]));
    expect(adapter.outbox).toHaveLength(1);
    expect(adapter.outbox[0]).toMatchObject({ to: PRIYA, type: "text" });
    expect(adapter.outbox[0].body).toMatch(/^Welcome back, Priya!/);

    const conv = await conversationFor(PRIYA);
    const [priya] = await handle.db.select().from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.phone, PRIYA)));
    expect(conv.customerId).toBe(priya.id);
    // The seeded name is kept; the WhatsApp profile name doesn't overwrite it.
    expect(priya.name).toMatch(/^Priya/);
    // The sent wamid is stored on the assistant message.
    const reply = (await listMessages(handle.db, merchantId, conv.id)).find((m) => m.role === "assistant");
    expect(reply?.channelMessageId).toBe(adapter.outbox[0].wamid);
  });

  it("skips a redelivered message: no second run and no second reply", async () => {
    const id = wamid();
    const body = payload("+12015550111", [{ id, text: "Hello" }]);
    await post(body);
    const conv = await conversationFor("+12015550111");
    expect(await runsFor(conv.id)).toHaveLength(1);
    expect(adapter.outbox).toHaveLength(1);

    const again = await post(body);
    expect(again.status).toBe(200);
    expect(await runsFor(conv.id)).toHaveLength(1);
    expect(adapter.outbox).toHaveLength(1);
    expect((await listMessages(handle.db, merchantId, conv.id)).filter((m) => m.role === "buyer")).toHaveLength(1);
  });

  it("stores a non-text message and replies that only text is read", async () => {
    await post(payload("+12015550112", [{ type: "image" }]));
    const conv = await conversationFor("+12015550112");
    const stored = await listMessages(handle.db, merchantId, conv.id);
    expect(stored.find((m) => m.role === "buyer")?.text).toBe("[image message]");
    expect(adapter.outbox).toHaveLength(1);
    expect(adapter.outbox[0].body).toMatch(/text messages only/);
    expect(await runsFor(conv.id)).toHaveLength(0);
  });

  it("reads an interactive reply's title as the buyer's text", async () => {
    await post(payload("+12015550113", [{ type: "interactive", interactive: { type: "button_reply", button_reply: { id: "b1", title: "Talk to a person" } } }]));
    const conv = await conversationFor("+12015550113");
    const stored = await listMessages(handle.db, merchantId, conv.id);
    expect(stored.find((m) => m.role === "buyer")?.text).toBe("Talk to a person");
    expect(adapter.outbox[0].body).toMatch(/shop owner/);
  });

  it("doesn't send outside the 24-hour window and leaves a note for the seller", async () => {
    const conv = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: "+12015550114" });
    const { message } = await appendMessage(handle.db, merchantId, conv.id, { role: "buyer", text: "Hi", channelMessageId: wamid() });
    await handle.db
      .update(messages)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(messages.id, message.id));

    await processWhatsApp(deps(), conv.id);
    expect(adapter.outbox).toEqual([]);
    const stored = await listMessages(handle.db, merchantId, conv.id);
    expect(stored.at(-1)).toMatchObject({ role: "system" });
    expect(stored.at(-1)?.text).toMatch(/Not delivered on WhatsApp: outside the 24-hour window/);
  });

  it("leaves a note for the seller when Meta refuses the send", async () => {
    const refusing = mockAdapter({ fail: "meta_131030" });
    await post(payload("+12015550115", [{ text: "Hello" }]), deps({ adapter: refusing }));
    const conv = await conversationFor("+12015550115");
    const stored = await listMessages(handle.db, merchantId, conv.id);
    expect(stored.at(-1)).toMatchObject({ role: "system" });
    expect(stored.at(-1)?.text).toMatch(/Not delivered on WhatsApp/);
    expect(stored.at(-1)?.text).toMatch(/meta_131030/);
  });

  it("stores the message but doesn't reply once the seller has taken over", async () => {
    const phone = "+12015550116";
    const conv = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: phone });
    await setConversationStatus(handle.db, merchantId, conv.id, "seller");
    await post(payload(phone.slice(1), [{ text: "Any update?" }]));
    const stored = await listMessages(handle.db, merchantId, conv.id);
    expect(stored.map((m) => m.role)).toEqual(["buyer"]);
    expect(await runsFor(conv.id)).toHaveLength(0);
    expect(adapter.outbox).toEqual([]);
  });
});

describe("DW-13 WhatsApp retries", () => {
  const later = (minutes: number) => new Date(Date.now() + minutes * 60 * 1000);

  it("retries a failed run, and answers once the model is back", async () => {
    await post(payload("+12015550117", [{ text: "Hi" }]), deps({ model: failingModel }));
    const conv = await conversationFor("+12015550117");
    expect((await runsFor(conv.id)).map((r) => r.status)).toEqual(["failed"]);
    expect(adapter.outbox).toEqual([]);

    const retried = await retryStaleRuns(deps({ now: later(1) }));
    expect(retried).toBeGreaterThanOrEqual(1);
    expect(adapter.outbox.filter((s) => s.to === "+12015550117")).toHaveLength(1);
    expect((await runsFor(conv.id)).map((r) => r.status).sort()).toEqual(["done", "failed"]);

    // Answered: nothing more to retry for this chat.
    await retryStaleRuns(deps({ now: later(2) }));
    expect(adapter.outbox.filter((s) => s.to === "+12015550117")).toHaveLength(1);
  });

  it("stops after three failed runs and tells the seller", async () => {
    await post(payload("+12015550118", [{ text: "Hi" }]), deps({ model: failingModel }));
    const conv = await conversationFor("+12015550118");
    for (let i = 1; i <= 4; i++) await retryStaleRuns(deps({ model: failingModel, now: later(i) }));
    const runs = await runsFor(conv.id);
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.status === "failed")).toBe(true);
    const last = (await listMessages(handle.db, merchantId, conv.id)).at(-1);
    expect(last).toMatchObject({ role: "system" });
    expect(last?.text).toMatch(/couldn't answer/);
    expect(adapter.outbox).toEqual([]);
  });

  it("doesn't answer a message twice when a retry and the webhook's own run overlap", async () => {
    const phone = "+12015550119";
    const conv = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: phone });
    await appendMessage(handle.db, merchantId, conv.id, { role: "buyer", text: "Hi", channelMessageId: wamid() });
    await retryStaleRuns(deps({ now: later(1) }));
    await processWhatsApp(deps(), conv.id);
    expect(adapter.outbox.filter((s) => s.to === phone)).toHaveLength(1);
  });
});

describe("DW-10 WhatsApp payment lines", () => {
  it("writes the shop's /pay link as a full address and leaves an absolute one alone; quote cards add no line", async () => {
    const relative = await renderForWhatsApp(deps(), "Your quote is approved.", [{ type: "payment", url: "/pay/ABCDEFGHJKMN" }, { type: "quote", quoteId: crypto.randomUUID() }]);
    expect(relative).toEqual({ body: `Your quote is approved.\nPay securely: ${ORIGIN}/pay/ABCDEFGHJKMN`, imageLink: null });
    const absolute = await renderForWhatsApp(deps(), "Pay here.", [{ type: "payment", url: "https://buy.stripe.com/test_1" }]);
    expect(absolute.body).toBe("Pay here.\nPay securely: https://buy.stripe.com/test_1");
    const trailing = await renderForWhatsApp(deps({ appOrigin: `${ORIGIN}/` }), "Pay.", [{ type: "payment", url: "/pay/ABCDEFGHJKMN" }]);
    expect(trailing.body).toBe(`Pay.\nPay securely: ${ORIGIN}/pay/ABCDEFGHJKMN`);
  });

  it("delivers an approved quote's message with its payment line", async () => {
    const phone = "+12015550177";
    await post(payload(phone.slice(1), [{ text: "Hello" }]));
    const [conversation] = await handle.db.select().from(conversations).where(and(eq(conversations.merchantId, merchantId), eq(conversations.externalId, phone)));
    const { message } = await appendMessage(handle.db, merchantId, conversation.id, { role: "assistant", text: "Good news: your quote is approved.", cards: [{ type: "payment", url: "/pay/ABCDEFGHJKMN" }] });
    expect(await deliver(deps(), conversation.id, message)).toBe(true);
    expect(adapter.outbox.filter((s) => s.to === phone).at(-1)?.body).toBe(`Good news: your quote is approved.\nPay securely: ${ORIGIN}/pay/ABCDEFGHJKMN`);
  });
});

describe("DW-13 WhatsApp product cards", () => {
  it("sends product cards as lines with shop links, under the first product's PNG illustration", async () => {
    const phone = "+12015550120";
    await post(payload(phone.slice(1), [{ text: "I need an outfit for a wedding, size M, under $250" }]));
    const sent = adapter.outbox.filter((s) => s.to === phone);
    expect(sent).toHaveLength(1);
    // The seeded illustrations are PNG (DW-18), which WhatsApp shows.
    expect(sent[0].type).toBe("image");
    expect(sent[0].link).toMatch(new RegExp(`^${ORIGIN}/api/images/[0-9a-f-]{36}$`));
    expect(sent[0].body).toMatch(new RegExp(`· \\$[\\d,.]+ · ${ORIGIN}/p/[A-Z]{2,4}-\\d{2,4}`));
  });

  it("sends text when the first product's image is a type WhatsApp can't show", async () => {
    const phone = "+12015550122";
    const conv = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: phone });
    await appendMessage(handle.db, merchantId, conv.id, { role: "buyer", text: "Anything in blue?", channelMessageId: wamid() });
    const [product] = await handle.db.select().from(products).where(and(eq(products.merchantId, merchantId), eq(products.active, true))).limit(1);
    // A minimal WebP header: accepted as a product image, but not by WhatsApp.
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
    const image = await addProductImage(handle.db, merchantId, product.id, webp);
    await makeMainImage(handle.db, merchantId, image.id);

    const { message } = await appendMessage(handle.db, merchantId, conv.id, { role: "assistant", text: "This one:", cards: [{ type: "product", sku: product.sku }] });
    await deliver(deps(), conv.id, message);

    expect(adapter.outbox).toHaveLength(1);
    expect(adapter.outbox[0].type).toBe("text");
    expect(adapter.outbox[0].body).toContain(`${ORIGIN}/p/${product.sku}`);
  });

  it("sends at most one image, the first product's, with the text as its caption", async () => {
    const phone = "+12015550121";
    const conv = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: phone });
    await appendMessage(handle.db, merchantId, conv.id, { role: "buyer", text: "Show me something", channelMessageId: wamid() });
    const [first, second] = await handle.db.select().from(products).where(and(eq(products.merchantId, merchantId), eq(products.active, true))).limit(2);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const image = await addProductImage(handle.db, merchantId, first.id, png);
    await makeMainImage(handle.db, merchantId, image.id);
    await addProductImage(handle.db, merchantId, second.id, png);

    const { message } = await appendMessage(handle.db, merchantId, conv.id, {
      role: "assistant",
      text: "Two ideas:",
      cards: [
        { type: "product", sku: first.sku },
        { type: "product", sku: second.sku },
      ],
    });
    await deliver(deps(), conv.id, message);

    expect(adapter.outbox).toHaveLength(1);
    expect(adapter.outbox[0]).toMatchObject({ type: "image", link: `${ORIGIN}/api/images/${image.id}` });
    expect(adapter.outbox[0].body).toContain(`${ORIGIN}/p/${first.sku}`);
    expect(adapter.outbox[0].body).toContain(`${ORIGIN}/p/${second.sku}`);
  });
});

describe("DW-13 Meta adapter", () => {
  function fakeFetch(statuses: number[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fn = (async (url: string, init: RequestInit) => {
      const status = statuses[Math.min(calls.length, statuses.length - 1)];
      calls.push({ url, init });
      const body = status === 200 ? { messages: [{ id: "wamid.SENT" }] } : { error: { code: status === 400 ? 131030 : 1 } };
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { fn, calls };
  }
  const meta = (fn: typeof fetch) => metaAdapter({ accessToken: "test-token", phoneNumberId: PHONE_ID, graphVersion: "v26.0", fetch: fn, retryDelayMs: 0 });

  it("posts a text message to the Cloud API with the bearer token", async () => {
    const { fn, calls } = fakeFetch([200]);
    expect(await meta(fn).sendText(PRIYA, "Hello")).toEqual({ ok: true, wamid: "wamid.SENT" });
    expect(calls[0].url).toBe(`https://graph.facebook.com/v26.0/${PHONE_ID}/messages`);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: PRIYA.slice(1), type: "text", text: { preview_url: false, body: "Hello" } });
  });

  it("retries once on 429 or 5xx, never on other errors", async () => {
    const busy = fakeFetch([503, 200]);
    expect(await meta(busy.fn).sendText(PRIYA, "Hi")).toEqual({ ok: true, wamid: "wamid.SENT" });
    expect(busy.calls).toHaveLength(2);
    const down = fakeFetch([429, 429, 200]);
    expect(await meta(down.fn).sendText(PRIYA, "Hi")).toMatchObject({ ok: false });
    expect(down.calls).toHaveLength(2);
    const refused = fakeFetch([400]);
    expect(await meta(refused.fn).sendText(PRIYA, "Hi")).toEqual({ ok: false, errorCode: "meta_131030" });
    expect(refused.calls).toHaveLength(1);
  });
});

describe("DW-17 first message on WhatsApp", () => {
  it("answers a first-ever hello with the seller's first message, and only the first", async () => {
    await saveAssistantSettings(handle.db, merchantId, { tone: "warm", firstMessage: "Namaste from Saffron Thread! Ask me about sizes or delivery.", shopNotes: "", sellerInstructions: "" });
    try {
      const phone = "+12015550170";
      await post(payload(phone.slice(1), [{ text: "Hi!" }]));
      expect(adapter.outbox.map((s) => s.body)).toEqual(["Namaste from Saffron Thread! Ask me about sizes or delivery."]);
      const conv = await conversationFor(phone);
      expect(await runsFor(conv.id)).toEqual([]);

      // A second hello in the same chat is an ordinary message for the assistant.
      await post(payload(phone.slice(1), [{ text: "Hello" }]));
      expect(adapter.outbox).toHaveLength(2);
      expect(adapter.outbox[1].body).not.toMatch(/^Namaste from Saffron Thread/);
      expect(await runsFor(conv.id)).toHaveLength(1);

      // A first message that isn't a greeting goes straight to the assistant.
      await post(payload("12015550171", [{ text: "Do you ship to Canada?" }]));
      expect(adapter.outbox.filter((s) => s.to === "+12015550171").map((s) => s.body)).not.toContain("Namaste from Saffron Thread! Ask me about sizes or delivery.");
    } finally {
      await saveAssistantSettings(handle.db, merchantId, { tone: "warm", firstMessage: "", shopNotes: "", sellerInstructions: "" });
    }
  });

  it("lets the assistant greet when no first message is set", async () => {
    const phone = "+12015550172";
    await post(payload(phone.slice(1), [{ text: "hello" }]));
    expect(adapter.outbox).toHaveLength(1);
    expect(await runsFor((await conversationFor(phone)).id)).toHaveLength(1);
  });
});
