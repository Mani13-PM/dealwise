import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Quotes page's server actions (DW-10) with the session, database, Stripe
 * gateway, WhatsApp and quote service replaced by fakes. The quote rules are
 * tested against PGlite in quotes.integration.test.ts; these prove the glue:
 * the seller's session is checked before anything happens, the demo merchant
 * scopes every call, a quote refusal becomes a message on the page, any other
 * error is not swallowed, and approved quotes go out on WhatsApp with cards.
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
    gateway: { fake: "shop-gateway" },
    /** DW-15: the shop gateway must be built from the seller's keys (saved in Settings, else the environment). */
    sellerEnv: vi.fn(async (_db: unknown, merchantId: string) => ({ STRIPE_SHOP_SECRET_KEY: `seller-key-of-${merchantId}` })),
    gatewayEnvs: [] as unknown[],
    revalidatePath: vi.fn(),
    origin: "https://dash.example" as string | null,
    whatsappDeps: vi.fn(async () => ({ fake: "whatsapp-deps" })),
    deliver: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => true),
    editQuote: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
    approveQuote: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ linked: true })),
    sendQuoteLink: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
    rejectQuote: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(m.origin ? { origin: m.origin } : {}) }));
vi.mock("@/server/session", () => ({ requireSession: m.requireSession }));
vi.mock("@/server/db", () => ({ getDb: () => m.db, getDemoMerchant: m.getDemoMerchant }));
vi.mock("@/server/whatsapp", () => ({ whatsappDeps: m.whatsappDeps }));
vi.mock("@/lib/channels/whatsapp", () => ({ deliver: m.deliver }));
vi.mock("@/lib/stripe", () => ({
  shopCheckoutGateway: (env: unknown) => {
    m.gatewayEnvs.push(env);
    return m.gateway;
  },
}));
vi.mock("@/lib/settings", () => ({ sellerEnv: m.sellerEnv }));
vi.mock("@/lib/quotes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes")>()),
  editQuote: m.editQuote,
  approveQuote: m.approveQuote,
  sendQuoteLink: m.sendQuoteLink,
  rejectQuote: m.rejectQuote,
}));

const { QuoteError } = await import("@/lib/quotes");
const actions = await import("./actions");

