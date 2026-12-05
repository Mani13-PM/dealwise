/* eslint-disable @next/next/no-img-element -- product images come from our own /api/images route and are already sized. */
import Link from "next/link";
import type { ProductCard as Card } from "@/lib/pim";

const BADGE: Partial<Record<Card["availability"], string>> = { made_to_order: "Made to order", out_of_stock: "Sold out" };

export function ProductCard({ product }: { product: Card }) {
  const badge = BADGE[product.availability];
  return (
    <Link href={`/p/${product.sku}`} className="flex min-w-0 flex-col gap-1.5 text-[#1E1A17] no-underline" data-testid="product-card">
      <span className="relative block">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} className="aspect-[4/5] w-full rounded-sm bg-[#F6F1EA] object-cover" />
        ) : (
          <span className="block aspect-[4/5] w-full rounded-sm bg-[#F6F1EA]" />
        )}
        {badge ? <span className="absolute left-2.5 top-2.5 rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold">{badge}</span> : null}
      </span>
      <span className="text-[15px]">{product.name}</span>
      <span className="font-semibold">{product.priceFormatted}</span>
    </Link>
  );
}

export function ProductGrid({ products }: { products: Card[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-6">
      {products.map((p) => (
        <ProductCard key={p.sku} product={p} />
      ))}
    </div>
  );
}
