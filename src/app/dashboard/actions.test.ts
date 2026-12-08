import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The dashboard's server actions (DW-14 inbox and orders, DW-19 search words),
 * with the session, database and domain services replaced by fakes. The domain
 * rules are tested against PGlite elsewhere; these prove the glue: the seller's
 * session is checked before anything happens, the demo merchant scopes every
 * call, a domain error becomes a message on the page, any other error is not
 * swallowed, and pages are refreshed only after a change.
 */

const m = vi.hoisted(() => {
  const log: string[] = [];
  return {
    log,
    requireSession: vi.fn(async () => {
      log.push("session");
    }),
    getDemoMerchant: vi.fn(async () => ({ id: "merchant-1" })),
    db: { fake: "db" },
    revalidatePath: vi.fn(),
    takeOver: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => log.push("takeOver")),
    handBack: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => log.push("handBack")),
    sellerReply: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => log.push("sellerReply")),
    translateMessage: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => log.push("translate")),
    cancelUnpaidOrder: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => "cancelled"),
    saveSynonym: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ term: "kaftan" })),
    deleteSynonym: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => true),
    gateway: { fake: "gateway" },
    /** DW-15: the shop gateway must be built from the seller's keys (saved in Settings, else the environment). */
    sellerEnv: vi.fn(async (_db: unknown, merchantId: string) => ({ STRIPE_SHOP_SECRET_KEY: `seller-key-of-${merchantId}` })),
    gatewayEnvs: [] as unknown[],
    model: { fake: "model" },
    whatsappDeps: vi.fn(async () => ({ fake: "whatsapp-deps" })),
    sendText: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => true),
    expireQuotes: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => 0),
    deactivateClosedLinks: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ deactivated: 0, failed: 0 })),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@/server/session", () => ({ requireSession: m.requireSession }));
vi.mock("@/server/db", () => ({ getDb: () => m.db, getDemoMerchant: m.getDemoMerchant }));
vi.mock("@/lib/agent", () => ({ modelFromEnv: () => m.model }));
vi.mock("@/lib/stripe", () => ({
  shopCheckoutGateway: (env: unknown) => {
    m.gatewayEnvs.push(env);
    return m.gateway;
  },
}));
vi.mock("@/lib/settings", () => ({ sellerEnv: m.sellerEnv }));
vi.mock("@/server/whatsapp", () => ({ whatsappDeps: m.whatsappDeps }));
vi.mock("@/lib/channels/whatsapp", () => ({ sendText: m.sendText }));
vi.mock("@/lib/inbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/inbox")>()),
  takeOver: m.takeOver,
  handBack: m.handBack,
  sellerReply: m.sellerReply,
  translateMessage: m.translateMessage,
  cancelUnpaidOrder: m.cancelUnpaidOrder,
}));
vi.mock("@/lib/quotes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes")>()),
  expireQuotes: m.expireQuotes,
  deactivateClosedLinks: m.deactivateClosedLinks,
}));
vi.mock("@/lib/pim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pim")>()),
  saveSynonym: m.saveSynonym,
  deleteSynonym: m.deleteSynonym,
}));

const { InboxError } = await import("@/lib/inbox");
const { PimError } = await import("@/lib/pim");
const inbox = await import("./inbox/actions");
const orders = await import("./orders/actions");
const searchWords = await import("./search-words/actions");

