import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getOrCreateConversation, appendMessage, setConversationStatus } from "@/lib/conversations";
import type { DbHandle } from "@/lib/db/client";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { addToCart } from "@/lib/commerce";
import { formatMoney } from "@/lib/money";
import { listProducts } from "@/lib/pim/service";
import { CHAT_TEXT_MAX, handleChatMessages, handleChatPost, isSameOrigin, readVisitorId, signVisitorId, toChatMessages, VISITOR_COOKIE, type ChatContext, type ChatEvent, type ChatMessage } from "./index";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const ORIGIN = "https://shop.example";

let handle: DbHandle;
let ctx: ChatContext;

beforeAll(async () => {
  handle = await createTestDb();
  const merchantId = (await seedDemo(handle.db)).merchantId;
  ctx = { db: handle.db, merchantId, model: null, secret: SECRET, appOrigin: ORIGIN };
});
afterAll(async () => handle.close());

/** A browser: keeps the visitor cookie the server gives it. */
function browser() {
  let cookie: string | null = null;
  const remember = (res: Response) => {
    const set = res.headers.get("set-cookie");
    const match = set?.match(new RegExp(`${VISITOR_COOKIE}=([^;]+)`));
    if (match) cookie = match[1];
  };
  const headers = (extra: Record<string, string> = {}) => ({ ...(cookie ? { cookie: `${VISITOR_COOKIE}=${cookie}` } : {}), ...extra });
  return {
    get cookie() {
      return cookie;
    },
    async send(text: unknown, opts: { origin?: string | null } = {}) {
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      const res = await handleChatPost(
        new Request(`${ORIGIN}/api/chat`, {
          method: "POST",
          headers: headers({ "content-type": "application/json", ...(origin ? { origin } : {}) }),
          body: JSON.stringify({ text }),
        }),
        ctx,
      );
      remember(res);
      return res;
    },
    async messages(after?: number) {
      const url = new URL(`${ORIGIN}/api/chat/messages`);
      if (after !== undefined) url.searchParams.set("after", String(after));
      const res = await handleChatMessages(new Request(url, { headers: headers() }), ctx);
      remember(res);
      return res;
    },
  };
}

async function events(res: Response): Promise<ChatEvent[]> {
  const body = await res.text();
  return body
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ChatEvent);
}

describe("DW-08 visitor cookie", () => {
  it("round-trips a signed id and rejects a tampered or foreign one", () => {
    const token = signVisitorId("abcDEF123_-xyz0000000A", SECRET);
    expect(readVisitorId(token, SECRET)).toBe("abcDEF123_-xyz0000000A");
    expect(readVisitorId(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), SECRET)).toBeNull();
    expect(readVisitorId(token, "another-secret-that-is-at-least-32-chars")).toBeNull();
    expect(readVisitorId("not-a-token", SECRET)).toBeNull();
    expect(readVisitorId(undefined, SECRET)).toBeNull();
  });
});

