import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { addProductImage, deleteProductImage, getProduct, getProductImage, imageHeaders, makeMainImage, MAX_IMAGE_BYTES, PimError, sniffImageType } from "./index";

let handle: DbHandle;
let merchantId: string;

const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const webp = () => new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ");
const text = (s: string) => new TextEncoder().encode(s);

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db, { products: "core" })).merchantId;
});
afterAll(async () => handle.close());

describe("DW-02 product images", () => {
  it("seeds one PNG illustration per product, idempotently (DW-18)", async () => {
    const product = await getProduct(handle.db, merchantId, "LG-102");
    expect(product?.imageIds).toHaveLength(1);
    await seedDemo(handle.db, { products: "core" });
    expect((await getProduct(handle.db, merchantId, "LG-102"))?.imageIds).toEqual(product?.imageIds);
    const image = await getProductImage(handle.db, product!.imageIds[0]);
    expect(image?.contentType).toBe("image/png");
    expect(sniffImageType(image!.bytes)).toBe("image/png");
  });

  it("detects PNG, JPEG and WebP from bytes, not names", () => {
    expect(sniffImageType(png())).toBe("image/png");
    expect(sniffImageType(jpeg())).toBe("image/jpeg");
    expect(sniffImageType(webp())).toBe("image/webp");
    expect(sniffImageType(text("GIF89a"))).toBeNull();
    expect(sniffImageType(text("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImageType(text("<html>"))).toBeNull();
  });

  it("accepts real image bytes and rejects everything else", async () => {
    const product = (await getProduct(handle.db, merchantId, "AK-210"))!;
    for (const bytes of [png(), jpeg(), webp()]) await expect(addProductImage(handle.db, merchantId, product.id, bytes)).resolves.toHaveProperty("id");
    await expect(addProductImage(handle.db, merchantId, product.id, text("<svg onload=alert(1)></svg>"))).rejects.toThrow(/Only PNG, JPEG or WebP/);
    await expect(addProductImage(handle.db, merchantId, product.id, new Uint8Array())).rejects.toThrow(/empty/);
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(png());
    await expect(addProductImage(handle.db, merchantId, product.id, big)).rejects.toThrow(/2 MB/);
    expect((await getProduct(handle.db, merchantId, "AK-210"))?.imageIds).toHaveLength(4);
  });

  it("limits a product to 8 images", async () => {
    const product = (await getProduct(handle.db, merchantId, "AK-214"))!;
    for (let i = 0; i < 7; i += 1) await addProductImage(handle.db, merchantId, product.id, png());
    await expect(addProductImage(handle.db, merchantId, product.id, png())).rejects.toBeInstanceOf(PimError);
  });

  it("will not attach images to another merchant's product", async () => {
    const product = (await getProduct(handle.db, merchantId, "SR-301"))!;
    await expect(addProductImage(handle.db, "00000000-0000-4000-8000-000000000000", product.id, png())).rejects.toThrow(/not found/);
  });

  it("reorders and deletes images", async () => {
    const seeded = (await getProduct(handle.db, merchantId, "KS-410"))!;
    await addProductImage(handle.db, merchantId, seeded.id, png());
    const product = (await getProduct(handle.db, merchantId, "KS-410"))!;
    const [first, second] = product.imageIds;
    await makeMainImage(handle.db, merchantId, second);
    expect((await getProduct(handle.db, merchantId, "KS-410"))?.imageIds).toEqual([second, first]);
    await deleteProductImage(handle.db, merchantId, second);
    expect((await getProduct(handle.db, merchantId, "KS-410"))?.imageIds).toEqual([first]);
  });

  it("serves images with safe headers and rejects bad ids", async () => {
    expect(await getProductImage(handle.db, "../../etc/passwd")).toBeNull();
    const headers = imageHeaders("image/png", 12);
    expect(headers).toMatchObject({ "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" });
    expect(headers["Content-Security-Policy"]).toContain("sandbox");
  });
});
