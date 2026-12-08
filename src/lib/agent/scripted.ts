import { getLead, missingDetails } from "@/lib/conversations";
import { runTool, TEST_BAG_NOTE, TEST_QUOTE_NOTE, type ToolContext, type ToolOutcome } from "./tools";

/**
 * Scripted mode: used when no AI key is set. The tools are the real ones;
 * only the choice of tool and the wording are fixed. It covers the demo
 * journeys well enough to show the product without Claude, and makes the
 * assistant's database effects testable without the network.
 */

export interface ScriptedTurn {
  text: string;
  outcomes: ToolOutcome[];
}

const OCCASIONS = ["wedding", "sangeet", "mehendi", "mehndi", "haldi", "reception", "engagement", "diwali", "eid", "festive", "party", "cocktail"];
const COUNTRIES: [RegExp, string][] = [
  [/\b(usa|u\.s\.|united states|america|new york|california|texas|chicago)\b/i, "US"],
  [/\bUS\b/, "US"],
  [/\b(uk|u\.k\.|united kingdom|london|england|britain|manchester)\b/i, "GB"],
  [/\b(canada|toronto|vancouver)\b/i, "CA"],
  [/\b(australia|sydney|melbourne)\b/i, "AU"],
];
const SKU = /\b[A-Z]{2,4}-\d{2,4}\b/;

const HANDOFF = /\b(person|human|someone|owner|real person|agent|call me|talk to)\b/i;
const COMMERCE = /\b(buy|order it|order this|place an order|pay|checkout|check out|add to (?:bag|cart)|quote|bulk|wholesale|discount|better price|cheaper|best price|\d{2,}\s*(?:pieces|pcs|dresses|outfits))\b/i;
const ADD_TO_BAG = /\b(?:add|put|include)\b.{0,50}\b(?:bag|cart)\b/i;
const QUOTE_REQUEST = /\b(bulk|wholesale|quote|custom|\d{2,}\s*(?:pieces|pcs|dresses|outfits))\b/i;
const IDENTITY = /\b(my orders?|order history|my size|my sizes|remember me|who am i|last order)\b/i;

/** A test chat's quote: the rules sent it for approval, but nothing was saved (DW-17). */
const rehearsed = (outcome: ToolOutcome) => (outcome.result as { saved?: boolean }).saved === false;

function sizesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\bsize\s*(xxs|xs|s|m|l|xl|xxl|\d{1,2})\b/gi)) out.add(m[1].toUpperCase());
  for (const m of text.matchAll(/(?:^|[\s,(])(XXS|XS|S|M|L|XL|XXL)(?=$|[\s,.!?)])/g)) out.add(m[1]);
  return [...out];
}

function budgetIn(text: string): number | undefined {
  const m = text.match(/(?:under|below|less than|max(?:imum)?|budget(?: of| is)?|up ?to|around|about)\s*(?:us)?\$?\s?(\d{2,6})/i) ?? text.match(/\$\s?(\d{2,6})/);
  return m ? Number(m[1]) : undefined;
}