describe("DW-08 POST /api/chat", () => {
  it("stores the buyer message, runs scripted mode and streams a reply with product cards", async () => {
    const b = browser();
    const res = await b.send("Looking for a wedding outfit in size M under $250, delivered to New York");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(b.cookie).toBeTruthy();
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(res.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);

    const evs = await events(res);
    const buyer = evs.find((e) => e.type === "buyer");
    const reply = evs.find((e) => e.type === "reply");
    expect(buyer?.type === "buyer" && buyer.message.role).toBe("buyer");
    expect(reply?.type === "reply" && reply.mode).toBe("scripted");
    const message = reply?.type === "reply" ? reply.message : null;
    expect(message?.role).toBe("assistant");
    const products = message?.cards.filter((c) => c.type === "product") ?? [];
    expect(products.length).toBeGreaterThan(0);
    for (const card of products) {
      if (card.type !== "product") continue;
      expect(card.href).toBe(`/p/${card.sku}`);
      expect(card.priceFormatted).toMatch(/^\$\d/);
      expect(card.name.length).toBeGreaterThan(0);
      expect(message?.text).toContain(card.name);
    }

    // Both messages are stored, in order, and the reply comes after the buyer message.
    const stored = (await (await b.messages()).json()) as { messages: ChatMessage[]; mode: string };
    expect(stored.mode).toBe("scripted");
    expect(stored.messages.map((m) => m.role)).toEqual(["buyer", "assistant"]);
    expect(stored.messages[1].seq).toBeGreaterThan(stored.messages[0].seq);
  });

  it("keeps one conversation per browser across messages", async () => {
    const b = browser();
    await events(await b.send("Hi"));
    const first = b.cookie;
    await events(await b.send("Something for a sangeet"));
    expect(b.cookie).toBe(first);
    const { messages } = (await (await b.messages()).json()) as { messages: ChatMessage[] };
    expect(messages.filter((m) => m.role === "buyer").map((m) => m.text)).toEqual(["Hi", "Something for a sangeet"]);
  });

  it("does not run the assistant when the seller has taken over", async () => {
    const b = browser();
    await events(await b.send("Hi"));
    const visitor = readVisitorId(b.cookie!, SECRET)!;
    const conv = await getOrCreateConversation(handle.db, ctx.merchantId, { channel: "web", externalId: visitor });
    await setConversationStatus(handle.db, ctx.merchantId, conv.id, "seller");

    const evs = await events(await b.send("Are you there?"));
    expect(evs.map((e) => e.type)).toEqual(["buyer", "handed_off"]);
    const { messages } = (await (await b.messages()).json()) as { messages: ChatMessage[] };
    expect(messages[messages.length - 1]).toMatchObject({ role: "buyer", text: "Are you there?" });
  });

  it("rejects empty, too long and malformed messages", async () => {
    const b = browser();
    expect((await b.send("   ")).status).toBe(400);
    expect((await b.send("x".repeat(CHAT_TEXT_MAX + 1))).status).toBe(400);
    expect((await b.send(42)).status).toBe(400);
    const bad = await handleChatPost(new Request(`${ORIGIN}/api/chat`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: "{" }), ctx);
    expect(bad.status).toBe(400);
  });
});

describe("DW-08 cross-origin and isolation", () => {
  it("refuses a POST from another origin or with no Origin header, and stores nothing", async () => {
    const b = browser();
    expect((await b.send("hello", { origin: "https://evil.example" })).status).toBe(403);
    expect((await b.send("hello", { origin: null })).status).toBe(403);
    expect((await b.send("hello", { origin: "https://shop.example.evil.example" })).status).toBe(403);
    expect(b.cookie).toBeNull();
  });

  it("a second browser never sees the first browser's messages", async () => {
    const alice = browser();
    await events(await alice.send("Private: wedding outfit for my sister, size S"));
    const bob = browser();

    const before = (await (await bob.messages()).json()) as { messages: ChatMessage[] };
    expect(before.messages).toEqual([]);

    await events(await bob.send("Hello"));
    const after = (await (await bob.messages()).json()) as { messages: ChatMessage[] };
    expect(after.messages.some((m) => m.text.includes("Private"))).toBe(false);
    expect(after.messages[0]).toMatchObject({ role: "buyer", text: "Hello" });
  });

  it("a forged visitor cookie gets a fresh conversation, not someone else's", async () => {
    const alice = browser();
    await events(await alice.send("Alice's secret request"));
    const aliceId = readVisitorId(alice.cookie!, SECRET)!;
    // Bob knows Alice's raw id but can't sign it.
    const res = await handleChatMessages(new Request(`${ORIGIN}/api/chat/messages`, { headers: { cookie: `${VISITOR_COOKIE}=${aliceId}.forged` } }), ctx);
    expect(((await res.json()) as { messages: ChatMessage[] }).messages).toEqual([]);
  });
});

