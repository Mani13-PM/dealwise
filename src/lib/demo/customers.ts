import { and, eq } from "drizzle-orm";
import { nextNumber } from "@/lib/commerce/numbers";
import type { Db } from "@/lib/db/client";
import { customers, orderLineItems, orders, type CustomerPreferences } from "@/lib/db/schema";
import { applyBasisPointsHalfUp } from "@/lib/money";
import type { ProductSummary } from "@/lib/pim";

/**
 * Five fictional buyers for the demo shop. Emails use the reserved .example
 * domain; phone numbers are in the North American 555-01xx and UK Ofcom
 * drama ranges, so none can reach a real person.
 */
interface DemoCustomer {
  name: string;
  email: string;
  phone: string;
  country: string;
  type: "new" | "repeat" | "wholesale";
  preferences: CustomerPreferences;
  notes: string;
  orders: { placedAt: string; lines: { sku: string; size: string; colour: string; quantity: number; discountBps?: number }[] }[];
}

export const DEMO_CUSTOMERS: DemoCustomer[] = [
  {
    name: "Priya Shah",
    email: "priya.shah@mail.example",
    phone: "+12015550143",
    country: "US",
    type: "repeat",
    preferences: { sizes: ["M"], colours: ["Pink", "Lavender", "Blush"], styles: ["Contemporary"], occasions: ["Wedding", "Sangeet"] },
    notes: "Prefers pastel colours. Bought for a family wedding in New Jersey last year.",
    orders: [
      { placedAt: "2025-10-12T15:20:00Z", lines: [{ sku: "AK-210", size: "M", colour: "Rose Gold", quantity: 1 }] },
      { placedAt: "2026-03-02T18:05:00Z", lines: [{ sku: "KS-410", size: "M", colour: "White", quantity: 1 }] },
    ],
  },
  {
    name: "Aisha Khan",
    email: "aisha.khan@mail.example",
    phone: "+17135550188",
    country: "US",
    type: "repeat",
    preferences: { sizes: ["S"], colours: ["Navy", "Black"], occasions: ["Eid", "Reception"] },
    notes: "Likes darker colours and minimal embroidery.",
    orders: [{ placedAt: "2026-04-05T21:40:00Z", lines: [{ sku: "AK-214", size: "S", colour: "Navy", quantity: 1 }] }],
  },
  {
    name: "Daniel Brooks (Brooks Bridal Studio)",
    email: "orders@brooksbridal.example",
    phone: "+13125550120",
    country: "US",
    type: "wholesale",
    preferences: { styles: ["Bridesmaid sets"], colours: ["Dusty Pink", "Sage"] },
    notes: "Bridal boutique in Chicago. Orders bridesmaid sets in batches of 10 to 20.",
    orders: [{ placedAt: "2026-06-18T16:00:00Z", lines: [{ sku: "AK-220", size: "M", colour: "Dusty Pink", quantity: 12, discountBps: 1000 }] }],
  },
  {
    name: "Emily Carter",
    email: "emily.carter@mail.example",
    phone: "+447700900321",
    country: "GB",
    type: "repeat",
    preferences: { sizes: ["M"], colours: ["Sage", "Lilac"], styles: ["Contemporary"] },
    notes: "Wore the pre-draped saree to a friend's sangeet.",
    orders: [{ placedAt: "2026-08-22T11:30:00Z", lines: [{ sku: "SR-305", size: "M", colour: "Sage", quantity: 1 }] }],
  },
  {
    name: "Meera Iyer",
    email: "meera.iyer@mail.example",
    phone: "+14165550177",
    country: "CA",
    type: "new",
    preferences: {},
    notes: "",
    orders: [],
  },
];

/** Creates or refreshes the demo customers and, once, their past paid orders. */
export async function seedDemoCustomers(db: Db, merchantId: string, currency: string, products: ProductSummary[]): Promise<void> {
  const bySku = new Map(products.map((p) => [p.sku, p]));
  for (const c of DEMO_CUSTOMERS) {
    const values = { merchantId, name: c.name, email: c.email, phone: c.phone, country: c.country, type: c.type, preferences: c.preferences, notes: c.notes, fictional: true };
    const [customer] = await db
      .insert(customers)
      .values(values)
      .onConflictDoUpdate({ target: [customers.merchantId, customers.email], set: { ...values, updatedAt: new Date() } })
      .returning({ id: customers.id });
    const [existing] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.merchantId, merchantId), eq(orders.customerId, customer.id))).limit(1);
    if (existing) continue;

    for (const o of c.orders) {
      await db.transaction(async (tx) => {
        const lines = o.lines.map((line, position) => {
          const product = bySku.get(line.sku);
          const variant = product?.stock.find((v) => v.size === line.size && v.colour === line.colour);
          if (!product || !variant) throw new Error(`Seed order references unknown variant ${line.sku} ${line.size}/${line.colour}`);
          const gross = product.price * line.quantity;
          const discount = applyBasisPointsHalfUp(gross, line.discountBps ?? 0);
          return { product, variant, line, position, gross, discount };
        });
        const subtotal = lines.reduce((s, l) => s + l.gross, 0);
        const discountTotal = lines.reduce((s, l) => s + l.discount, 0);
        const placedAt = new Date(o.placedAt);
        const [order] = await tx
          .insert(orders)
          .values({
            merchantId,
            number: await nextNumber(tx, merchantId, "order"),
            customerId: customer.id,
            status: "paid",
            currency,
            subtotal,
            discountTotal,
            total: subtotal - discountTotal,
            paidAt: placedAt,
            createdAt: placedAt,
            updatedAt: placedAt,
          })
          .returning({ id: orders.id });
        await tx.insert(orderLineItems).values(
          lines.map(({ product, variant, line, position, gross, discount }) => ({
            orderId: order.id,
            productId: product.id,
            productVersion: product.version,
            variantId: variant.id,
            sku: variant.sku,
            name: product.name,
            size: variant.size,
            colour: variant.colour,
            quantity: line.quantity,
            unitPrice: product.price,
            discountBps: line.discountBps ?? 0,
            lineTotal: gross - discount,
            position,
          })),
        );
      });
    }
  }
}
