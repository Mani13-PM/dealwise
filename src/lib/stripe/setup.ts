import type Stripe from "stripe";
import { FREE_DELIVERY_METADATA } from "./gateway";

/**
 * `pnpm stripe:setup`: finds the Stripe objects Dealwise needs and creates
 * only the missing ones, so running it twice changes nothing. The meter,
 * product and price live in Dealwise's billing account; the shipping rate
 * and webhook endpoint in the seller's account (one sandbox in the demo).
 */

export const METER_EVENT_NAME = "dealwise_order_paid";
export const USAGE_PRODUCT_ID = "dealwise_usage";
export const PRICE_LOOKUP_KEY = "dealwise_order_paid_day";
export const WEBHOOK_PATH = "/api/webhooks/stripe";

/** Events handled by DW-11 (buyer payments) and DW-12 (usage billing). */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "payment_intent.payment_failed",
  "charge.refunded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.finalized",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

export interface FoundOrCreated {
  id: string;
  created: boolean;
}

export interface SetupGateway {
  findMeter(eventName: string): Promise<string | null>;
  createMeter(eventName: string): Promise<string>;
  findProduct(id: string): Promise<string | null>;
  createProduct(id: string): Promise<string>;
  findPrice(lookupKey: string): Promise<string | null>;
  createPrice(lookupKey: string, productId: string, meterId: string, interval: "day" | "month"): Promise<string>;
  findFreeShippingRate(): Promise<string | null>;
  createFreeShippingRate(): Promise<string>;
  findWebhook(url: string): Promise<string | null>;
  updateWebhook(id: string, events: readonly string[]): Promise<void>;
  /** Returns the endpoint id; the signing secret is only shown once, so it goes to the console, never to logs or files. */
  createWebhook(url: string, events: readonly string[]): Promise<{ id: string; secret: string | null }>;
}

export interface SetupResult {
  meter: FoundOrCreated;
  product: FoundOrCreated;
  price: FoundOrCreated;
  shippingRate: FoundOrCreated;
  /** Null when APP_BASE_URL isn't a public https address. */
  webhook: (FoundOrCreated & { secret: string | null }) | null;
}

