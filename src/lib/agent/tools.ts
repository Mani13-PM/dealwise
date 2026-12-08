import { z } from "zod";
import { addToCart, CartError, getCart, setCartDiscount, setCartQuantity, startCheckout } from "@/lib/commerce";
import type { Db } from "@/lib/db/client";
import { ConversationError, missingDetails, setConversationStatus, updateLead, type Conversation, type LeadIntent } from "@/lib/conversations";
import { getCustomerContext } from "@/lib/crm";
import type { LeadDetails, MessageCard } from "@/lib/db/schema";
import { formatMoney, isCurrency, type Currency } from "@/lib/money";
import { PimError } from "@/lib/pim/errors";
import { getProductDetail, parseProductSearch } from "@/lib/pim/search";
import { smartSearch, type SearchReranker } from "@/lib/pim/smart-search";
import type { Executor } from "@/lib/pim/service";
import { createQuote, QuoteError } from "@/lib/quotes";
import { getSalesPolicy } from "@/lib/rules/policy";

/**
 * The assistant's tools: its only way to read the catalogue or change
 * anything. No tool accepts a price, a customer id, an email or a phone
 * number. Each tool reports the money amounts it returned, so the reply
 * guard can check that the assistant only quotes real figures.
 */

export interface ToolContext {
  db: Executor;
  merchantId: string;
  conversation: Conversation;
  currency: Currency;
  /** Test chats check rules but save nothing (DW-17). */
  dryRun?: boolean;
  /** Claude re-orders search results (DW-19); null keeps the lexical order. */
  reranker?: SearchReranker | null;
}

