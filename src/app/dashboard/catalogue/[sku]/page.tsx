import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/ui/field";
import { formatMoney, isCurrency, type Currency } from "@/lib/money";
import { getProduct, listFamilies, listProductHistory, PRODUCT_CURRENCIES } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { ImageManager } from "../image-manager";
import { ProductForm } from "../product-form";
import { editorLocales, toFormValues } from "../values";

const MONEY_FIELDS = new Set(["price", "minPrice"]);

/** Human-readable value for the history panel. */
function describe(field: string, value: unknown, currency: Currency): string {
  if (value === null || value === undefined || value === "") return "—";
  if (MONEY_FIELDS.has(field) && typeof value === "number") return formatMoney(value, currency);
  if (field === "variants" && Array.isArray(value)) {
    return (value as { size: string; colour: string }[]).map((v) => `${v.size}/${v.colour}`).join(", ");
  }
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (typeof v.amount === "string" && typeof v.unit === "string") return `${v.amount} ${v.unit}`;
    if (typeof v.amount === "number" && typeof v.currency === "string" && isCurrency(v.currency)) return formatMoney(v.amount, v.currency);
    return JSON.stringify(value);
  }
  return String(value);
}

export default async function ProductPage({ params, searchParams }: PageProps<"/dashboard/catalogue/[sku]">) {
  const { sku } = await params;
  const { created } = await searchParams;
  const db = getDb();
  const merchant = await getDemoMerchant();
  const product = await getProduct(db, merchant.id, decodeURIComponent(sku));
  if (!product) notFound();
  const [families, history] = await Promise.all([listFamilies(db, merchant.id), listProductHistory(db, product.id)]);

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
      <div className="flex flex-col gap-4">
        <Link href="/dashboard/catalogue" className="text-sm text-muted-foreground hover:text-foreground">
          ← Catalogue
        </Link>
        <div>
          <h1 className="text-xl font-semibold">
            <span className="font-mono">{product.sku}</span> · {product.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            Version {product.version} · {product.completeness}% complete · {product.active ? "Active" : "Archived"}
          </p>
        </div>
        {created ? <Notice>Product created.</Notice> : null}
        <ImageManager productId={product.id} sku={product.sku} name={product.name} imageIds={product.imageIds} />
        <ProductForm
          mode="edit"
          values={toFormValues(product)}
          families={families}
          locales={editorLocales(merchant.defaultLocale, Object.keys(product.attributes.locales))}
          currencies={PRODUCT_CURRENCIES}
        />
      </div>
      <aside className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">History</h2>
        <ol className="flex flex-col gap-3">
          {history.map((entry) => (
            <li key={entry.version} className="rounded-lg border p-3 text-sm">
              <div className="flex justify-between">
                <span className="font-medium">v{entry.version}</span>
                <time className="text-xs text-muted-foreground" dateTime={entry.createdAt.toISOString()}>
                  {entry.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                </time>
              </div>
              <p className="text-xs text-muted-foreground">
                {entry.actor} via {entry.source}
              </p>
              <ul className="mt-2 space-y-1 text-xs">
                {entry.changes.map((change) => (
                  <li key={change.field} className="break-words">
                    {change.field === "created" ? (
                      "Created"
                    ) : (
                      <>
                        <span className="font-mono">{change.field}</span>: {describe(change.field, change.from, product.currency)} → {describe(change.field, change.to, product.currency)}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
