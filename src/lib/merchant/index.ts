import { eq } from "drizzle-orm";
import type { Executor } from "@/lib/pim/service";
import { merchants } from "@/lib/db/schema";
import { isCurrency, type Currency } from "@/lib/money";

/** What buyers may see about a merchant: no contact details beyond the public email, no billing. */
export interface PublicMerchant {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  country: string;
  baseCurrency: Currency;
  defaultLocale: string;
  countriesServed: string[];
  shippingPolicy: string;
  returnsPolicy: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export async function getMerchantBySlug(db: Executor, slug: string): Promise<PublicMerchant | null> {
  if (!SLUG.test(slug)) return null;
  const [row] = await db.select().from(merchants).where(eq(merchants.slug, slug));
  if (!row || !isCurrency(row.baseCurrency)) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    country: row.country,
    baseCurrency: row.baseCurrency,
    defaultLocale: row.defaultLocale,
    countriesServed: row.countriesServed,
    shippingPolicy: row.shippingPolicy,
    returnsPolicy: row.returnsPolicy,
  };
}
