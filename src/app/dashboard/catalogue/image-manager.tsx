"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Notice } from "@/components/ui/field";
import { deleteImageAction, makeMainImageAction, uploadImagesAction, type ImageFormState } from "./actions";

export function ImageManager({ productId, sku, name, imageIds }: { productId: string; sku: string; name: string; imageIds: string[] }) {
  const [state, action, pending] = useActionState<ImageFormState, FormData>(uploadImagesAction, { errors: [] });
  return (
    <section className="flex flex-col gap-3" aria-labelledby="images-heading">
      <h2 id="images-heading" className="text-sm font-semibold">
        Images
      </h2>
      {imageIds.length === 0 ? <p className="text-sm text-muted-foreground">No images yet.</p> : null}
      <ul className="flex flex-wrap gap-3">
        {imageIds.map((id, index) => (
          <li key={id} className="flex w-28 flex-col gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element -- served from our own image route */}
            <img src={`/api/images/${id}`} alt={`${name}, image ${index + 1}`} className="h-36 w-28 rounded-md border object-cover" />
            {index === 0 ? (
              <span className="text-xs text-muted-foreground">Main image</span>
            ) : (
              <form action={makeMainImageAction}>
                <input type="hidden" name="imageId" value={id} />
                <input type="hidden" name="sku" value={sku} />
                <button type="submit" className="text-xs underline-offset-4 hover:underline">
                  Make main
                </button>
              </form>
            )}
            <form action={deleteImageAction}>
              <input type="hidden" name="imageId" value={id} />
              <input type="hidden" name="sku" value={sku} />
              <button type="submit" className="text-xs text-destructive underline-offset-4 hover:underline">
                Remove
              </button>
            </form>
          </li>
        ))}
      </ul>
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="sku" value={sku} />
        <label className="text-sm">
          <span className="sr-only">Images to upload</span>
          <input type="file" name="images" accept="image/png,image/jpeg,image/webp" multiple className="text-sm" />
        </label>
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? "Uploading…" : "Upload"}
        </Button>
        <span className="text-xs text-muted-foreground">PNG, JPEG or WebP, up to 2 MB each, 8 per product.</span>
      </form>
      <ErrorList errors={state.errors} />
      {state.uploaded ? <Notice>Uploaded {state.uploaded} image{state.uploaded === 1 ? "" : "s"}.</Notice> : null}
    </section>
  );
}
