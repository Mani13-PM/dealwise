import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import {
  exporters,
  pimAttributes,
  pimFamilies,
  pimFamilyAttributes,
  priceTiers,
  productVersions,
  products,
  type ProductChange,
} from "@/lib/db/schema";
import type { Currency } from "@/lib/money";
import { attributeDefinitionSchema, type AttributeDefinitionInput, type FamilyAttribute } from "./attributes";
import { PimError } from "./errors";
import { formatIssues, productInputSchema, type ProductInputRaw } from "./product-input";
import { checkAttributes, diffSnapshots, snapshotFromInput, type ProductSnapshot, type VersionedSnapshot } from "./snapshot";

/**
 * Catalogue service. Every write goes through `saveProduct`, which validates,
 * bumps the version and appends an immutable snapshot in one transaction.
 */

export type Actor = "exporter" | "system" | "ai";
export type ChangeSource = "ui" | "csv" | "seed" | "api";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Executor = Db | Tx;

export interface ProductSummary extends ProductSnapshot {
  id: string;
  version: number;
  completeness: number;
  updatedAt: Date;
}

export interface SaveResult {
  status: "created" | "updated" | "unchanged";
  productId: string;
  version: number;
  changes: ProductChange[];
  completeness: number;
  missingRequired: string[];
}

export interface SaveOptions {
  actor: Actor;
  source: ChangeSource;
  /** Optimistic concurrency: the version the editor started from. */
  expectedVersion?: number;
}

async function exporterLocale(db: Executor, exporterId: string): Promise<string> {
  const [row] = await db.select({ locale: exporters.defaultLocale }).from(exporters).where(eq(exporters.id, exporterId));
  if (!row) throw new PimError("not_found", ["Exporter not found"]);
  return row.locale;
}

export async function getFamilyAttributes(db: Executor, exporterId: string, familyCode: string): Promise<{ familyId: string; attributes: FamilyAttribute[] }> {
  const [family] = await db
    .select({ id: pimFamilies.id })
    .from(pimFamilies)
    .where(and(eq(pimFamilies.exporterId, exporterId), eq(pimFamilies.code, familyCode)));
  if (!family) throw new PimError("family_not_found", [`familyCode: no family called "${familyCode}"`]);
  const rows = await db
    .select({
      code: pimAttributes.code,
      label: pimAttributes.label,
      type: pimAttributes.type,
      localizable: pimAttributes.localizable,
      options: pimAttributes.options,
      validation: pimAttributes.validation,
      groupCode: pimFamilyAttributes.groupCode,
      required: pimFamilyAttributes.required,
      position: pimFamilyAttributes.position,
    })
    .from(pimFamilyAttributes)
    .innerJoin(pimAttributes, eq(pimAttributes.id, pimFamilyAttributes.attributeId))
    .where(eq(pimFamilyAttributes.familyId, family.id))
    .orderBy(asc(pimFamilyAttributes.position), asc(pimAttributes.code));
  return { familyId: family.id, attributes: rows };
}

function rowToSnapshot(
  row: typeof products.$inferSelect,
  familyCode: string | null,
  tiers: { minQty: number; unitPrice: number }[],
): ProductSnapshot {
  return {
    sku: row.sku,
    name: row.name,
    familyCode,
    description: row.description,
    material: row.material,
    dimensions: row.dimensions,
    gsm: row.gsm,
    moq: row.moq,
    leadTimeDays: row.leadTimeDays,
    currency: row.currency as Currency,
    sampleUnitPrice: row.sampleUnitPrice,
    floorUnitPrice: row.floorUnitPrice,
    active: row.active,
    attributes: row.attributes,
    tiers: [...tiers].sort((a, b) => a.minQty - b.minQty).map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })),
  };
}

/** Creates or updates a product by SKU. Unchanged input writes nothing. */
export async function saveProduct(db: Db, exporterId: string, raw: ProductInputRaw, options: SaveOptions): Promise<SaveResult> {
  const parsed = productInputSchema.safeParse(raw);
  if (!parsed.success) throw new PimError("validation", formatIssues(parsed.error));
  const input = parsed.data;

  return db.transaction(async (tx) => saveProductInTx(tx, exporterId, input, options));
}

