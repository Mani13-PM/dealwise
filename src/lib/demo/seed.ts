import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { exporters, pimAttributes } from "@/lib/db/schema";
import { MEERA_PRICING_SETTINGS } from "@/lib/pricing";
import {
  assignAttributeToFamily,
  createAttribute,
  ensureFamily,
  importCatalogueCsv,
  type AttributeDefinitionInput,
  type ImportReport,
} from "@/lib/pim";
import { savePricingSettings } from "@/lib/settings/pricing";

import { DEMO_EXPORTER_SLUG } from "./constants";
export { DEMO_EXPORTER_SLUG };

/** Fictional demo exporter from the spec. */
const MEERA = {
  slug: DEMO_EXPORTER_SLUG,
  name: "Meera Textiles",
  addressLines: "Unit 7, Example Textile Park, Tiruppur, Tamil Nadu",
  country: "IN",
  baseCurrency: "EUR",
  defaultIncoterm: "FOB",
  portOfLoading: "Chennai",
  standardSampleQty: 5,
  defaultLocale: "en",
};

const TOTE_ATTRIBUTES: { def: AttributeDefinitionInput; group: string; required: boolean }[] = [
  { def: { code: "marketing_name", label: "Marketing name", type: "text", localizable: true }, group: "content", required: true },
  { def: { code: "care_instructions", label: "Care instructions", type: "textarea", localizable: true }, group: "content", required: false },
  {
    def: {
      code: "colour_options",
      label: "Fabric colours",
      type: "multiselect",
      options: [
        { code: "natural", label: "Natural" },
        { code: "black", label: "Black" },
        { code: "navy", label: "Navy" },
        { code: "red", label: "Red" },
      ],
    },
    group: "specs",
    required: true,
  },
  { def: { code: "max_print_colours", label: "Max print colours", type: "integer", validation: { min: 1, max: 6 } }, group: "specs", required: true },
  { def: { code: "print_area", label: "Max print area (width)", type: "measurement", validation: { units: ["cm", "mm"] } }, group: "specs", required: true },
  { def: { code: "handle_length", label: "Handle length", type: "measurement", validation: { units: ["cm", "mm"] } }, group: "specs", required: false },
  {
    def: {
      code: "certifications",
      label: "Certifications",
      type: "multiselect",
      options: [
        { code: "oeko_tex", label: "OEKO-TEX Standard 100" },
        { code: "gots", label: "GOTS" },
      ],
    },
    group: "compliance",
    required: false,
  },
];

export interface SeedResult {
  exporterId: string;
  catalogue: ImportReport;
}

/** Creates or refreshes the demo exporter, pricing, tote-bag family and catalogue. Safe to run repeatedly. */
export async function seedDemo(db: Db, opts: { cataloguePath?: string } = {}): Promise<SeedResult> {
  const [exporter] = await db
    .insert(exporters)
    .values(MEERA)
    .onConflictDoUpdate({ target: exporters.slug, set: { ...MEERA, updatedAt: new Date() } })
    .returning({ id: exporters.id });

  const { discount, portOfLoading: _port, ...rest } = MEERA_PRICING_SETTINGS;
  void _port;
  await savePricingSettings(db, exporter.id, {
    ...rest,
    discountAutoMaxBps: discount.autoMaxBps,
    discountApprovalMaxBps: discount.approvalMaxBps,
    discountAllowSamples: discount.allowSampleDiscount,
    autoSendInBand: false,
  });

  const family = await ensureFamily(db, exporter.id, "tote_bags", "Cotton bags");
  for (const [index, { def, group, required }] of TOTE_ATTRIBUTES.entries()) {
    const [existing] = await db
      .select({ id: pimAttributes.id })
      .from(pimAttributes)
      .where(and(eq(pimAttributes.exporterId, exporter.id), eq(pimAttributes.code, def.code)));
    const attributeId = existing?.id ?? (await createAttribute(db, exporter.id, def, index)).id;
    await assignAttributeToFamily(db, family.id, attributeId, { groupCode: group, required, position: index });
  }

  const csv = await readFile(opts.cataloguePath ?? path.join(process.cwd(), "fixtures", "catalogue.csv"), "utf8");
  const catalogue = await importCatalogueCsv(db, exporter.id, csv, { dryRun: false, source: "seed", actor: "system" });
  return { exporterId: exporter.id, catalogue };
}
