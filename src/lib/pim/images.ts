import { and, asc, count, eq } from "drizzle-orm";
import { productImages, products } from "@/lib/db/schema";
import { PimError } from "./errors";
import type { Executor } from "./service";

/**
 * Product images. Uploads are accepted only when their bytes are a PNG, JPEG
 * or WebP image; the browser's declared type and file name are ignored. SVG is
 * accepted only from the seed's own generator (`trusted: true`), never from an
 * upload, because SVG can carry scripts.
 */

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGES_PER_PRODUCT = 8;
export type ImageType = "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";

/** Detects the image type from its first bytes. */
export function sniffImageType(bytes: Uint8Array): Exclude<ImageType, "image/svg+xml"> | null {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return "image/png";
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export async function addProductImage(
  db: Executor,
  merchantId: string,
  productId: string,
  bytes: Uint8Array,
  opts: { alt?: string; trustedSvg?: boolean } = {},
): Promise<{ id: string }> {
  if (bytes.byteLength === 0) throw new PimError("validation", ["The file is empty"]);
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new PimError("validation", [`Images must be ${MAX_IMAGE_BYTES / 1024 / 1024} MB or smaller`]);
  const contentType: ImageType | null = opts.trustedSvg ? "image/svg+xml" : sniffImageType(bytes);
  if (!contentType) throw new PimError("validation", ["Only PNG, JPEG or WebP images can be uploaded"]);

  const [product] = await db.select({ id: products.id }).from(products).where(and(eq(products.merchantId, merchantId), eq(products.id, productId)));
  if (!product) throw new PimError("not_found", ["Product not found"]);
  const [{ n }] = await db.select({ n: count() }).from(productImages).where(eq(productImages.productId, productId));
  if (n >= MAX_IMAGES_PER_PRODUCT) throw new PimError("validation", [`A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`]);

  const [row] = await db
    .insert(productImages)
    .values({ merchantId, productId, position: n, contentType, bytes, byteLength: bytes.byteLength, alt: (opts.alt ?? "").slice(0, 200) })
    .returning({ id: productImages.id });
  return row;
}

export async function deleteProductImage(db: Executor, merchantId: string, imageId: string): Promise<void> {
  const [row] = await db
    .delete(productImages)
    .where(and(eq(productImages.merchantId, merchantId), eq(productImages.id, imageId)))
    .returning({ productId: productImages.productId });
  if (!row) return;
  const rest = await db.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, row.productId)).orderBy(asc(productImages.position), asc(productImages.createdAt));
  for (const [position, image] of rest.entries()) await db.update(productImages).set({ position }).where(eq(productImages.id, image.id));
}

/** Moves an image to the front so it becomes the main image. */
export async function makeMainImage(db: Executor, merchantId: string, imageId: string): Promise<void> {
  const [target] = await db.select().from(productImages).where(and(eq(productImages.merchantId, merchantId), eq(productImages.id, imageId)));
  if (!target) return;
  const all = await db.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, target.productId)).orderBy(asc(productImages.position), asc(productImages.createdAt));
  const ordered = [target.id, ...all.map((i) => i.id).filter((id) => id !== target.id)];
  for (const [position, id] of ordered.entries()) await db.update(productImages).set({ position }).where(eq(productImages.id, id));
}

export async function getProductImage(db: Executor, imageId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(imageId)) return null;
  const [row] = await db
    .select({ contentType: productImages.contentType, bytes: productImages.bytes, byteLength: productImages.byteLength })
    .from(productImages)
    .where(eq(productImages.id, imageId));
  return row ?? null;
}

/** Response headers for serving a stored image. Images are immutable by id. */
export function imageHeaders(contentType: string, byteLength: number): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Content-Length": String(byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "Cross-Origin-Resource-Policy": "same-site",
  };
}