export async function saveProductInTx(tx: Executor, exporterId: string, input: ReturnType<typeof productInputSchema.parse>, options: SaveOptions): Promise<SaveResult> {
  const locale = await exporterLocale(tx, exporterId);
  let familyId: string | null = null;
  let familyAttributes: FamilyAttribute[] | null = null;
  if (input.familyCode) {
    const family = await getFamilyAttributes(tx, exporterId, input.familyCode);
    familyId = family.familyId;
    familyAttributes = family.attributes;
  }
  const next = snapshotFromInput(input);
  const check = checkAttributes(next.attributes, familyAttributes, locale);
  if (check.errors.length) throw new PimError("validation", check.errors);

  const [existing] = await tx
    .select()
    .from(products)
    .where(and(eq(products.exporterId, exporterId), eq(products.sku, input.sku)))
    .for("update");

  if (!existing) {
    if (options.expectedVersion !== undefined && options.expectedVersion !== 0) {
      throw new PimError("conflict", [`${input.sku} no longer exists`]);
    }
    const [created] = await tx
      .insert(products)
      .values({
        exporterId,
        familyId,
        sku: next.sku,
        name: next.name,
        description: next.description,
        material: next.material,
        dimensions: next.dimensions,
        gsm: next.gsm,
        moq: next.moq,
        leadTimeDays: next.leadTimeDays,
        currency: next.currency,
        sampleUnitPrice: next.sampleUnitPrice,
        floorUnitPrice: next.floorUnitPrice,
        active: next.active,
        attributes: next.attributes,
        completeness: check.completeness,
        version: 1,
      })
      .returning({ id: products.id });
    await tx.insert(priceTiers).values(next.tiers.map((t) => ({ productId: created.id, minQty: t.minQty, unitPrice: t.unitPrice, currency: next.currency })));
    const changes = diffSnapshots(null, next);
    await tx.insert(productVersions).values({ productId: created.id, version: 1, snapshot: next, changes, actor: options.actor, source: options.source });
    return { status: "created", productId: created.id, version: 1, changes, completeness: check.completeness, missingRequired: check.missingRequired };
  }

  if (options.expectedVersion !== undefined && options.expectedVersion !== existing.version) {
    throw new PimError("conflict", [
      `${input.sku} was changed by someone else (now version ${existing.version}, you started from version ${options.expectedVersion}). Reload and try again.`,
    ]);
  }

  const currentFamily = existing.familyId
    ? (await tx.select({ code: pimFamilies.code }).from(pimFamilies).where(eq(pimFamilies.id, existing.familyId)))[0]?.code ?? null
    : null;
  const currentTiers = await tx.select({ minQty: priceTiers.minQty, unitPrice: priceTiers.unitPrice }).from(priceTiers).where(eq(priceTiers.productId, existing.id));
  const current = rowToSnapshot(existing, currentFamily, currentTiers);
  const changes = diffSnapshots(current, next);
  if (changes.length === 0) {
    return { status: "unchanged", productId: existing.id, version: existing.version, changes, completeness: existing.completeness, missingRequired: check.missingRequired };
  }

  const version = existing.version + 1;
  await tx
    .update(products)
    .set({
      familyId,
      name: next.name,
      description: next.description,
      material: next.material,
      dimensions: next.dimensions,
      gsm: next.gsm,
      moq: next.moq,
      leadTimeDays: next.leadTimeDays,
      currency: next.currency,
      sampleUnitPrice: next.sampleUnitPrice,
      floorUnitPrice: next.floorUnitPrice,
      active: next.active,
      attributes: next.attributes,
      completeness: check.completeness,
      version,
      updatedAt: new Date(),
    })
    .where(eq(products.id, existing.id));
  await tx.delete(priceTiers).where(eq(priceTiers.productId, existing.id));
  await tx.insert(priceTiers).values(next.tiers.map((t) => ({ productId: existing.id, minQty: t.minQty, unitPrice: t.unitPrice, currency: next.currency })));
  await tx.insert(productVersions).values({ productId: existing.id, version, snapshot: next, changes, actor: options.actor, source: options.source });
  return { status: "updated", productId: existing.id, version, changes, completeness: check.completeness, missingRequired: check.missingRequired };
}

