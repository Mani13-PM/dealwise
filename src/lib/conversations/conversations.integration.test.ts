import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { merchants, messages } from "@/lib/db/schema";
import { findCustomerByVerifiedIdentity } from "@/lib/crm";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import {
  appendMessage,
  ConversationError,
  getLead,
  getOrCreateConversation,
  leadSummary,
  linkCustomer,
  listCustomerConversations,
  listMessages,
  missingDetails,
  setLeadStage,
  updateLead,
} from "./index";

let handle: DbHandle;
let merchantId: string;
let otherMerchantId: string;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
  const [other] = await handle.db.insert(merchants).values({ slug: "other-shop", name: "Other Shop", country: "US", contactEmail: "hi@other.example" }).returning();
  otherMerchantId = other.id;
});
afterAll(async () => handle.close());

const web = (externalId: string) => getOrCreateConversation(handle.db, merchantId, { channel: "web", externalId });

describe("DW-06 conversations", () => {
  it("opens one conversation per channel thread", async () => {
    const a = await web("visitor-1");
    const b = await web("visitor-1");
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({ channel: "web", status: "assistant", customerId: null });
    const whatsapp = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: "visitor-1" });
    expect(whatsapp.id).not.toBe(a.id);
  });

  it("opens one conversation even when two messages arrive at once", async () => {
    const [a, b] = await Promise.all([web("visitor-race"), web("visitor-race")]);
    expect(a.id).toBe(b.id);
  });

  it("keeps each merchant's conversations apart", async () => {
    const mine = await web("visitor-2");
    const theirs = await getOrCreateConversation(handle.db, otherMerchantId, { channel: "web", externalId: "visitor-2" });
    expect(theirs.id).not.toBe(mine.id);
    await expect(appendMessage(handle.db, otherMerchantId, mine.id, { role: "buyer", text: "hi" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("opens a lead with every new conversation", async () => {
    const conversation = await web("visitor-3");
    expect(await getLead(handle.db, merchantId, conversation.id)).toMatchObject({ stage: "new", intent: "unknown", details: {} });
  });
});

describe("DW-06 messages", () => {
  it("keeps messages in the order they were added", async () => {
    const conversation = await web("visitor-order");
    for (const [i, role] of (["buyer", "assistant", "buyer", "assistant", "seller"] as const).entries()) {
      await appendMessage(handle.db, merchantId, conversation.id, { role, text: `message ${i + 1}` });
    }
    const list = await listMessages(handle.db, merchantId, conversation.id);
    expect(list.map((m) => m.text)).toEqual(["message 1", "message 2", "message 3", "message 4", "message 5"]);
    expect(list.map((m) => m.role)).toEqual(["buyer", "assistant", "buyer", "assistant", "seller"]);
  });

  it("skips a channel message delivered twice", async () => {
    const conversation = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: "+13125550199" });
    const first = await appendMessage(handle.db, merchantId, conversation.id, { role: "buyer", text: "Do you ship to Texas?", channelMessageId: "wamid.TEST1" });
    const again = await appendMessage(handle.db, merchantId, conversation.id, { role: "buyer", text: "Do you ship to Texas?", channelMessageId: "wamid.TEST1" });
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({ duplicate: true, message: { id: first.message.id } });
    const rows = await handle.db.select({ n: count() }).from(messages).where(and(eq(messages.conversationId, conversation.id), eq(messages.channelMessageId, "wamid.TEST1")));
    expect(rows).toEqual([{ n: 1 }]);
  });

  it("skips duplicates delivered concurrently", async () => {
    const conversation = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: "+13125550198" });
    const results = await Promise.all([1, 2, 3].map(() => appendMessage(handle.db, merchantId, conversation.id, { role: "buyer", text: "hello", channelMessageId: "wamid.RACE" })));
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  });

  it("stores product cards with an assistant message", async () => {
    const conversation = await web("visitor-cards");
    const { message } = await appendMessage(handle.db, merchantId, conversation.id, { role: "assistant", text: "Here are two options.", cards: [{ type: "product", sku: "LG-102" }, { type: "product", sku: "AK-210" }] });
    expect(message.cards).toEqual([{ type: "product", sku: "LG-102" }, { type: "product", sku: "AK-210" }]);
  });

  it("rejects empty and over-long messages", async () => {
    const conversation = await web("visitor-bad");
    await expect(appendMessage(handle.db, merchantId, conversation.id, { role: "buyer", text: "   " })).rejects.toBeInstanceOf(ConversationError);
    await expect(appendMessage(handle.db, merchantId, conversation.id, { role: "buyer", text: "x".repeat(4001) })).rejects.toBeInstanceOf(ConversationError);
  });
});