function form(fields: Record<string, string | Blob>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

const refreshed = () => m.revalidatePath.mock.calls.map(([path]) => path);
const REFRESH = ["/dashboard/quotes/q-1", "/dashboard/quotes", "/dashboard"];

beforeEach(() => {
  vi.resetAllMocks();
  m.gatewayEnvs.length = 0;
  vi.unstubAllEnvs();
  m.log.length = 0;
  m.origin = "https://dash.example";
  m.requireSession.mockImplementation(async () => {
    m.log.push("session");
  });
  m.getDemoMerchant.mockImplementation(async () => ({ id: "merchant-1" }));
  m.whatsappDeps.mockImplementation(async () => ({ fake: "whatsapp-deps" }));
  m.deliver.mockImplementation(async () => true);
  m.editQuote.mockImplementation(async () => ({}));
  m.approveQuote.mockImplementation(async () => {
    m.log.push("approve");
    return { linked: true };
  });
  m.sendQuoteLink.mockImplementation(async () => ({}));
  m.rejectQuote.mockImplementation(async () => ({}));
});

describe("quote actions: the session comes first", () => {
  it("approve, reject, edit and send-link do nothing when the session check refuses", async () => {
    m.requireSession.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(actions.rejectQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(actions.saveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(actions.sendLinkAction({ errors: [] }, form({ quoteId: "q-1" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(m.getDemoMerchant).not.toHaveBeenCalled();
    expect(m.approveQuote).not.toHaveBeenCalled();
    expect(m.rejectQuote).not.toHaveBeenCalled();
    expect(m.editQuote).not.toHaveBeenCalled();
    expect(m.sendQuoteLink).not.toHaveBeenCalled();
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("approve", () => {
  it("approves with the shop's gateway and APP_BASE_URL, then refreshes the quote, the list and the overview", async () => {
    vi.stubEnv("APP_BASE_URL", " https://shop.example ");
    const state = await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }));
    expect(state).toEqual({ errors: [], message: "Approved. The payment link is in the buyer's chat." });
    expect(m.log).toEqual(["session", "approve"]);
    expect(m.approveQuote).toHaveBeenCalledWith(m.db, "merchant-1", "q-1", { gateway: m.gateway, appBaseUrl: "https://shop.example", sendWhatsApp: expect.any(Function) });
    expect(m.gatewayEnvs).toEqual([{ STRIPE_SHOP_SECRET_KEY: "seller-key-of-merchant-1" }]);
    expect(refreshed()).toEqual(REFRESH);
  });

  it("uses the request origin without APP_BASE_URL, then localhost", async () => {
    vi.stubEnv("APP_BASE_URL", "");
    await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }));
    expect(m.approveQuote).toHaveBeenLastCalledWith(m.db, "merchant-1", "q-1", expect.objectContaining({ appBaseUrl: "https://dash.example" }));
    m.origin = null;
    await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }));
    expect(m.approveQuote).toHaveBeenLastCalledWith(m.db, "merchant-1", "q-1", expect.objectContaining({ appBaseUrl: "http://localhost:3000" }));
  });

  it("says so when Stripe didn't make the link, so the seller can retry", async () => {
    m.approveQuote.mockResolvedValueOnce({ linked: false });
    const state = await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }));
    expect(state.message).toMatch(/Stripe didn't create the payment link/);
    expect(refreshed()).toEqual(REFRESH);
  });

  it("shows a refusal and refreshes nothing; a changed quote refreshes so the new figures show", async () => {
    m.approveQuote.mockRejectedValueOnce(new QuoteError("refused", ["Only 5 of Kurta in M, Blue in stock."]));
    expect(await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).toEqual({ errors: ["Only 5 of Kurta in M, Blue in stock."] });
    expect(m.revalidatePath).not.toHaveBeenCalled();

    m.approveQuote.mockRejectedValueOnce(new QuoteError("changed", ["The catalogue changed since this quote was saved."]));
    expect(await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).toEqual({ errors: ["The catalogue changed since this quote was saved."] });
    expect(refreshed()).toEqual(REFRESH);
  });

  it("doesn't swallow an unexpected error", async () => {
    m.approveQuote.mockRejectedValueOnce(new Error("database down"));
    await expect(actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).rejects.toThrow("database down");
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("sends on WhatsApp with deliver, which keeps the payment card, building the WhatsApp context only when needed", async () => {
    await actions.approveQuoteAction({ errors: [] }, form({ quoteId: "q-1" }));
    expect(m.whatsappDeps).not.toHaveBeenCalled();
    const [, , , opts] = m.approveQuote.mock.calls[0] as [unknown, unknown, unknown, { sendWhatsApp: (id: string, msg: unknown) => Promise<boolean> }];
    const message = { id: "msg-1", text: "Approved", cards: [{ type: "payment", url: "/pay/ABCDEFGHJKMN" }] };
    expect(await opts.sendWhatsApp("conv-1", message)).toBe(true);
    expect(m.deliver).toHaveBeenCalledWith({ fake: "whatsapp-deps" }, "conv-1", message);
  });
});

describe("send link, reject and edit", () => {
  it("retries the link with the same gateway and reports it", async () => {
    vi.stubEnv("APP_BASE_URL", "https://shop.example");
    expect(await actions.sendLinkAction({ errors: [] }, form({ quoteId: "q-1" }))).toEqual({ errors: [], message: "The payment link is in the buyer's chat." });
    expect(m.sendQuoteLink).toHaveBeenCalledWith(m.db, "merchant-1", "q-1", { gateway: m.gateway, appBaseUrl: "https://shop.example", sendWhatsApp: expect.any(Function) });
    m.sendQuoteLink.mockRejectedValueOnce(new QuoteError("link_failed", ["Stripe didn't create the Payment Link."]));
    expect(await actions.sendLinkAction({ errors: [] }, form({ quoteId: "q-1" }))).toEqual({ errors: ["Stripe didn't create the Payment Link."] });
  });

  it("rejects with the seller's message passed through untouched", async () => {
    const state = await actions.rejectQuoteAction({ errors: [] }, form({ quoteId: "q-1", message: "  Not this season  " }));
    expect(state).toEqual({ errors: [], message: "Rejected. The buyer got your message, not the quote." });
    expect(m.rejectQuote).toHaveBeenCalledWith(m.db, "merchant-1", "q-1", { message: "  Not this season  ", sendWhatsApp: expect.any(Function) });
    expect(refreshed()).toEqual(REFRESH);

    m.rejectQuote.mockRejectedValueOnce(new QuoteError("already_decided", ["This quote has already been decided."]));
    expect(await actions.rejectQuoteAction({ errors: [] }, form({ quoteId: "q-1" }))).toEqual({ errors: ["This quote has already been decided."] });
  });

  it("reads quantities per line, an empty discount as 'keep' and the note; a bad number reaches the service, which refuses it", async () => {
    const state = await actions.saveQuoteAction({ errors: [] }, form({ quoteId: "q-1", qty_line1: "30", qty_line2: "0", discountPercent: " ", sellerNote: "Stockist" }));
    expect(state).toEqual({ errors: [], message: "Saved. The buyer sees nothing until you approve." });
    expect(m.editQuote).toHaveBeenCalledWith(m.db, "merchant-1", "q-1", { quantities: { line1: 30, line2: 0 }, discountPercent: undefined, sellerNote: "Stockist" });

    await actions.saveQuoteAction({ errors: [] }, form({ quoteId: "q-1", qty_line1: "", discountPercent: "12.5" }));
    const [, , , input] = m.editQuote.mock.calls[1] as [unknown, unknown, unknown, { quantities: Record<string, number>; discountPercent: number }];
    expect(Number.isNaN(input.quantities.line1)).toBe(true);
    expect(input.discountPercent).toBe(12.5);

    m.editQuote.mockRejectedValueOnce(new QuoteError("validation", ["Each quantity must be from 0 to 500"]));
    expect(await actions.saveQuoteAction({ errors: [] }, form({ quoteId: "q-1", qty_line1: "abc" }))).toEqual({ errors: ["Each quantity must be from 0 to 500"] });
  });

  it("a missing quote id reaches the service as empty, which it refuses", async () => {
    m.rejectQuote.mockRejectedValueOnce(new QuoteError("not_found", ["Quote not found"]));
    expect(await actions.rejectQuoteAction({ errors: [] }, form({ quoteId: new Blob(["x"]) }))).toEqual({ errors: ["Quote not found"] });
    expect(m.rejectQuote).toHaveBeenCalledWith(m.db, "merchant-1", "", expect.objectContaining({ message: "" }));
  });
});