export async function listProducts(db: Executor, exporterId: string, opts: { includeInactive?: boolean } = {}): Promise<ProductSummary[]> {
  const rows = await db
    .select({ product: products, familyCode: pimFamilies.code })
    .from(products)
    .leftJoin(pimFamilies, eq(pimFamilies.id, products.familyId))
    .where(opts.includeInactive ? eq(products.exporterId, exporterId) : and(eq(products.exporterId, exporterId), eq(products.active, true)))
    .orderBy(asc(products.sku));
  if (rows.length === 0) return [];
  const tiers = await db
    .select({ productId: priceTiers.productId, minQty: priceTiers.minQty, unitPrice: priceTiers.unitPrice })
    .from(priceTiers)
    .where(inArray(priceTiers.productId, rows.map((r) => r.product.id)));
  return rows.map(({ product, familyCode }) => ({
    ...rowToSnapshot(product, familyCode, tiers.filter((t) => t.productId === product.id)),
    id: product.id,
    version: product.version,
    completeness: product.completeness,
    updatedAt: product.updatedAt,
  }));
}

export async function getProduct(db: Executor, exporterId: string, sku: string): Promise<ProductSummary | null> {
  const all = await listProducts(db, exporterId, { includeInactive: true });
  return all.find((p) => p.sku === sku.toUpperCase()) ?? null;
}

/** The current immutable snapshot of a product, for quoting. Null if missing or inactive. */
export async function getQuoteSnapshot(db: Executor, exporterId: string, sku: string): Promise<VersionedSnapshot | null> {
  const product = await getProduct(db, exporterId, sku);
  if (!product || !product.active) return null;
  return getProductVersion(db, product.id, product.version);
}

/** A historical snapshot, exactly as it was stored at that version. */
export async function getProductVersion(db: Executor, productId: string, version: number): Promise<VersionedSnapshot | null> {
  const [row] = await db
    .select({ snapshot: productVersions.snapshot })
    .from(productVersions)
    .where(and(eq(productVersions.productId, productId), eq(productVersions.version, version)));
  if (!row) return null;
  return { ...(row.snapshot as ProductSnapshot), productId, version };
}

export async function listProductHistory(db: Executor, productId: string) {
  return db
    .select({
      version: productVersions.version,
      changes: productVersions.changes,
      actor: productVersions.actor,
      source: productVersions.source,
      createdAt: productVersions.createdAt,
    })
    .from(productVersions)
    .where(eq(productVersions.productId, productId))
    .orderBy(desc(productVersions.version));
}

// ---------------------------------------------------------------------------
// Attributes and families
// ---------------------------------------------------------------------------

export async function createAttribute(db: Db, exporterId: string, raw: AttributeDefinitionInput, position = 0) {
  const parsed = attributeDefinitionSchema.safeParse(raw);
  if (!parsed.success) throw new PimError("validation", formatIssues(parsed.error));
  const def = parsed.data;
  const [existing] = await db
    .select({ id: pimAttributes.id })
    .from(pimAttributes)
    .where(and(eq(pimAttributes.exporterId, exporterId), eq(pimAttributes.code, def.code)));
  if (existing) throw new PimError("conflict", [`code: an attribute called "${def.code}" already exists`]);
  const [row] = await db.insert(pimAttributes).values({ exporterId, ...def, position }).returning();
  return row;
}

export async function ensureFamily(db: Executor, exporterId: string, code: string, label: string) {
  const [existing] = await db.select().from(pimFamilies).where(and(eq(pimFamilies.exporterId, exporterId), eq(pimFamilies.code, code)));
  if (existing) return existing;
  const [row] = await db.insert(pimFamilies).values({ exporterId, code, label }).returning();
  return row;
}

export async function assignAttributeToFamily(
  db: Executor,
  familyId: string,
  attributeId: string,
  opts: { groupCode?: string; required?: boolean; position?: number } = {},
) {
  await db
    .insert(pimFamilyAttributes)
    .values({ familyId, attributeId, groupCode: opts.groupCode ?? "general", required: opts.required ?? false, position: opts.position ?? 0 })
    .onConflictDoUpdate({
      target: [pimFamilyAttributes.familyId, pimFamilyAttributes.attributeId],
      set: { groupCode: opts.groupCode ?? "general", required: opts.required ?? false, position: opts.position ?? 0 },
    });
}

export async function listFamilies(db: Executor, exporterId: string) {
  const families = await db.select().from(pimFamilies).where(eq(pimFamilies.exporterId, exporterId)).orderBy(asc(pimFamilies.code));
  return Promise.all(families.map(async (f) => ({ ...f, attributes: (await getFamilyAttributes(db, exporterId, f.code)).attributes })));
}

export async function listAttributes(db: Executor, exporterId: string) {
  return db.select().from(pimAttributes).where(eq(pimAttributes.exporterId, exporterId)).orderBy(asc(pimAttributes.position), asc(pimAttributes.code));
}
