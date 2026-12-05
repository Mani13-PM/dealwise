import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import {
  merchants,
  pimAttributes,
  pimFamilies,
  pimFamilyAttributes,
  productImages,
  productVariants,
  productVersions,
  products,
  type ProductChange,
} from "@/lib/db/schema";
import { attributeDefinitionSchema, type AttributeDefinitionInput, type FamilyAttribute } from "./attributes";
import { PimError } from "./errors";
import { formatIssues, productInputSchema, type ProductCurrency, type ProductInput, type ProductInputRaw } from "./product-input";
import { checkAttributes, diffSnapshots, snapshotFromInput, type ProductSnapshot, type VersionedSnapshot } from "./snapshot";

/**
 * Catalogue service. Every write goes through `saveProduct`, which validates,
 * bumps the version and appends an immutable snapshot in one transaction.
 */

export type Actor = "merchant" | "system" | "ai";
export type ChangeSource = "ui" | "csv" | "seed" | "api";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Executor = Db | Tx;

export interface VariantStock {
  id: string;
  sku: string;
  size: string;
  colour: string;
  stock: number;
}

export type Availability = "in_stock" | "made_to_order" | "out_of_stock";

export interface ProductSummary extends ProductSnapshot {
  id: string;
  version: number;
  completeness: number;
  updatedAt: Date;
  /** Live inventory per variant, in variant order. */
  stock: VariantStock[];
  availability: Availability;
  /** Image ids in display order; the first is the main image. */
  imageIds: string[];
}

export function availabilityOf(product: { active: boolean; madeToOrder: boolean }, stock: { stock: number }[]): Availability {
  if (!product.active) return "out_of_stock";
  if (product.madeToOrder) return "made_to_order";
  return stock.some((v) => v.stock > 0) ? "in_stock" : "out_of_stock";
}