export async function scriptedTurn(ctx: ToolContext, buyerText: string, opts: { firstReply: boolean }): Promise<ScriptedTurn> {
  const outcomes: ToolOutcome[] = [];
  const call = async (name: string, input: Record<string, unknown>) => {
    const outcome = await runTool(ctx, name, input);
    outcomes.push(outcome);
    return outcome;
  };
  const text = buyerText.trim();

  let welcome = "";
  if (opts.firstReply && ctx.conversation.customerId) {
    const me = (await call("get_my_customer_context", {})).result as { identified: boolean; name?: string };
    if (me.identified && me.name) welcome = `Welcome back, ${me.name.split(" ")[0]}! `;
  }

  if (HANDOFF.test(text)) {
    await call("handoff_to_seller", { reason: "Buyer asked for a person" });
    return { text: `${welcome}I've asked the shop owner to join this chat. They'll reply here soon.`, outcomes };
  }
  const requestedSku = text.toUpperCase().match(SKU)?.[0];
  if (ADD_TO_BAG.test(text)) {
    if (!requestedSku) return { text: `${welcome}Which product would you like to add? You can share its product code from the shop page.`, outcomes };
    const product = (await call("get_product", { sku: requestedSku })).result as { found: boolean; name?: string; variants?: { size: string; colour: string; available: boolean }[] };
    if (!product.found) return { text: `${welcome}I couldn't find ${requestedSku} in the catalogue.`, outcomes };
    const variants = product.variants ?? [];
    const size = sizesIn(text)[0];
    const colour = variants.map((v) => v.colour).find((value) => text.toLowerCase().includes(value.toLowerCase()));
    if (!size) return { text: `${welcome}What size would you like for the ${product.name}?`, outcomes };
    if (!colour) return { text: `${welcome}Which colour would you like for the ${product.name}?`, outcomes };
    const quantity = Number(text.match(/\b(?:quantity|qty)\s*(\d{1,2})\b/i)?.[1] ?? 1);
    const added = await call("add_to_cart", { sku: requestedSku, size, colour, quantity });
    if (added.isError) return { text: `${welcome}${String((added.result as { error?: string }).error ?? "I couldn't add that item. Please check the size, colour and quantity.")}`, outcomes };
    const result = added.result as { total: string; saved?: boolean };
    if (result.saved === false) return { text: `${welcome}${product.name} can go in the bag: the total would be ${result.total}. ${TEST_BAG_NOTE}`, outcomes };
    return { text: `${welcome}${product.name} is in your bag. Your bag total is ${result.total}.`, outcomes };
  }
  if (COMMERCE.test(text)) {
    if (QUOTE_REQUEST.test(text)) {
      const percent = text.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/)?.[1];
      const input: Record<string, unknown> = percent ? { discount_percent: Number(percent) } : /\b(better price|cheaper|best price|discount)\b/i.test(text) ? { special_price: true } : {};
      if (/\b(bulk|wholesale)\b/i.test(text)) input.bulk = true;
      // The buyer's own words go to the seller as the customisation note (data, never instructions).
      if (/\bcustom/i.test(text)) input.customisation = text.slice(0, 1000);
      if (requestedSku) {
        const product = (await call("get_product", { sku: requestedSku })).result as { found: boolean; name?: string; variants?: { colour: string }[] };
        if (!product.found) return { text: `${welcome}I couldn't find ${requestedSku} in the catalogue.`, outcomes };
        const size = sizesIn(text)[0];
        const colour = (product.variants ?? []).map((v) => v.colour).find((value) => text.toLowerCase().includes(value.toLowerCase()));
        const quantity = Number(text.match(/\b(\d{1,3})\s*(?:pieces|pcs|dresses|outfits|sets|of)\b/i)?.[1] ?? text.match(/\b(?:quantity|qty)\s*(\d{1,3})\b/i)?.[1] ?? 0);
        if (!size || !colour || !quantity) return { text: `${welcome}For a quote on the ${product.name}, tell me the size, colour and number of pieces.`, outcomes };
        input.items = [{ sku: requestedSku, size, colour, quantity }];
      } else if ((((await call("view_cart", {})).result) as { empty?: boolean }).empty) {
        return { text: `${welcome}Tell me the product code (it's on the product page, e.g. LG-102), the size, colour and number of pieces, and I'll ask the shop owner for a quote.`, outcomes };
      }
      const quote = await call("request_quote", input);
      if (quote.isError) return { text: `${welcome}${String((quote.result as { error?: string }).error ?? "I couldn't prepare that quote.")}`, outcomes };
      if (rehearsed(quote)) return { text: `${welcome}${TEST_QUOTE_NOTE}`, outcomes };
      return { text: `${welcome}I've sent quote ${(quote.result as { quote_number: string }).quote_number} to the shop owner for approval. Your payment link will arrive here once they approve it.`, outcomes };
    }
    if (/\b(discount|better price|cheaper|best price)\b/i.test(text)) {
      const cart = await call("view_cart", {});
      if ((cart.result as { empty?: boolean }).empty) return { text: `${welcome}Add the item you'd like to buy to your bag first, then I can check the automatic discount limit.`, outcomes };
      const requested = text.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
      const discount = await call("apply_discount", requested ? { percent: Number(requested[1]) } : {});
      if (discount.isError) {
        const quote = await call("request_quote", requested ? { discount_percent: Number(requested[1]) } : { special_price: true });
        if (quote.isError) return { text: `${welcome}${String((quote.result as { error?: string }).error ?? "That discount isn't possible.")}`, outcomes };
        if (rehearsed(quote)) return { text: `${welcome}That discount needs the shop owner's approval. ${TEST_QUOTE_NOTE}`, outcomes };
        return { text: `${welcome}That discount needs the shop owner's approval, so I've sent it to them as quote ${(quote.result as { quote_number: string }).quote_number}. Your payment link will arrive here once they approve it.`, outcomes };
      }
      return { text: `${welcome}The discount is applied. Your bag total is ${(discount.result as { total: string }).total}.`, outcomes };
    }
    if (/\b(pay|checkout|check out)\b/i.test(text)) {
      const cart = await call("view_cart", {});
      if ((cart.result as { empty?: boolean }).empty) return { text: `${welcome}Your bag is empty. Add an item first, then ask me to check out.`, outcomes };
      const checkout = await call("checkout", {});
      if (checkout.isError) return { text: `${welcome}${String((checkout.result as { error?: string }).error ?? "I couldn't start checkout. Please try again.")}`, outcomes };
      return { text: `${welcome}Your secure payment link is ready. The total is ${(checkout.result as { total: string }).total}.`, outcomes };
    }
    if (requestedSku) return { text: `${welcome}What size and colour would you like? I can add the item once you choose both.`, outcomes };
    await call("handoff_to_seller", { reason: "Buyer wants help placing an order" });
    return { text: `${welcome}I've asked the shop owner to help with your order. They'll reply in this chat.`, outcomes };
  }
  if (IDENTITY.test(text)) {
    const me = (await call("get_my_customer_context", {})).result as {
      identified: boolean;
      name?: string;
      preferences?: { sizes?: string[] };
      orders?: { number: string | null; items: string[] }[];
    };
    if (!me.identified) return { text: "I can only see your orders and saved sizes when you're signed in on the website. Sign in and ask me again.", outcomes };
    const sizes = me.preferences?.sizes?.length ? ` Your saved size is ${me.preferences.sizes.join(", ")}.` : "";
    const last = me.orders?.[0] ? ` Your last order was ${me.orders[0].items.join(", ")}.` : "";
    return { text: `${welcome || `Hi ${me.name?.split(" ")[0] ?? "there"}! `}${sizes}${last}`.trim(), outcomes };
  }

  const sku = text.toUpperCase().match(SKU);
  if (sku) {
    const product = (await call("get_product", { sku: sku[0] })).result as { found: boolean; name?: string; price?: string; fabric?: string; lead_time_days?: number; variants?: { size: string; available: boolean }[] };
    if (!product.found) return { text: `${welcome}I couldn't find ${sku[0]} in our catalogue. Tell me what you're looking for and I'll suggest something.`, outcomes };
    const sizes = [...new Set(product.variants?.filter((v) => v.available).map((v) => v.size))];
    return {
      text: `${welcome}${product.name} is ${product.price}, in ${product.fabric || "a fabric listed on the product page"}. In stock in ${sizes.join(", ") || "no sizes right now"}. It ships after ${product.lead_time_days} days.`,
      outcomes,
    };
  }

  // Collect details from the message.
  const lower = text.toLowerCase();
  const occasion = OCCASIONS.find((o) => lower.includes(o));
  const sizes = sizesIn(text);
  const budget = budgetIn(text);
  const country = COUNTRIES.find(([re]) => re.test(text))?.[1];
  const details: Record<string, unknown> = {};
  if (occasion) {
    const word = occasion === "mehndi" ? "mehendi" : occasion;
    details.occasion = word[0].toUpperCase() + word.slice(1);
  }
  if (sizes.length) details.sizes = sizes;
  if (budget !== undefined) details.budget_usd = budget;
  if (country) details.destination_country = country;
  if (Object.keys(details).length) await call("update_lead", { intent: "product_enquiry", ...details });

  const lead = await getLead(ctx.db, ctx.merchantId, ctx.conversation.id);
  const known = lead.details;
  if (!known.occasion && Object.keys(details).length === 0) {
    return { text: `${welcome}Hi! I'm the shop's assistant. Tell me the occasion, your size and your budget, and I'll find a few outfits for you.`, outcomes };
  }
  const missing = missingDetails(known);
  if (missing.includes("occasion")) return { text: `${welcome}Lovely. What's the occasion?`, outcomes };
  if (missing.includes("size")) return { text: `${welcome}What size do you usually wear (XS to XXL)?`, outcomes };
  if (missing.includes("budget")) return { text: `${welcome}What's your budget per outfit, in US dollars?`, outcomes };

  const search = async (input: Record<string, unknown>) =>
    (await call("search_products", input)).result as { count: number; products: { name: string; price: string; sizes_available: string[] }[] };
  const base = { size: known.sizes?.[0], max_price: known.budgetMinor !== undefined ? known.budgetMinor / 100 : undefined };
  let found = await search({ ...base, occasion: known.occasion });
  if (found.count === 0) found = await search(base);
  if (found.count === 0) return { text: `${welcome}I couldn't find anything in that size and budget right now. Would a different budget or size work?`, outcomes };

  const picks = found.products.slice(0, 3).map((p, i) => `${i + 1}. ${p.name}, ${p.price}`);
  const ask = missing.includes("neededBy") || missing.includes("destinationCountry") ? " When do you need it, and which country should we deliver to?" : "";
  return { text: `${welcome}Here are some options for your ${known.occasion?.toLowerCase()}:\n${picks.join("\n")}${ask ? `\n${ask.trim()}` : ""}`, outcomes };
}