describe("DW-06 leads", () => {
  it("merges details across turns, keeping what is already known", async () => {
    const conversation = await web("lead-merge");
    await updateLead(handle.db, merchantId, conversation.id, { intent: "product_enquiry", details: { occasion: "Wedding", budgetMinor: 25000, destinationCountry: "us" } });
    await updateLead(handle.db, merchantId, conversation.id, { details: { sizes: ["m"], colours: ["Pink"], budgetMinor: 30000 } });
    const lead = await getLead(handle.db, merchantId, conversation.id);
    expect(lead).toMatchObject({ intent: "product_enquiry", details: { occasion: "Wedding", budgetMinor: 30000, destinationCountry: "US", sizes: ["M"], colours: ["Pink"] } });
  });

  it("rejects details that make no sense", async () => {
    const conversation = await web("lead-bad");
    for (const details of [{ neededBy: "next week" }, { budgetMinor: -5 }, { destinationCountry: "USA" }, { quantity: 0 }]) {
      await expect(updateLead(handle.db, merchantId, conversation.id, { details })).rejects.toBeInstanceOf(ConversationError);
    }
  });

  it("lists the details still missing, in the order to ask for them", async () => {
    const conversation = await web("lead-missing");
    expect(missingDetails((await getLead(handle.db, merchantId, conversation.id)).details)).toEqual(["occasion", "size", "budget", "neededBy", "destinationCountry"]);
    await updateLead(handle.db, merchantId, conversation.id, { details: { occasion: "Sangeet", sizes: ["S"] } });
    expect(missingDetails((await getLead(handle.db, merchantId, conversation.id)).details)).toEqual(["budget", "neededBy", "destinationCountry"]);
  });

  it("moves to qualifying, then qualified once nothing is missing", async () => {
    const conversation = await web("lead-stage");
    expect((await updateLead(handle.db, merchantId, conversation.id, { details: { occasion: "Wedding" } })).stage).toBe("qualifying");
    const lead = await updateLead(handle.db, merchantId, conversation.id, { details: { sizes: ["M"], budgetMinor: 25000, neededBy: "2027-01-20", destinationCountry: "US" } });
    expect(lead.stage).toBe("qualified");
    expect(lead.qualifiedAt).toBeInstanceOf(Date);
  });

  it("never moves a stage backwards, except to lost", async () => {
    const conversation = await web("lead-backwards");
    await setLeadStage(handle.db, merchantId, conversation.id, "won");
    expect((await setLeadStage(handle.db, merchantId, conversation.id, "qualified")).stage).toBe("won");
    expect((await setLeadStage(handle.db, merchantId, conversation.id, "lost")).stage).toBe("lost");
  });

  it("never moves a quoted lead back to qualifying", async () => {
    const conversation = await web("lead-quoted");
    await setLeadStage(handle.db, merchantId, conversation.id, "quoted");
    expect((await updateLead(handle.db, merchantId, conversation.id, { details: { occasion: "Eid" } })).stage).toBe("quoted");
  });

  it("writes a structured summary for the seller", async () => {
    const conversation = await web("lead-summary");
    const priya = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "priya.shah@mail.example" });
    await linkCustomer(handle.db, merchantId, conversation.id, priya!.id);
    await updateLead(handle.db, merchantId, conversation.id, {
      intent: "product_enquiry",
      details: { occasion: "Wedding", style: "Contemporary", colours: ["Pink"], sizes: ["M"], budgetMinor: 25000, destinationCountry: "US" },
    });
    const summary = await leadSummary(handle.db, merchantId, conversation.id);
    expect(summary).toMatchObject({
      customer: { name: "Priya Shah", type: "repeat", paidOrders: 2 },
      intent: "product_enquiry",
      stage: "qualifying",
      missing: ["neededBy"],
    });
    expect(summary.lines).toEqual([
      "Customer: Priya Shah (repeat, 2 paid orders)",
      "Intent: product enquiry",
      "Occasion: Wedding",
      "Style: Contemporary",
      "Colours: Pink",
      "Sizes: M",
      "Budget: $250.00",
      "Ship to: US",
      "Still to ask: date needed",
    ]);
  });
});

describe("DW-06 conversation history", () => {
  it("lists a customer's conversations, newest first, with the last message", async () => {
    const aisha = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "aisha.khan@mail.example" });
    const older = await web("aisha-1");
    await linkCustomer(handle.db, merchantId, older.id, aisha!.id);
    await appendMessage(handle.db, merchantId, older.id, { role: "buyer", text: "Is the navy anarkali in S?" });
    const newer = await getOrCreateConversation(handle.db, merchantId, { channel: "whatsapp", externalId: "+17135550188", customerId: aisha!.id });
    await appendMessage(handle.db, merchantId, newer.id, { role: "buyer", text: "Hi again, anything new for Eid?" });
    const history = await listCustomerConversations(handle.db, merchantId, aisha!.id);
    expect(history.map((c) => [c.channel, c.lastMessage])).toEqual([
      ["whatsapp", "Hi again, anything new for Eid?"],
      ["web", "Is the navy anarkali in S?"],
    ]);
  });

  it("links a conversation only to a customer of the same merchant", async () => {
    const conversation = await getOrCreateConversation(handle.db, otherMerchantId, { channel: "web", externalId: "x" });
    const priya = await findCustomerByVerifiedIdentity(handle.db, merchantId, { email: "priya.shah@mail.example" });
    await expect(linkCustomer(handle.db, otherMerchantId, conversation.id, priya!.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("DW-06 demo shop", () => {
  it("seeds Saffron Thread in Jaipur, India, serving the US, UK, Canada and Australia with free delivery", async () => {
    const [shop] = await handle.db.select().from(merchants).where(eq(merchants.id, merchantId));
    expect(shop).toMatchObject({ name: "Saffron Thread", country: "IN", baseCurrency: "USD", fictional: true });
    expect(shop.countriesServed).toEqual(["US", "GB", "CA", "AU"]);
    expect(shop.shippingPolicy).toMatch(/free/i);
    expect(shop.shippingPolicy).toMatch(/import duty/i);
  });

  it("keeps the seller's countries when the demo is seeded again", async () => {
    await handle.db.update(merchants).set({ countriesServed: ["US", "GB"] }).where(eq(merchants.id, merchantId));
    await seedDemo(handle.db);
    const [shop] = await handle.db.select().from(merchants).where(eq(merchants.id, merchantId));
    expect(shop.countriesServed).toEqual(["US", "GB"]);
    await handle.db.update(merchants).set({ countriesServed: ["US", "GB", "CA", "AU"] }).where(eq(merchants.id, merchantId));
  });
});