export interface SaveResult {
  status: "created" | "updated" | "unchanged";
  /** True when stock levels changed (stock changes do not create a new version). */
  stockChanged: boolean;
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

async function merchantLocale(db: Executor, merchantId: string): Promise<string> {
  const [row] = await db.select({ locale: merchants.defaultLocale }).from(merchants).where(eq(merchants.id, merchantId));
  if (!row) throw new PimError("not_found", ["Merchant not found"]);
  return row.locale;
}

export async function getFamilyAttributes(db: Executor, merchantId: string, familyCode: string): Promise<{ familyId: string; attributes: FamilyAttribute[] }> {
  const [family] = await db
    .select({ id: pimFamilies.id })
    .from(pimFamilies)
    .where(and(eq(pimFamilies.merchantId, merchantId), eq(pimFamilies.code, familyCode)));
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
  variants: { sku: string; size: string; colour: string; position: number }[],
): ProductSnapshot {
  return {
    sku: row.sku,
    name: row.name,
    familyCode,
    description: row.description,
    searchDescription: row.searchDescription,
    category: row.category,
    fabric: row.fabric,
    style: row.style,
    occasions: row.occasions,
    colours: row.colours,
    currency: row.currency as ProductCurrency,
    price: row.price,
    minPrice: row.minPrice,
    madeToOrder: row.madeToOrder,
    leadTimeDays: row.leadTimeDays,
    active: row.active,
    attributes: row.attributes,
    variants: [...variants].sort((a, b) => a.position - b.position).map((v) => ({ sku: v.sku, size: v.size, colour: v.colour })),
  };
}

function productColumns(next: ProductSnapshot) {
  return {
    name: next.name,
    description: next.description,
    searchDescription: next.searchDescription,
    category: next.category,
    fabric: next.fabric,
    style: next.style,
    occasions: next.occasions,
    colours: next.colours,
    currency: next.currency,
    price: next.price,
    minPrice: next.minPrice,
    madeToOrder: next.madeToOrder,
    leadTimeDays: next.leadTimeDays,
    active: next.active,
    attributes: next.attributes,
  };
}

/** Makes the variant rows match the input: updates stock and order, adds new, removes missing. Returns whether stock changed. */
async function syncVariants(tx: Executor, merchantId: string, productId: string, input: ProductInput["variants"]): Promise<boolean> {
  const current = await tx.select().from(productVariants).where(eq(productVariants.productId, productId));
  const bySku = new Map(current.map((v) => [v.sku, v]));
  const wanted = new Set(input.map((v) => v.sku));
  let stockChanged = false;
  const removed = current.filter((v) => !wanted.has(v.sku));
  if (removed.length) {
    await tx.delete(productVariants).where(inArray(productVariants.id, removed.map((v) => v.id)));
    stockChanged = true;
  }
  for (const v of input) {
    const existing = bySku.get(v.sku);
    if (!existing) {
      await tx.insert(productVariants).values({ merchantId, productId, sku: v.sku, size: v.size, colour: v.colour, stock: v.stock, position: v.position });
      stockChanged = true;
    } else if (existing.stock !== v.stock || existing.position !== v.position || existing.size !== v.size || existing.colour !== v.colour) {
      if (existing.stock !== v.stock) stockChanged = true;
      await tx.update(productVariants).set({ stock: v.stock, position: v.position, size: v.size, colour: v.colour }).where(eq(productVariants.id, existing.id));
    }
  }
  return stockChanged;
}

/** Creates or updates a product by SKU. Unchanged input writes nothing. */
export async function saveProduct(db: Db, merchantId: string, raw: ProductInputRaw, options: SaveOptions): Promise<SaveResult> {
  const parsed = productInputSchema.safeParse(raw);
  if (!parsed.success) throw new PimError("validation", formatIssues(parsed.error));
  const input = parsed.data;

  return db.transaction(async (tx) => saveProductInTx(tx, merchantId, input, options));
}

export async function saveProductInTx(tx: Executor, merchantId: string, input: ReturnType<typeof productInputSchema.parse>, options: SaveOptions): Promise<SaveResult> {
  const locale = await merchantLocale(tx, merchantId);
  let familyId: string | null = null;
  let familyAttributes: FamilyAttribute[] | null = null;
  if (input.familyCode) {
    const family = await getFamilyAttributes(tx, merchantId, input.familyCode);
    familyId = family.familyId;
    familyAttributes = family.attributes;
  }
  const [existing] = await tx
    .select()
    .from(products)
    .where(and(eq(products.merchantId, merchantId), eq(products.sku, input.sku)))
    .for("update");

  // A missing search description (CSV without the column) keeps the stored one.
  const next = { ...snapshotFromInput(input), searchDescription: input.searchDescription ?? existing?.searchDescription ?? "" };
  const check = checkAttributes(next.attributes, familyAttributes, locale);
  if (check.errors.length) throw new PimError("validation", check.errors);

  if (!existing) {
    if (options.expectedVersion !== undefined && options.expectedVersion !== 0) {
      throw new PimError("conflict", [`${input.sku} no longer exists`]);
    }
    const [created] = await tx
      .insert(products)
      .values({ merchantId, familyId, sku: next.sku, ...productColumns(next), completeness: check.completeness, version: 1 })
      .returning({ id: products.id });
    await syncVariants(tx, merchantId, created.id, input.variants);
    const changes = diffSnapshots(null, next);
    await tx.insert(productVersions).values({ productId: created.id, version: 1, snapshot: next, changes, actor: options.actor, source: options.source });
    return { status: "created", stockChanged: true, productId: created.id, version: 1, changes, completeness: check.completeness, missingRequired: check.missingRequired };
  }

  if (options.expectedVersion !== undefined && options.expectedVersion !== existing.version) {
    throw new PimError("conflict", [
      `${input.sku} was changed by someone else (now version ${existing.version}, you started from version ${options.expectedVersion}). Reload and try again.`,
    ]);
  }

  const currentFamily = existing.familyId
    ? (await tx.select({ code: pimFamilies.code }).from(pimFamilies).where(eq(pimFamilies.id, existing.familyId)))[0]?.code ?? null
    : null;
  const currentVariants = await tx
    .select({ sku: productVariants.sku, size: productVariants.size, colour: productVariants.colour, position: productVariants.position })
    .from(productVariants)
    .where(eq(productVariants.productId, existing.id));
  const current = rowToSnapshot(existing, currentFamily, currentVariants);
  const changes = diffSnapshots(current, next);
  const stockChanged = await syncVariants(tx, merchantId, existing.id, input.variants);
  if (changes.length === 0) {
    return { status: "unchanged", stockChanged, productId: existing.id, version: existing.version, changes, completeness: existing.completeness, missingRequired: check.missingRequired };
  }

  const version = existing.version + 1;
  await tx
    .update(products)
    .set({ familyId, ...productColumns(next), completeness: check.completeness, version, updatedAt: new Date() })
    .where(eq(products.id, existing.id));
  await tx.insert(productVersions).values({ productId: existing.id, version, snapshot: next, changes, actor: options.actor, source: options.source });
  return { status: "updated", stockChanged, productId: existing.id, version, changes, completeness: check.completeness, missingRequired: check.missingRequired };
}

export async function listProducts(db: Executor, merchantId: string, opts: { includeInactive?: boolean } = {}): Promise<ProductSummary[]> {
  const rows = await db
    .select({ product: products, familyCode: pimFamilies.code })
    .from(products)
    .leftJoin(pimFamilies, eq(pimFamilies.id, products.familyId))
    .where(opts.includeInactive ? eq(products.merchantId, merchantId) : and(eq(products.merchantId, merchantId), eq(products.active, true)))
    .orderBy(asc(products.sku));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.product.id);
  const [variants, images] = await Promise.all([
    db.select().from(productVariants).where(inArray(productVariants.productId, ids)).orderBy(asc(productVariants.position)),
    db
      .select({ id: productImages.id, productId: productImages.productId })
      .from(productImages)
      .where(inArray(productImages.productId, ids))
      .orderBy(asc(productImages.position), asc(productImages.createdAt)),
  ]);
  return rows.map(({ product, familyCode }) => {
    const own = variants.filter((v) => v.productId === product.id);
    const stock = own.map((v) => ({ id: v.id, sku: v.sku, size: v.size, colour: v.colour, stock: v.stock }));
    return {
      ...rowToSnapshot(product, familyCode, own),
      id: product.id,
      version: product.version,
      completeness: product.completeness,
      updatedAt: product.updatedAt,
      stock,
      availability: availabilityOf(product, stock),
      imageIds: images.filter((i) => i.productId === product.id).map((i) => i.id),
    };
  });
}