export interface ToolOutcome {
  /** JSON-able result shown to the model. */
  result: unknown;
  isError?: boolean;
  /** Product cards the reply may show. */
  cards: MessageCard[];
  /** Every money amount in the result, in minor units. */
  amounts: number[];
  /** Product names by SKU, so the reply can be matched to cards. */
  names?: Record<string, string>;
  handedOff?: boolean;
  /** Filled in by runTool, for the run log: the tool and its argument names, never values. */
  toolName?: string;
  inputKeys?: string[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  parse: z.ZodType<Record<string, unknown>>;
  run: (ctx: ToolContext, input: Record<string, unknown>) => Promise<ToolOutcome>;
}

const str = (description: string) => ({ type: "string", description });
const strList = (description: string) => ({ type: "array", items: { type: "string" }, description });

const ok = (result: unknown, extra: Partial<ToolOutcome> = {}): ToolOutcome => ({ result, cards: [], amounts: [], ...extra });
const fail = (issues: string[]): ToolOutcome => ({ result: { error: issues.join("; ") }, isError: true, cards: [], amounts: [] });

const money = (ctx: ToolContext, minor: number) => formatMoney(minor, ctx.currency, "en-US");

function cartResult(ctx: ToolContext, cart: NonNullable<Awaited<ReturnType<typeof getCart>>>) {
  return {
    cart_id: cart.id,
    currency: cart.currency,
    items: cart.lines.map((line) => ({ id: line.id, sku: line.sku, name: line.name, size: line.size, colour: line.colour, quantity: line.quantity, unit_price: money(ctx, line.unitPrice), discount_bps: line.discountBps, line_total: money(ctx, line.lineTotal) })),
    subtotal: money(ctx, cart.subtotal),
    discount_total: money(ctx, cart.discountTotal),
    total: money(ctx, cart.total),
  };
}

type CartValue = NonNullable<Awaited<ReturnType<typeof getCart>>>;

/** A cart tool's outcome. A test chat's bag was rolled back, so it gets the figures but no cart card. */
function cartOutcome(ctx: ToolContext, cart: CartValue, extra: Record<string, unknown> = {}): ToolOutcome {
  const amounts = [cart.subtotal, cart.discountTotal, cart.total, ...cart.lines.flatMap((line) => [line.unitPrice, line.lineTotal])];
  if (ctx.dryRun) return ok({ saved: false, ...extra, ...cartResult(ctx, cart), note: TEST_BAG_NOTE }, { amounts });
  return ok({ saved: true, ...extra, ...cartResult(ctx, cart) }, { cards: [{ type: "cart", orderId: cart.id }], amounts });
}

export const TEST_BAG_NOTE = "Test chat: the shop's rules allow this, but the bag was not saved and is empty again next message.";
export const TEST_CHECKOUT_NOTE = "Test chat: a payment link would be made here.";
export const TEST_QUOTE_NOTE = "Test chat: this would go to the shop owner for approval. No quote was made.";

/** Thrown to undo a rehearsal; it carries the result out of the rolled-back transaction. */
class Rehearsal extends Error {
  constructor(readonly value: unknown) {
    super("rehearsal");
  }
}

/**
 * Runs a change in a transaction and rolls it back (test chats, G21): the
 * same code checks the rules, and nothing is saved. Business errors, such as
 * a refused discount, pass through as they would in a real chat.
 */
export async function rehearse<T>(db: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  try {
    await db.transaction(async (tx) => {
      throw new Rehearsal(await work(tx as unknown as Db));
    });
  } catch (error) {
    if (error instanceof Rehearsal) return error.value as T;
    throw error;
  }
  /* v8 ignore next */
  throw new Error("A rehearsal always rolls back");
}

/** Runs a change for real, or rehearses it in a test chat. */
const change = <T>(ctx: ToolContext, work: (db: Db) => Promise<T>): Promise<T> => (ctx.dryRun ? rehearse(ctx.db as Db, work) : work(ctx.db as Db));

const LEAD_INTENTS = ["unknown", "product_enquiry", "price_enquiry", "custom_order", "bulk_order", "support"] as const;

export const TOOLS: ToolSpec[] = [
  {
    name: "add_to_cart",
    description: "Add a real catalogue item to the buyer's bag. No price is accepted; the backend applies catalogue pricing and seller rules. Ask for the exact size and colour before calling.",
    inputSchema: { type: "object", properties: { sku: str("Product SKU"), size: str("Exact size"), colour: str("Exact colour"), quantity: { type: "integer", description: "Number of pieces, 1 to 50" } }, required: ["sku", "size", "colour", "quantity"] },
    parse: z.object({ sku: z.string().trim().min(1).max(40), size: z.string().trim().min(1).max(20), colour: z.string().trim().min(1).max(60), quantity: z.number().int().min(1).max(50) }).strict(),
    async run(ctx, input) {
      const cart = await change(ctx, (db) => addToCart(db, ctx.merchantId, ctx.conversation.id, { sku: String(input.sku), size: String(input.size), colour: String(input.colour), quantity: Number(input.quantity) }));
      return cartOutcome(ctx, cart);
    },
  },
  {
    name: "update_cart_item",
    description: "Change a bag item's quantity. Set it to 0 to remove it. The backend rechecks live catalogue, stock and all pricing rules.",
    inputSchema: { type: "object", properties: { line_id: str("The line id returned by view_cart"), quantity: { type: "integer", description: "Quantity from 0 to 50; zero removes the item" } }, required: ["line_id", "quantity"] },
    parse: z.object({ line_id: z.string().uuid(), quantity: z.number().int().min(0).max(50) }).strict(),
    async run(ctx, input) {
      const cart = await change(ctx, (db) => setCartQuantity(db, ctx.merchantId, ctx.conversation.id, String(input.line_id), Number(input.quantity)));
      return cartOutcome(ctx, cart);
    },
  },
  {
    name: "view_cart",
    description: "Show the current buyer's bag, including each item and every amount. It never creates or changes a bag.",
    inputSchema: { type: "object", properties: {} },
    parse: z.object({}).strict(),
    async run(ctx) {
      const cart = await getCart(ctx.db as Db, ctx.merchantId, ctx.conversation.id);
      return ok(cart ? { empty: false, ...cartResult(ctx, cart) } : { empty: true, items: [], total: money(ctx, 0) }, cart ? { cards: [{ type: "cart", orderId: cart.id }], amounts: [cart.subtotal, cart.discountTotal, cart.total, ...cart.lines.flatMap((line) => [line.unitPrice, line.lineTotal])] } : {});
    },
  },
  {
    name: "apply_discount",
    description: "Apply a discount the buyer asked for. Defaults to the shop's automatic limit. The shop's rules decide whether it can be applied; this can only be used once per bag.",
    inputSchema: { type: "object", properties: { percent: { type: "number", description: "Requested percent discount; omit to use the automatic limit" } } },
    parse: z.object({ percent: z.number().min(0).max(90).optional() }).strict(),
    async run(ctx, input) {
      const policy = await getSalesPolicy(ctx.db, ctx.merchantId);
      const percent = input.percent === undefined ? policy.maxAutoDiscountBps / 100 : Number(input.percent);
      const cart = await change(ctx, (db) => setCartDiscount(db, ctx.merchantId, ctx.conversation.id, percent));
      return cartOutcome(ctx, cart, { applied_percent: percent });
    },
  },
  {
    name: "checkout",
    description: "Start checkout for this buyer's allowed bag. Returns a secure /pay link. Never make up a link or a price.",
    inputSchema: { type: "object", properties: {} },
    parse: z.object({}).strict(),
    async run(ctx) {
      if (ctx.dryRun) return ok({ saved: false, checkout_started: false, note: TEST_CHECKOUT_NOTE });
      const result = await startCheckout(ctx.db as Db, ctx.merchantId, ctx.conversation.id);
      return ok({ checkout_started: true, total: money(ctx, result.cart.total), item_count: result.cart.lines.reduce((sum, line) => sum + line.quantity, 0), payment_path: `/pay/${result.payCode}` }, {
        cards: [{ type: "payment", url: `/pay/${result.payCode}` }],
        amounts: [result.cart.subtotal, result.cart.discountTotal, result.cart.total, ...result.cart.lines.flatMap((line) => [line.unitPrice, line.lineTotal])],
      });
    },
  },
  {
    name: "request_quote",
    description:
      "Ask the shop owner for a quote: bulk or wholesale orders, a lower price than the bag allows, or customisation. Pass the exact items, or omit items to quote the buyer's bag. The shop's rules price it; the owner approves it in the dashboard, and the buyer then gets a payment link here. Never state a quote price or promise approval. A request the rules refuse comes back with the reason; one that needs no approval should go in the bag instead.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          description: "Each item: product SKU, exact size and colour, and quantity. Omit to quote the bag.",
          items: { type: "object", properties: { sku: str("Product SKU"), size: str("Exact size"), colour: str("Exact colour"), quantity: { type: "integer", description: "Pieces, 1 to 500" } }, required: ["sku", "size", "colour", "quantity"] },
        },
        discount_percent: { type: "number", description: "The discount the buyer asked for, if they named one" },
        special_price: { type: "boolean", description: "True if they asked for a better price without a number" },
        bulk: { type: "boolean", description: "True if they asked for bulk or wholesale pricing" },
        customisation: str("Changes they want to a design (colour, fit, embroidery), if any"),
      },
    },
    parse: z
      .object({
        items: z.array(z.object({ sku: z.string().trim().min(1).max(40), size: z.string().trim().min(1).max(20), colour: z.string().trim().min(1).max(60), quantity: z.number().int().min(1).max(500) }).strict()).min(1).max(20).optional(),
        discount_percent: z.number().min(0).max(90).optional(),
        special_price: z.boolean().optional(),
        bulk: z.boolean().optional(),
        customisation: z.string().trim().max(1000).optional(),
      })
      .strict(),
    async run(ctx, input) {
      const items = input.items as { sku: string; size: string; colour: string; quantity: number }[] | undefined;
      const { quote, handedOff } = await change(ctx, (db) =>
        createQuote(db, ctx.merchantId, ctx.conversation.id, {
          lines: items,
          requestedPercent: input.discount_percent as number | undefined,
          specialPrice: input.special_price as boolean | undefined,
          bulk: input.bulk as boolean | undefined,
          buyerNote: input.customisation as string | undefined,
        }),
      );
      // A test chat's quote was rolled back: the rules sent it for approval, but there's no quote and no handoff.
      if (ctx.dryRun) return ok({ saved: false, sent_to_shop: false, needs_approval: true, note: TEST_QUOTE_NOTE });
      // Status only: the buyer sees no price until the owner approves.
      return ok(
        { sent_to_shop: true, quote_number: quote.number, status: "waiting for the shop owner's approval", note: "Tell the buyer the shop owner will review it and the payment link will arrive in this chat. Don't mention any price." },
        { cards: [{ type: "quote", quoteId: quote.id }], handedOff },
      );
    },
  },
  {
    name: "search_products",
    description:
      "Search the shop's catalogue. Returns up to 6 products that are active and can be bought now, with prices. Use it before recommending anything; never describe a product that this tool or get_product did not return.",
    inputSchema: {
      type: "object",
      properties: {
        query: str("Free text, e.g. 'pink lehenga for a sangeet'"),
        category: str("A category such as lehenga, anarkali, saree, kurta set"),
        size: str("A size such as S, M, L"),
        colour: str("A colour"),
        occasion: str("An occasion such as wedding, sangeet, festive"),
        max_price: { type: "number", description: "Highest price per piece in US dollars" },
        ship_to: str("Two-letter code of the country the buyer wants delivery to, if they said, e.g. US"),
      },
    },
    parse: z
      .object({
        query: z.string().max(200).optional(),
        category: z.string().max(60).optional(),
        size: z.string().max(20).optional(),
        colour: z.string().max(60).optional(),
        occasion: z.string().max(60).optional(),
        max_price: z.number().positive().max(100_000).optional(),
        ship_to: z.string().max(2).optional(),
      })
      .strict(),
    async run(ctx, input) {
      const search = parseProductSearch(
        { q: input.query, category: input.category, size: input.size, colour: input.colour, occasion: input.occasion, maxPrice: input.max_price, destination: input.ship_to, limit: 6 },
        ctx.currency,
      );
      const { products, delivers } = await smartSearch(ctx.db, ctx.merchantId, search, { reranker: ctx.reranker });
      if (!delivers) return ok({ count: 0, products: [], note: "The shop doesn't deliver to that country. Say so and offer to pass the request to the shop owner." });
      return ok(
        {
          count: products.length,
          products: products.map((p) => ({
            sku: p.sku,
            name: p.name,
            category: p.category,
            price: p.priceFormatted,
            colours: p.colours,
            occasions: p.occasions,
            sizes_available: p.sizesAvailable,
            availability: p.availability,
            made_to_order: p.madeToOrder,
            lead_time_days: p.leadTimeDays,
            ...(p.reason ? { why: p.reason } : {}),
          })),
        },
        {
          cards: products.map((p) => ({ type: "product", sku: p.sku, ...(p.reason ? { reason: p.reason } : {}) })),
          amounts: products.map((p) => p.price),
          names: Object.fromEntries(products.map((p) => [p.sku, p.name])),
        },
      );
    },
  },
  {
    name: "get_product",
    description: "Full details of one product by SKU: description, fabric, sizes and colours in stock, price and lead time.",
    inputSchema: { type: "object", properties: { sku: str("The product SKU, e.g. LG-102") }, required: ["sku"] },
    parse: z.object({ sku: z.string().min(1).max(40) }).strict(),
    async run(ctx, input) {
      const product = await getProductDetail(ctx.db, ctx.merchantId, String(input.sku).trim().toUpperCase());
      if (!product) return ok({ found: false, note: "No product with that SKU. Say so; don't guess." });
      return ok(
        {
          found: true,
          sku: product.sku,
          name: product.name,
          category: product.category,
          price: product.priceFormatted,
          description: product.description,
          fabric: product.fabric,
          style: product.style,
          occasions: product.occasions,
          made_to_order: product.madeToOrder,
          lead_time_days: product.leadTimeDays,
          attributes: product.attributes.map((a) => `${a.label}: ${a.value}`),
          variants: product.variants.map((v) => ({ size: v.size, colour: v.colour, available: v.available, low_stock: v.lowStock })),
        },
        { cards: [{ type: "product", sku: product.sku }], amounts: [product.price], names: { [product.sku]: product.name } },
      );
    },
  },
  {
    name: "get_my_customer_context",
    description:
      "The signed-in buyer's own profile and past orders. Takes no input: it only works when the website sign-in or WhatsApp number identifies the buyer. A name or email typed in chat does not identify anyone.",
    inputSchema: { type: "object", properties: {} },
    parse: z.object({}).strict(),
    async run(ctx) {
      if (!ctx.conversation.customerId) {
        return ok({ identified: false, note: "Guest. If they want their order history or saved sizes, ask them to sign in on the website." });
      }
      const context = await getCustomerContext(ctx.db, ctx.merchantId, ctx.conversation.customerId);
      if (!context) return ok({ identified: false });
      return ok(
        {
          identified: true,
          name: context.customer.name,
          type: context.customer.type,
          preferences: context.customer.preferences,
          paid_orders: context.paidOrderCount,
          orders: context.orders.slice(0, 5).map((o) => ({
            number: o.number,
            status: o.status,
            total: money(ctx, o.total),
            items: o.lines.map((l) => `${l.name} (${l.size}, ${l.colour}) × ${l.quantity}`),
          })),
        },
        { amounts: context.orders.slice(0, 5).map((o) => o.total) },
      );
    },
  },
  {
    name: "update_lead",
    description:
      "Save what the buyer has told you about what they want, so you don't ask twice. Returns the lead stage and the details still missing, in the order to ask for them.",
    inputSchema: {
      type: "object",
      properties: {
        intent: { type: "string", enum: [...LEAD_INTENTS] },
        occasion: str("e.g. wedding, sangeet"),
        style: str("e.g. lehenga, anarkali"),
        colours: strList("Colours they like"),
        sizes: strList("Their sizes, e.g. M"),
        budget_usd: { type: "number", description: "Budget per piece in US dollars" },
        quantity: { type: "integer", description: "Number of pieces" },
        needed_by: str("Date needed, YYYY-MM-DD"),
        destination_country: str("Two-letter country code, e.g. US"),
        customisation: str("Changes they want to a design"),
        notes: str("Anything else useful for the shop"),
      },
    },
    parse: z
      .object({
        intent: z.enum(LEAD_INTENTS).optional(),
        occasion: z.string().optional(),
        style: z.string().optional(),
        colours: z.array(z.string()).optional(),
        sizes: z.array(z.string()).optional(),
        budget_usd: z.number().min(0).max(1_000_000).optional(),
        quantity: z.number().int().optional(),
        needed_by: z.string().optional(),
        destination_country: z.string().optional(),
        customisation: z.string().optional(),
        notes: z.string().optional(),
      })
      .strict(),
    async run(ctx, input) {
      const details: LeadDetails = {
        occasion: input.occasion as string | undefined,
        style: input.style as string | undefined,
        colours: input.colours as string[] | undefined,
        sizes: input.sizes as string[] | undefined,
        budgetMinor: input.budget_usd === undefined ? undefined : Math.round(Number(input.budget_usd) * 100),
        quantity: input.quantity as number | undefined,
        neededBy: input.needed_by as string | undefined,
        destinationCountry: input.destination_country as string | undefined,
        customisation: input.customisation as string | undefined,
        notes: input.notes as string | undefined,
      };
      const clean = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined));
      if (ctx.dryRun) return ok({ saved: false, note: "Test chat: nothing saved" });
      const lead = await updateLead(ctx.db, ctx.merchantId, ctx.conversation.id, { intent: input.intent as LeadIntent | undefined, details: clean });
      return ok({ stage: lead.stage, still_missing: missingDetails(lead.details) }, { amounts: details.budgetMinor === undefined ? [] : [details.budgetMinor] });
    },
  },
  {
    name: "handoff_to_seller",
    description:
      "Hand the chat to the shop owner. Use it when the buyer asks for a person, or when you can't help. Tell the buyer the owner will reply here.",
    inputSchema: { type: "object", properties: { reason: str("One short line for the owner") }, required: ["reason"] },
    parse: z.object({ reason: z.string().min(1).max(300) }).strict(),
    async run(ctx) {
      if (!ctx.dryRun) await setConversationStatus(ctx.db, ctx.merchantId, ctx.conversation.id, "seller");
      return ok({ handed_off: true }, { handedOff: true });
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Validates and runs one tool call. Bad input or a business error comes back as an error result, never a throw. */
export async function runTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<ToolOutcome> {
  const inputKeys = rawInput && typeof rawInput === "object" ? Object.keys(rawInput).slice(0, 20) : [];
  const tag = (outcome: ToolOutcome): ToolOutcome => ({ ...outcome, toolName: name.slice(0, 60), inputKeys });
  const tool = BY_NAME.get(name);
  if (!tool) return tag(fail([`Unknown tool ${name}`]));
  const parsed = tool.parse.safeParse(rawInput ?? {});
  if (!parsed.success) return tag(fail(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`)));
  try {
    return tag(await tool.run(ctx, parsed.data));
  } catch (error) {
      if (error instanceof PimError || error instanceof ConversationError) return tag(fail(error.issues));
      if (error instanceof CartError) return tag(fail([error.message]));
      if (error instanceof QuoteError) return tag(fail(error.issues));
    throw error;
  }
}

export function shopCurrency(code: string): Currency {
  if (!isCurrency(code)) throw new Error(`Unsupported shop currency ${code}`);
  return code;
}
