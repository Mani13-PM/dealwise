"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addProductImage,
  assignAttributeToFamily,
  createAttribute,
  deleteProductImage,
  ensureFamily,
  getFamilyAttributes,
  importCatalogueCsv,
  makeMainImage,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_PRODUCT,
  PimError,
  saveProduct,
  type ImportReport,
} from "@/lib/pim";
import { parseProductForm } from "@/lib/pim/forms/product-form";
import { MAX_CSV_BYTES } from "@/lib/pim/csv";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

// Server Functions are reachable by direct POST, so every one re-checks the session.

export interface ProductFormState {
  errors: string[];
  saved?: { version: number; status: string; stockChanged: boolean; completeness: number; missingRequired: string[] };
}

export async function saveProductAction(_prev: ProductFormState, formData: FormData): Promise<ProductFormState> {
  await requireSession();
  const db = getDb();
  const merchant = await getDemoMerchant();
  const familyCode = String(formData.get("familyCode") ?? "").trim();
  let familyAttributes = null;
  if (familyCode) {
    try {
      familyAttributes = (await getFamilyAttributes(db, merchant.id, familyCode)).attributes;
    } catch (error) {
      if (error instanceof PimError) return { errors: error.issues };
      throw error;
    }
  }
  const locales = String(formData.get("locales") ?? merchant.defaultLocale)
    .split(",")
    .map((l) => l.trim())
    .filter((l) => /^[a-z]{2}(-[A-Z]{2})?$/.test(l));
  const parsed = parseProductForm(formData, familyAttributes, locales.length ? locales : [merchant.defaultLocale]);
  if (!parsed.input) return { errors: parsed.errors };

  const expected = Number(formData.get("expectedVersion"));
  const isNew = formData.get("mode") === "create";
  try {
    const result = await saveProduct(db, merchant.id, parsed.input, {
      actor: "merchant",
      source: "ui",
      expectedVersion: isNew ? 0 : Number.isSafeInteger(expected) ? expected : undefined,
    });
    revalidatePath("/dashboard/catalogue");
    if (isNew) redirect(`/dashboard/catalogue/${encodeURIComponent(parsed.input.sku.toUpperCase())}?created=1`);
    revalidatePath(`/dashboard/catalogue/${encodeURIComponent(parsed.input.sku.toUpperCase())}`);
    return {
      errors: [],
      saved: { version: result.version, status: result.status, stockChanged: result.stockChanged, completeness: result.completeness, missingRequired: result.missingRequired },
    };
  } catch (error) {
    if (error instanceof PimError) {
      if (isNew && error.code === "conflict") return { errors: [`A product with SKU ${parsed.input.sku.toUpperCase()} already exists.`] };
      return { errors: error.issues };
    }
    throw error;
  }
}

export interface ImportState {
  csv?: string;
  report?: ImportReport;
  errors: string[];
}

export async function importCsvAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const intent = formData.get("intent") === "apply" ? "apply" : "preview";

  let csv = typeof formData.get("csv") === "string" ? String(formData.get("csv")) : "";
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CSV_BYTES) return { errors: ["The file is larger than 2 MB."] };
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") return { errors: ["Upload a .csv file."] };
    csv = await file.text();
  }
  if (!csv.trim()) return { errors: ["Paste CSV text or choose a .csv file."] };

  const report = await importCatalogueCsv(getDb(), merchant.id, csv, { dryRun: intent === "preview" });
  if (intent === "apply") revalidatePath("/dashboard/catalogue");
  return { csv, report, errors: [] };
}

export interface AttributeFormState {
  errors: string[];
  created?: string;
}

export async function createAttributeAction(_prev: AttributeFormState, formData: FormData): Promise<AttributeFormState> {
  await requireSession();
  const db = getDb();
  const merchant = await getDemoMerchant();
  const type = String(formData.get("type") ?? "text");
  const options = String(formData.get("options") ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [code, ...label] = line.split("=");
      return { code: code.trim(), label: (label.join("=") || code).trim() };
    });
  const units = String(formData.get("units") ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  const num = (name: string) => {
    const text = String(formData.get(name) ?? "").trim();
    return /^-?\d+$/.test(text) ? Number(text) : undefined;
  };
  try {
    const attribute = await createAttribute(db, merchant.id, {
      code: String(formData.get("code") ?? "").trim(),
      label: String(formData.get("label") ?? "").trim(),
      type: type as never,
      localizable: formData.get("localizable") === "on",
      options: type === "select" || type === "multiselect" ? options : [],
      validation: {
        ...(num("min") !== undefined ? { min: num("min") } : {}),
        ...(num("max") !== undefined ? { max: num("max") } : {}),
        ...(units.length ? { units } : {}),
      },
    });
    const familyCode = String(formData.get("familyCode") ?? "").trim();
    if (familyCode) {
      const family = await ensureFamily(db, merchant.id, familyCode, familyCode);
      await assignAttributeToFamily(db, family.id, attribute.id, {
        groupCode: String(formData.get("groupCode") ?? "general").trim() || "general",
        required: formData.get("required") === "on",
        position: 100,
      });
    }
    revalidatePath("/dashboard/catalogue/attributes");
    return { errors: [], created: attribute.code };
  } catch (error) {
    if (error instanceof PimError) return { errors: error.issues };
    throw error;
  }
}

export interface ImageFormState {
  errors: string[];
  uploaded?: number;
}

/** Uploads one or more images to a product. Bytes are checked server-side; the browser's file type is ignored. */
export async function uploadImagesAction(_prev: ImageFormState, formData: FormData): Promise<ImageFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const productId = String(formData.get("productId") ?? "");
  const sku = String(formData.get("sku") ?? "");
  const files = formData.getAll("images").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && f.size > 0);
  if (files.length === 0) return { errors: ["Choose at least one image"] };
  const errors: string[] = [];
  let uploaded = 0;
  for (const file of files.slice(0, MAX_IMAGES_PER_PRODUCT)) {
    if (file.size > MAX_IMAGE_BYTES) {
      errors.push(`${file.name}: images must be 2 MB or smaller`);
      continue;
    }
    try {
      await addProductImage(getDb(), merchant.id, productId, new Uint8Array(await file.arrayBuffer()), { alt: String(formData.get("alt") ?? "") });
      uploaded += 1;
    } catch (error) {
      if (error instanceof PimError) errors.push(`${file.name}: ${error.issues.join("; ")}`);
      else throw error;
    }
  }
  revalidatePath(`/dashboard/catalogue/${encodeURIComponent(sku)}`);
  return { errors, uploaded };
}

export async function deleteImageAction(formData: FormData): Promise<void> {
  await requireSession();
  const merchant = await getDemoMerchant();
  await deleteProductImage(getDb(), merchant.id, String(formData.get("imageId") ?? ""));
  revalidatePath(`/dashboard/catalogue/${encodeURIComponent(String(formData.get("sku") ?? ""))}`);
}

export async function makeMainImageAction(formData: FormData): Promise<void> {
  await requireSession();
  const merchant = await getDemoMerchant();
  await makeMainImage(getDb(), merchant.id, String(formData.get("imageId") ?? ""));
  revalidatePath(`/dashboard/catalogue/${encodeURIComponent(String(formData.get("sku") ?? ""))}`);
}