export async function getProduct(db: Executor, merchantId: string, sku: string): Promise<ProductSummary | null> {
  const all = await listProducts(db, merchantId, { includeInactive: true });
  return all.find((p) => p.sku === sku.toUpperCase()) ?? null;
}

/** The current immutable snapshot of a product, for quoting. Null if missing or inactive. */
export async function getQuoteSnapshot(db: Executor, merchantId: string, sku: string): Promise<VersionedSnapshot | null> {
  const product = await getProduct(db, merchantId, sku);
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

export async function createAttribute(db: Db, merchantId: string, raw: AttributeDefinitionInput, position = 0) {
  const parsed = attributeDefinitionSchema.safeParse(raw);
  if (!parsed.success) throw new PimError("validation", formatIssues(parsed.error));
  const def = parsed.data;
  const [existing] = await db
    .select({ id: pimAttributes.id })
    .from(pimAttributes)
    .where(and(eq(pimAttributes.merchantId, merchantId), eq(pimAttributes.code, def.code)));
  if (existing) throw new PimError("conflict", [`code: an attribute called "${def.code}" already exists`]);
  const [row] = await db.insert(pimAttributes).values({ merchantId, ...def, position }).returning();
  return row;
}

export async function ensureFamily(db: Executor, merchantId: string, code: string, label: string) {
  const [existing] = await db.select().from(pimFamilies).where(and(eq(pimFamilies.merchantId, merchantId), eq(pimFamilies.code, code)));
  if (existing) return existing;
  const [row] = await db.insert(pimFamilies).values({ merchantId, code, label }).returning();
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

export async function listFamilies(db: Executor, merchantId: string) {
  const families = await db.select().from(pimFamilies).where(eq(pimFamilies.merchantId, merchantId)).orderBy(asc(pimFamilies.code));
  return Promise.all(families.map(async (f) => ({ ...f, attributes: (await getFamilyAttributes(db, merchantId, f.code)).attributes })));
}

export async function listAttributes(db: Executor, merchantId: string) {
  return db.select().from(pimAttributes).where(eq(pimAttributes.merchantId, merchantId)).orderBy(asc(pimAttributes.position), asc(pimAttributes.code));
}
