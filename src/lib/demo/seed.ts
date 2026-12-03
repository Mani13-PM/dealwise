import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { merchants, pimAttributes } from "@/lib/db/schema";
import {
  assignAttributeToFamily,
  createAttribute,
  ensureFamily,
  importCatalogueCsv,
  type AttributeDefinitionInput,
  type ImportReport,
} from "@/lib/pim";
import { DEMO_MERCHANT_SLUG } from "./constants";

export { DEMO_MERCHANT_SLUG };

/**
 * Fictional demo data. The merchant, its products and contact details are
 * invented (.example domains); no real person or business is represented.
 */
export const DEMO_MERCHANT = {
  slug: DEMO_MERCHANT_SLUG,
  name: "Saffron Thread London",
  tagline: "Indian occasion wear, shipped worldwide",
  country: "GB",
  baseCurrency: "USD",
  defaultLocale: "en",
  contactEmail: "hello@saffronthread.example",
  countriesServed: ["US", "CA", "GB", "IE", "AU", "NZ", "SG", "AE", "DE", "FR", "NL"],
  shippingPolicy: "Tracked express shipping worldwide. Orders dispatch after the lead time shown on each product and usually arrive within 7 days.",
  returnsPolicy: "Ready-to-ship pieces can be returned unworn within 14 days of delivery. Made-to-order pieces are final sale.",
  fictional: true,
};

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
}

/** Creates or refreshes the fictional demo merchant and catalogue. Safe to run repeatedly. */
export async function seedDemo(db: Db, opts: { cataloguePath?: string } = {}): Promise<SeedResult> {
  const [merchant] = await db
    .insert(merchants)
    .values(DEMO_MERCHANT)
    .onConflictDoUpdate({ target: merchants.slug, set: { ...DEMO_MERCHANT, updatedAt: new Date() } })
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

  return { merchantId, catalogue };
}
