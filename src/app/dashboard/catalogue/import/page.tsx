import Link from "next/link";
import { ImportForm } from "./import-form";

export const metadata = { title: "Import catalogue · Dealwise AI Assistant" };

const EXAMPLE = `sku,name,family,moq,lead_time_days,currency,sample_unit_price,floor_unit_price,tiers,attr.colour_options,attr.max_print_colours,attr.print_area,attr.marketing_name@en
CT-004,Jute shopper,tote_bags,300,30,EUR,4.00,2.10,300:2.80|1000:2.40,natural,2,28 cm,Jute shopper`;

export default function ImportPage() {
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <Link href="/dashboard/catalogue" className="text-sm text-muted-foreground hover:text-foreground">
        ← Catalogue
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Import catalogue CSV</h1>
        <p className="text-sm text-muted-foreground">
          Rows update existing products by SKU and create new ones. Bad rows are rejected with a reason; the rest import together. Every change becomes a new product
          version.
        </p>
      </div>
      <ImportForm example={EXAMPLE} />
    </div>
  );
}
