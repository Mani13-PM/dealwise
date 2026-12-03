import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney, type Currency } from "@/lib/money";
import { listProducts } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";

export const metadata = { title: "Products · Dealwise AI Assistant" };

const AVAILABILITY: Record<string, string> = { in_stock: "In stock", made_to_order: "Made to order", out_of_stock: "Out of stock" };

export default async function CataloguePage() {
  const merchant = await getDemoMerchant();
  const items = await listProducts(getDb(), merchant.id, { includeInactive: true });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-xl font-semibold">Products</h1>
          <p className="text-sm text-muted-foreground">
            {items.length} products for {merchant.name}. The assistant, storefront and quotes all read from this catalogue.
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          <Link href="/dashboard/catalogue/export" className={buttonVariants({ variant: "outline" })} prefetch={false}>
            Export CSV
          </Link>
          <Link href="/dashboard/catalogue/import" className={buttonVariants({ variant: "outline" })}>
            Import CSV
          </Link>
          <Link href="/dashboard/catalogue/new" className={buttonVariants()}>
            New product
          </Link>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">No products yet. Import a CSV or create one.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">SKU</th>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2">Sizes in stock</th>
                <th className="px-3 py-2">Availability</th>
                <th className="px-3 py-2 text-right">Lead time</th>
                <th className="px-3 py-2 text-right">Complete</th>
                <th className="px-3 py-2 text-right">Version</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const currency = p.currency as Currency;
                return (
                  <tr key={p.id} className="border-t">
                    <td className="whitespace-nowrap px-3 py-2 font-mono">
                      <Link className="underline-offset-4 hover:underline" href={`/dashboard/catalogue/${encodeURIComponent(p.sku)}`}>
                        {p.sku}
                      </Link>
                    </td>
                    <td className="flex items-center gap-2 px-3 py-2">
                      {p.imageIds[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element -- served from our own image route
                        <img src={`/api/images/${p.imageIds[0]}`} alt="" className="h-10 w-8 rounded object-cover" />
                      ) : null}
                      {p.name}
                      {p.active ? null : <span className="ml-2 text-xs text-muted-foreground">(archived)</span>}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{p.category}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(p.price, currency)}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {p.stock
                        .filter((v) => v.stock > 0)
                        .map((v) => `${v.size} ${v.colour} (${v.stock})`)
                        .join(", ") || "None"}
                    </td>
                    <td className="px-3 py-2">{AVAILABILITY[p.availability]}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.leadTimeDays} days</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.completeness}%</td>
                    <td className="px-3 py-2 text-right tabular-nums">v{p.version}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