/** True for an address Stripe can deliver webhooks to. */
export function isPublicHttps(appBaseUrl: string | undefined): boolean {
  if (!appBaseUrl) return false;
  try {
    const url = new URL(appBaseUrl);
    return url.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

async function findOrCreate(find: () => Promise<string | null>, create: () => Promise<string>): Promise<FoundOrCreated> {
  const found = await find();
  return found ? { id: found, created: false } : { id: await create(), created: true };
}

export async function runStripeSetup(gateway: SetupGateway, opts: { appBaseUrl?: string; interval?: "day" | "month" } = {}): Promise<SetupResult> {
  const meter = await findOrCreate(
    () => gateway.findMeter(METER_EVENT_NAME),
    () => gateway.createMeter(METER_EVENT_NAME),
  );
  const product = await findOrCreate(
    () => gateway.findProduct(USAGE_PRODUCT_ID),
    () => gateway.createProduct(USAGE_PRODUCT_ID),
  );
  const price = await findOrCreate(
    () => gateway.findPrice(PRICE_LOOKUP_KEY),
    () => gateway.createPrice(PRICE_LOOKUP_KEY, product.id, meter.id, opts.interval ?? "day"),
  );
  const shippingRate = await findOrCreate(
    () => gateway.findFreeShippingRate(),
    () => gateway.createFreeShippingRate(),
  );

  let webhook: SetupResult["webhook"] = null;
  if (isPublicHttps(opts.appBaseUrl)) {
    const url = new URL(WEBHOOK_PATH, opts.appBaseUrl).toString();
    const existing = await gateway.findWebhook(url);
    if (existing) {
      await gateway.updateWebhook(existing, WEBHOOK_EVENTS);
      webhook = { id: existing, created: false, secret: null };
    }
    else {
      const made = await gateway.createWebhook(url, WEBHOOK_EVENTS);
      webhook = { id: made.id, created: true, secret: made.secret };
    }
  }
  return { meter, product, price, shippingRate, webhook };
}

/** The real thing: `billing` holds the meter, product and price; `shop` the shipping rate and webhook. */
export function stripeSetupGateway(billing: Stripe, shop: Stripe): SetupGateway {
  return {
    async findMeter(eventName) {
      for await (const meter of billing.billing.meters.list({ status: "active", limit: 100 })) {
        if (meter.event_name === eventName) return meter.id;
      }
      return null;
    },
    async createMeter(eventName) {
      const meter = await billing.billing.meters.create({
        display_name: "Dealwise paid orders",
        event_name: eventName,
        default_aggregation: { formula: "sum" },
        customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
        value_settings: { event_payload_key: "value" },
      });
      return meter.id;
    },
    async findProduct(id) {
      try {
        return (await billing.products.retrieve(id)).id;
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 404) return null;
        throw error;
      }
    },
    async createProduct(id) {
      return (await billing.products.create({ id, name: "Dealwise paid orders" })).id;
    },
    async findPrice(lookupKey) {
      const prices = await billing.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
      return prices.data[0]?.id ?? null;
    },
    async createPrice(lookupKey, productId, meterId, interval) {
      const price = await billing.prices.create({
        product: productId,
        currency: "usd",
        unit_amount: 50,
        lookup_key: lookupKey,
        recurring: { interval, usage_type: "metered", meter: meterId },
      });
      return price.id;
    },
    async findFreeShippingRate() {
      for await (const rate of shop.shippingRates.list({ active: true, limit: 100 })) {
        if (rate.metadata?.dealwise === FREE_DELIVERY_METADATA.dealwise) return rate.id;
      }
      return null;
    },
    async createFreeShippingRate() {
      const rate = await shop.shippingRates.create({
        display_name: "Free delivery",
        type: "fixed_amount",
        fixed_amount: { amount: 0, currency: "usd" },
        delivery_estimate: { minimum: { unit: "business_day", value: 7 }, maximum: { unit: "business_day", value: 21 } },
        metadata: { ...FREE_DELIVERY_METADATA },
      });
      return rate.id;
    },
    async findWebhook(url) {
      for await (const endpoint of shop.webhookEndpoints.list({ limit: 100 })) {
        if (endpoint.url === url) return endpoint.id;
      }
      return null;
    },
    async updateWebhook(id, events) {
      await shop.webhookEndpoints.update(id, { enabled_events: [...events] as Stripe.WebhookEndpointUpdateParams.EnabledEvent[] });
    },
    async createWebhook(url, events) {
      const endpoint = await shop.webhookEndpoints.create({ url, enabled_events: [...events] as Stripe.WebhookEndpointCreateParams.EnabledEvent[] });
      return { id: endpoint.id, secret: endpoint.secret ?? null };
    },
  };
}

/** An in-memory Stripe account for tests: remembers what was created and counts the creates. */
export class FakeSetupGateway implements SetupGateway {
  readonly creates: string[] = [];
  readonly webhookUpdates: { id: string; events: readonly string[] }[] = [];
  private meters = new Map<string, string>();
  private products = new Set<string>();
  private prices = new Map<string, string>();
  private shippingRate: string | null = null;
  private webhooks = new Map<string, string>();

  constructor(existing: { meter?: boolean; product?: boolean; price?: boolean } = {}) {
    if (existing.meter) this.meters.set(METER_EVENT_NAME, "mtr_existing");
    if (existing.product) this.products.add(USAGE_PRODUCT_ID);
    if (existing.price) this.prices.set(PRICE_LOOKUP_KEY, "price_existing");
  }

  async findMeter(eventName: string) {
    return this.meters.get(eventName) ?? null;
  }
  async createMeter(eventName: string) {
    this.creates.push("meter");
    this.meters.set(eventName, `mtr_${this.creates.length}`);
    return this.meters.get(eventName)!;
  }
  async findProduct(id: string) {
    return this.products.has(id) ? id : null;
  }
  async createProduct(id: string) {
    this.creates.push("product");
    this.products.add(id);
    return id;
  }
  async findPrice(lookupKey: string) {
    return this.prices.get(lookupKey) ?? null;
  }
  async createPrice(lookupKey: string) {
    this.creates.push("price");
    this.prices.set(lookupKey, `price_${this.creates.length}`);
    return this.prices.get(lookupKey)!;
  }
  async findFreeShippingRate() {
    return this.shippingRate;
  }
  async createFreeShippingRate() {
    this.creates.push("shipping_rate");
    this.shippingRate = `shr_${this.creates.length}`;
    return this.shippingRate;
  }
  async findWebhook(url: string) {
    return this.webhooks.get(url) ?? null;
  }
  async updateWebhook(id: string, events: readonly string[]) {
    this.webhookUpdates.push({ id, events: [...events] });
  }
  async createWebhook(url: string) {
    this.creates.push("webhook");
    this.webhooks.set(url, `we_${this.creates.length}`);
    return { id: this.webhooks.get(url)!, secret: "whsec_fake_for_tests" };
  }
}
