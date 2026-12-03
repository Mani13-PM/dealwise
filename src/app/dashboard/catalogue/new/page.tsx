import Link from "next/link";
import { listFamilies, PRODUCT_CURRENCIES } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { ProductForm } from "../product-form";
import { editorLocales, EMPTY_PRODUCT } from "../values";

export const metadata = { title: "New product · Dealwise AI Assistant" };

export default async function NewProductPage() {
  const merchant = await getDemoMerchant();
  const families = await listFamilies(getDb(), merchant.id);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/catalogue" className="text-sm text-muted-foreground hover:text-foreground">
        ← Catalogue
      </Link>
      <h1 className="text-xl font-semibold">New product</h1>
      <ProductForm
        mode="create"
        values={{ ...EMPTY_PRODUCT, currency: merchant.baseCurrency, familyCode: families[0]?.code ?? "" }}
        families={families}
        locales={editorLocales(merchant.defaultLocale)}
        currencies={PRODUCT_CURRENCIES}
      />
    </div>
  );
}
