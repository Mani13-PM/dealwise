import Link from "next/link";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { listFamilies } from "@/lib/pim";
import { getDb, getDemoExporter } from "@/server/db";
import { ProductForm } from "../product-form";
import { editorLocales, EMPTY_PRODUCT } from "../values";

export const metadata = { title: "New product · ExportQuote" };

export default async function NewProductPage() {
  const exporter = await getDemoExporter();
  const families = await listFamilies(getDb(), exporter.id);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/catalogue" className="text-sm text-muted-foreground hover:text-foreground">
        ← Catalogue
      </Link>
      <h1 className="text-xl font-semibold">New product</h1>
      <ProductForm
        mode="create"
        values={{ ...EMPTY_PRODUCT, currency: exporter.baseCurrency, familyCode: families[0]?.code ?? "" }}
        families={families}
        locales={editorLocales(exporter.defaultLocale)}
        currencies={SUPPORTED_CURRENCIES}
      />
    </div>
  );
}
