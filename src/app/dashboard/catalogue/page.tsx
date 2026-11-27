import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney, type Currency } from "@/lib/money";
import { listProducts } from "@/lib/pim";
import { getDb, getDemoExporter } from "@/server/db";

export const metadata = { title: "Catalogue · ExportQuote" };

export default async function CataloguePage() {
  const exporter = await getDemoExporter();
  const items = await listProducts(getDb(), exporter.id, { includeInactive: true });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-xl font-semibold">Catalogue</h1>
          <p className="text-sm text-muted-foreground">
            {items.length} products for {exporter.name}. Quotes always price from a saved product version.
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
                <th className="px-3 py-2">Size</th>
                <th className="px-3 py-2 text-right">MOQ</th>
                <th className="px-3 py-2">Price tiers</th>
                <th className="px-3 py-2 text-right">Sample</th>
                <th className="px-3 py-2 text-right">Lead time</th>
                <th className="px-3 py-2 text-right">Complete</th>
                <th className="px-3 py-2">Status</th>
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
                    <td className="px-3 py-2">{p.name}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {p.dimensions}
                      {p.gsm ? `, ${p.gsm} gsm` : ""}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.moq.toLocaleString("en-GB")}</td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {p.tiers.map((t) => `${t.minQty.toLocaleString("en-GB")}+: ${formatMoney(t.unitPrice, currency)}`).join(" · ")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(p.sampleUnitPrice, currency)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.leadTimeDays} days</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.completeness}%</td>
                    <td className="px-3 py-2">{p.active ? "Active" : "Archived"}</td>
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
