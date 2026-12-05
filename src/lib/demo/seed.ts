import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { merchants, pimAttributes, salesPolicies } from "@/lib/db/schema";
import {
  assignAttributeToFamily,
  createAttribute,
  ensureFamily,
  addProductImage,
  importCatalogueCsv,
  listProducts,
  type AttributeDefinitionInput,
  type ImportReport,
} from "@/lib/pim";
import { DEMO_MERCHANT_SLUG } from "./constants";
import { seedDemoBuyers } from "@/lib/buyers/service";
import { seedDemoCustomers } from "./customers";
import { productIllustration } from "./images";

export { DEMO_MERCHANT_SLUG };

/**
 * Fictional demo data. The merchant, its products, customers and contact details are
 * invented (.example domains); no real person or business is represented.
 */
const DEMO_MERCHANT_PROFILE = {
  slug: DEMO_MERCHANT_SLUG,
  name: "Saffron Thread",
  tagline: "Indian occasion wear from Jaipur, delivered free",
  country: "IN",
  baseCurrency: "USD",
  defaultLocale: "en",
  contactEmail: "hello@saffronthread.example",
  shippingPolicy:
    "Free tracked delivery from Jaipur to the US, UK, Canada and Australia. Orders dispatch after the lead time shown on each product and usually arrive within 7 days. Any import duty is paid by the buyer on delivery.",
  returnsPolicy: "Ready-to-ship pieces can be returned unworn within 14 days of delivery. Made-to-order pieces are final sale.",
  fictional: true,
};

export const DEMO_MERCHANT = { ...DEMO_MERCHANT_PROFILE, countriesServed: ["US", "GB", "CA", "AU"] };

const ETHNICWEAR_ATTRIBUTES: { def: AttributeDefinitionInput; group: string; required: boolean }[] = [
  {
    def: {
      code: "neckline",
      label: "Neckline",
      type: "select",
      options: [
        { code: "round", label: "Round" },
        { code: "v_neck", label: "V-neck" },
        { code: "sweetheart", label: "Sweetheart" },
        { code: "boat", label: "Boat" },
        { code: "off_shoulder", label: "Off-shoulder" },
      ],
    },
    group: "design",
    required: true,
  },
  {
    def: {
      code: "sleeve_length",
      label: "Sleeve length",
      type: "select",
      options: [
        { code: "sleeveless", label: "Sleeveless" },
        { code: "short", label: "Short" },
        { code: "elbow", label: "Elbow" },
        { code: "three_quarter", label: "Three-quarter" },
        { code: "full", label: "Full" },
      ],
    },
    group: "design",
    required: false,
  },
  {
    def: {
      code: "embellishment",
      label: "Embellishment",
      type: "multiselect",
      options: [
        { code: "thread", label: "Thread embroidery" },
        { code: "sequins", label: "Sequins" },
        { code: "mirror", label: "Mirror work" },
        { code: "zari", label: "Zari" },
        { code: "gota", label: "Gota patti" },
      ],
    },
    group: "design",
    required: true,
  },
  { def: { code: "care_instructions", label: "Care instructions", type: "textarea", localizable: false }, group: "content", required: false },
];

export interface SeedResult {
  merchantId: string;
  catalogue: ImportReport;
  /** Demo buyer sign-ins created or refreshed (0 when DEMO_BUYER_PASSWORD is unset). */
  buyers: number;
}

/** Creates or refreshes the fictional demo merchant, catalogue, illustrations and customers. Safe to run repeatedly. */
export async function seedDemo(db: Db, opts: { cataloguePath?: string; buyerPassword?: string } = {}): Promise<SeedResult> {
  const [merchant] = await db
    .insert(merchants)
    .values(DEMO_MERCHANT)
    // Refresh the profile but keep settings the seller may have changed (countries served).
    .onConflictDoUpdate({ target: merchants.slug, set: { ...DEMO_MERCHANT_PROFILE, updatedAt: new Date() } })
    .returning({ id: merchants.id });
  const merchantId = merchant.id;

  const family = await ensureFamily(db, merchantId, "ethnicwear", "Indian occasion wear");
  for (const [index, { def, group, required }] of ETHNICWEAR_ATTRIBUTES.entries()) {
    const [existing] = await db
      .select({ id: pimAttributes.id })
      .from(pimAttributes)
      .where(and(eq(pimAttributes.merchantId, merchantId), eq(pimAttributes.code, def.code)));
    const attributeId = existing?.id ?? (await createAttribute(db, merchantId, def, index)).id;
    await assignAttributeToFamily(db, family.id, attributeId, { groupCode: group, required, position: index });
  }

  const csv = await readFile(opts.cataloguePath ?? path.join(process.cwd(), "fixtures", "catalogue.csv"), "utf8");
  const catalogue = await importCatalogueCsv(db, merchantId, csv, { dryRun: false, source: "seed", actor: "system" });


  // Generated illustrations (no real product photos) for products that have no images yet.
  const items = await listProducts(db, merchantId, { includeInactive: true });
  for (const item of items.filter((p) => p.imageIds.length === 0)) {
    const views = item.colours.length > 1 ? item.colours.slice(0, 2) : [item.colours[0] ?? "Ivory", item.colours[0] ?? "Ivory"];
    for (const [index, colour] of views.entries()) {
      const bytes = productIllustration({ name: item.name, category: item.category, colour, accent: index === 0 ? "gold" : "ivory" });
      await addProductImage(db, merchantId, item.id, bytes, { alt: `${item.name} in ${colour} (illustration)`, trustedSvg: true });
    }
  }

  // PRD default sales rules; a seller's later changes are kept.
  await db.insert(salesPolicies).values({ merchantId }).onConflictDoNothing();
  await seedDemoCustomers(db, merchantId, DEMO_MERCHANT.baseCurrency, items);
  const buyers = await seedDemoBuyers(db, merchantId, opts.buyerPassword);
  return { merchantId, catalogue, buyers };
}