describe("DW-08 GET /api/chat/messages", () => {
  it("returns only messages after seq, oldest first, including seller replies", async () => {
    const b = browser();
    await events(await b.send("Hi"));
    const all = ((await (await b.messages()).json()) as { messages: ChatMessage[] }).messages;
    const last = all[all.length - 1].seq;

    const visitor = readVisitorId(b.cookie!, SECRET)!;
    const conv = await getOrCreateConversation(handle.db, ctx.merchantId, { channel: "web", externalId: visitor });
    await appendMessage(handle.db, ctx.merchantId, conv.id, { role: "seller", text: "Hello from the shop owner" });

    const newer = ((await (await b.messages(last)).json()) as { messages: ChatMessage[] }).messages;
    expect(newer).toHaveLength(1);
    expect(newer[0]).toMatchObject({ role: "seller", text: "Hello from the shop owner" });
    expect(newer[0].seq).toBeGreaterThan(last);

    const none = ((await (await b.messages(newer[0].seq)).json()) as { messages: ChatMessage[] }).messages;
    expect(none).toEqual([]);
  });

  it("returns an empty list for a browser with no chat and rejects a bad seq", async () => {
    const b = browser();
    const res = await b.messages();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { messages: ChatMessage[] }).messages).toEqual([]);
    expect((await b.messages(-1)).status).toBe(400);
    const nan = await handleChatMessages(new Request(`${ORIGIN}/api/chat/messages?after=abc`), ctx);
    expect(nan.status).toBe(400);
  });

  it("is never cached", async () => {
    const res = await browser().messages();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("chat cards and origin checks", () => {
  it("shows a bag card with its total and item count, and only same-site pay links", async () => {
    const product = (await listProducts(handle.db, ctx.merchantId)).find((item) => item.stock.some((variant) => variant.stock >= 2));
    const variant = product?.stock.find((item) => item.stock >= 2);
    if (!product || !variant) throw new Error("Seeded catalogue has no variant with stock of at least 2.");
    const conversation = await getOrCreateConversation(handle.db, ctx.merchantId, { channel: "web", externalId: `cards-${crypto.randomUUID()}` });
    const cart = await addToCart(handle.db, ctx.merchantId, conversation.id, { sku: product.sku, size: variant.size, colour: variant.colour, quantity: 2 });
    const { message } = await appendMessage(handle.db, ctx.merchantId, conversation.id, {
      role: "assistant",
      text: "Here is your bag.",
      cards: [
        { type: "cart", orderId: cart.id },
        { type: "cart", orderId: crypto.randomUUID() },
        { type: "payment", url: "/pay/ABCDEFGHIJKL" },
        { type: "payment", url: "https://evil.example/pay/ABCDEFGHIJKL" },
        { type: "payment", url: "/pay/../dashboard" },
        { type: "quote", quoteId: crypto.randomUUID() },
      ],
    });
    const [shown] = await toChatMessages(handle.db, ctx.merchantId, [message]);
    expect(shown.cards).toEqual([
      { type: "cart", href: "/bag", totalFormatted: formatMoney(cart.total, "USD", "en-US"), itemCount: 2 },
      { type: "payment", href: "/pay/ABCDEFGHIJKL" },
    ]);
  });

  it("shows a product's reason as checked text, and drops reasons a stored card shouldn't carry (DW-19)", async () => {
    const conversation = await getOrCreateConversation(handle.db, ctx.merchantId, { channel: "web", externalId: `reason-${crypto.randomUUID()}` });
    const { message } = await appendMessage(handle.db, ctx.merchantId, conversation.id, {
      role: "assistant",
      text: "Two ideas.",
      cards: [
        { type: "product", sku: "LG-102", reason: "Pastel colours suit a sangeet" },
        { type: "product", sku: "SR-301", reason: "Now only $10" },
        { type: "product", sku: "AK-210" },
      ],
    });
    const [shown] = await toChatMessages(handle.db, ctx.merchantId, [message]);
    expect(shown.cards.map((c) => (c.type === "product" ? [c.sku, c.reason] : null))).toEqual([
      ["LG-102", "Pastel colours suit a sangeet"],
      ["SR-301", undefined],
      ["AK-210", undefined],
    ]);
    expect(shown.cards[1]).not.toHaveProperty("reason");
  });

  it("matches the shop origin exactly and treats malformed origins as foreign", () => {
    expect(isSameOrigin("https://shop.example", ORIGIN)).toBe(true);
    expect(isSameOrigin("https://shop.example:443", ORIGIN)).toBe(true);
    expect(isSameOrigin("http://shop.example", ORIGIN)).toBe(false);
    expect(isSameOrigin("https://shop.example.evil.example", ORIGIN)).toBe(false);
    expect(isSameOrigin("null", ORIGIN)).toBe(false);
    expect(isSameOrigin("not a url", ORIGIN)).toBe(false);
    expect(isSameOrigin(null, ORIGIN)).toBe(false);
  });
});