function form(fields: Record<string, string | Blob>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

const refreshed = () => m.revalidatePath.mock.calls.map(([path]) => path);

beforeEach(() => {
  vi.resetAllMocks();
  m.log.length = 0;
  m.gatewayEnvs.length = 0;
});

describe("inbox actions", () => {
  it("take over and hand back check the session first, scope to the demo merchant and refresh the chat, inbox and overview", async () => {
    await inbox.takeOverAction(form({ conversationId: "conv-1" }));
    await inbox.handBackAction(form({ conversationId: "conv-1" }));

    expect(m.log).toEqual(["session", "takeOver", "session", "handBack"]);
    expect(m.takeOver).toHaveBeenCalledWith(m.db, "merchant-1", "conv-1");
    expect(m.handBack).toHaveBeenCalledWith(m.db, "merchant-1", "conv-1");
    expect(refreshed()).toEqual([
      "/dashboard/inbox/conv-1", "/dashboard/inbox", "/dashboard",
      "/dashboard/inbox/conv-1", "/dashboard/inbox", "/dashboard",
    ]);
  });

  it("does nothing when the session check refuses (it redirects by throwing)", async () => {
    m.requireSession.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(inbox.takeOverAction(form({ conversationId: "conv-1" }))).rejects.toThrow("NEXT_REDIRECT");
    m.requireSession.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(inbox.replyAction({ errors: [] }, form({ conversationId: "conv-1", text: "Hi" }))).rejects.toThrow("NEXT_REDIRECT");

    expect(m.getDemoMerchant).not.toHaveBeenCalled();
    expect(m.takeOver).not.toHaveBeenCalled();
    expect(m.sellerReply).not.toHaveBeenCalled();
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("a reply counts each send and passes the text through untouched", async () => {
    const first = await inbox.replyAction({ errors: [] }, form({ conversationId: "conv-1", text: "  Yes, XL is in stock  " }));
    expect(first).toEqual({ errors: [], sent: 1 });
    expect(m.sellerReply).toHaveBeenCalledWith(m.db, "merchant-1", "conv-1", "  Yes, XL is in stock  ", { sendWhatsApp: expect.any(Function) });

    const second = await inbox.replyAction(first, form({ conversationId: "conv-1", text: "Shall I add it?" }));
    expect(second).toEqual({ errors: [], sent: 2 });
  });

  it("a WhatsApp reply is sent through DW-13's sendText with the server's WhatsApp context, built only when needed", async () => {
    await inbox.replyAction({ errors: [] }, form({ conversationId: "conv-1", text: "Hi" }));
    expect(m.whatsappDeps).not.toHaveBeenCalled();

    const [, , , , opts] = m.sellerReply.mock.calls[0] as [unknown, unknown, unknown, unknown, { sendWhatsApp: (id: string, msg: unknown) => Promise<boolean> }];
    const message = { id: "msg-1", text: "Hi" };
    expect(await opts.sendWhatsApp("conv-1", message)).toBe(true);
    expect(m.whatsappDeps).toHaveBeenCalledTimes(1);
    expect(m.sendText).toHaveBeenCalledWith({ fake: "whatsapp-deps" }, "conv-1", message);
  });

  it("a refused reply shows the service's message, keeps the count and refreshes nothing", async () => {
    m.sellerReply.mockRejectedValueOnce(new InboxError("not_taken_over", ["Take over the chat before replying"]));
    const state = await inbox.replyAction({ errors: [], sent: 3 }, form({ conversationId: "conv-1", text: "Hi" }));

    expect(state).toEqual({ errors: ["Take over the chat before replying"] });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("missing or non-text fields reach the service as empty strings, which it refuses", async () => {
    await inbox.replyAction({ errors: [] }, form({ text: new Blob(["file"]) }));
    expect(m.sellerReply).toHaveBeenCalledWith(m.db, "merchant-1", "", "", { sendWhatsApp: expect.any(Function) });
  });

  it("an unexpected error is not swallowed and refreshes nothing", async () => {
    m.handBack.mockRejectedValueOnce(new Error("database down"));
    await expect(inbox.handBackAction(form({ conversationId: "conv-1" }))).rejects.toThrow("database down");
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("translate passes the message id and the configured model; a refused translation refreshes nothing", async () => {
    await inbox.translateAction(form({ conversationId: "conv-1", messageId: "msg-9" }));
    expect(m.translateMessage).toHaveBeenCalledWith(m.db, "merchant-1", "msg-9", m.model);
    expect(refreshed()).toContain("/dashboard/inbox/conv-1");

    m.revalidatePath.mockClear();
    m.translateMessage.mockRejectedValueOnce(new InboxError("not_found", ["Message not found"]));
    await inbox.translateAction(form({ conversationId: "conv-1", messageId: "other-shop-msg" }));
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("orders action", () => {
  it("cancels through the shop's Stripe gateway, after the session check, and refreshes orders and the overview", async () => {
    m.cancelUnpaidOrder.mockImplementationOnce(async () => {
      m.log.push("cancel");
      return "cancelled";
    });
    const state = await orders.cancelOrderAction({ errors: [] }, form({ orderId: "order-1" }));

    expect(state).toEqual({ errors: [], cancelled: true });
    expect(m.log).toEqual(["session", "cancel"]);
    expect(m.cancelUnpaidOrder).toHaveBeenCalledWith(m.db, "merchant-1", "order-1", { gateway: m.gateway });
    expect(m.gatewayEnvs).toEqual([{ STRIPE_SHOP_SECRET_KEY: "seller-key-of-merchant-1" }]);
    // An order from a quote: its quote is cancelled and its Payment Link switched off straight away (DW-10).
    expect(m.expireQuotes).toHaveBeenCalledWith(m.db, "merchant-1");
    expect(m.deactivateClosedLinks).toHaveBeenCalledWith(m.db, m.gateway, { merchantId: "merchant-1" });
    expect(refreshed()).toEqual(["/dashboard/quotes", "/dashboard/orders", "/dashboard"]);
  });

  it("still reports the cancellation when the link can't be switched off yet; the next sweep retries", async () => {
    m.cancelUnpaidOrder.mockResolvedValueOnce("cancelled");
    m.deactivateClosedLinks.mockRejectedValueOnce(new TypeError("Stripe unreachable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await orders.cancelOrderAction({ errors: [] }, form({ orderId: "order-1" }))).toEqual({ errors: [], cancelled: true });
    expect(warn).toHaveBeenCalledWith("[orders] quote link not switched off yet: TypeError");
    warn.mockRestore();
    expect(refreshed()).toEqual(["/dashboard/quotes", "/dashboard/orders", "/dashboard"]);
  });

  it("shows why an order can't be cancelled, and refreshes nothing", async () => {
    m.cancelUnpaidOrder.mockRejectedValueOnce(
      new InboxError("validation", ["The buyer has just paid for this order; it will show as paid in a moment"]),
    );
    const state = await orders.cancelOrderAction({ errors: [] }, form({ orderId: "order-1" }));

    expect(state).toEqual({ errors: ["The buyer has just paid for this order; it will show as paid in a moment"] });
    expect(m.revalidatePath).not.toHaveBeenCalled();
    expect(m.deactivateClosedLinks).not.toHaveBeenCalled();
  });

  it("a missing order id reaches the service as empty; other errors are rethrown", async () => {
    m.cancelUnpaidOrder.mockRejectedValueOnce(new Error("Stripe unreachable"));
    await expect(orders.cancelOrderAction({ errors: [] }, form({}))).rejects.toThrow("Stripe unreachable");
    expect(m.cancelUnpaidOrder).toHaveBeenCalledWith(m.db, "merchant-1", "", { gateway: m.gateway });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("search-word actions", () => {
  it("saves for the demo merchant and reports the stored word", async () => {
    const state = await searchWords.saveSearchWordAction({ errors: [] }, form({ term: "Kaftans", expandsTo: "kurta set" }));

    expect(state).toEqual({ errors: [], saved: "kaftan" });
    expect(m.saveSynonym).toHaveBeenCalledWith(m.db, "merchant-1", { term: "Kaftans", expandsTo: "kurta set" });
    expect(refreshed()).toEqual(["/dashboard/search-words"]);
  });

  it("shows validation problems, and rethrows anything else", async () => {
    m.saveSynonym.mockRejectedValueOnce(new PimError("validation", ["Buyer's word: enter one word"]));
    expect(await searchWords.saveSearchWordAction({ errors: [] }, form({ term: "two words" }))).toEqual({
      errors: ["Buyer's word: enter one word"],
    });
    expect(m.saveSynonym).toHaveBeenLastCalledWith(m.db, "merchant-1", { term: "two words", expandsTo: "" });

    m.saveSynonym.mockRejectedValueOnce(new Error("database down"));
    await expect(searchWords.saveSearchWordAction({ errors: [] }, form({ term: "x" }))).rejects.toThrow("database down");
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("removing checks the session, then deletes within the demo merchant", async () => {
    m.deleteSynonym.mockImplementationOnce(async () => {
      m.log.push("delete");
      return true;
    });
    await searchWords.deleteSearchWordAction(form({ id: "syn-1" }));

    expect(m.log).toEqual(["session", "delete"]);
    expect(m.deleteSynonym).toHaveBeenCalledWith(m.db, "merchant-1", "syn-1");
    expect(refreshed()).toEqual(["/dashboard/search-words"]);
  });
});
