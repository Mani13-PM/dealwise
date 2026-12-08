import { isFictionalEmail, isFictionalPhone } from "@/lib/crm/identity";
import type { Db } from "@/lib/db/client";
import { buyerAccounts, customers, merchants, products } from "@/lib/db/schema";

/**
 * DW-16 step 4: the demo data is fictional. Every email is on a reserved
 * example domain, every phone is in a reserved range (555-0100…0199 or
 * Ofcom's 07700 900xxx), every merchant is marked fictional, and no product
 * text names a real brand. Issues name the row and field only, never the
 * value, so a real address or number would not be printed.
 */

/**
 * Real fashion labels, designers and marketplaces that must not appear in
 * product text. Labels that are also everyday words here (Mango the colour,
 * "libas" for clothing, Soch, Kalki) are left out to avoid false alarms.
 */
export const REAL_BRANDS = [
  "Sabyasachi", "Manish Malhotra", "Anita Dongre", "Ritu Kumar", "Tarun Tahiliani", "Masaba", "Manyavar", "Mohey", "Fabindia", "Biba",
  "W for Woman", "Global Desi", "Aurelia", "Meena Bazaar", "Nalli", "Taneira", "Raymond",
  "Zara", "H&M", "Gucci", "Prada", "Chanel", "Louis Vuitton", "Dior", "Versace", "Nike", "Adidas", "Levi's", "Uniqlo", "Shein",
  "Myntra", "Ajio", "Nykaa", "Amazon", "Flipkart", "Etsy",
];

export interface DataIssue {
  table: string;
  id: string;
  field: string;
  problem: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BRAND = new RegExp(`(?<![A-Za-z])(?:${REAL_BRANDS.map(escape).join("|")})(?![A-Za-z])`, "i");

/** The real brand a text names, or null. */
export function brandIn(text: string): string | null {
  const match = text.match(BRAND);
  return match ? match[0] : null;
}

export async function checkDemoData(db: Db): Promise<DataIssue[]> {
  const issues: DataIssue[] = [];
  for (const m of await db.select({ id: merchants.id, fictional: merchants.fictional, contactEmail: merchants.contactEmail }).from(merchants)) {
    if (!m.fictional) issues.push({ table: "merchants", id: m.id, field: "fictional", problem: "not marked fictional" });
    if (m.contactEmail && !isFictionalEmail(m.contactEmail)) issues.push({ table: "merchants", id: m.id, field: "contact_email", problem: "not a reserved example domain" });
  }
  for (const c of await db.select({ id: customers.id, email: customers.email, phone: customers.phone }).from(customers)) {
    if (c.email && !isFictionalEmail(c.email)) issues.push({ table: "customers", id: c.id, field: "email", problem: "not a reserved example domain" });
    if (c.phone && !isFictionalPhone(c.phone)) issues.push({ table: "customers", id: c.id, field: "phone", problem: "not in a reserved range" });
  }
  for (const a of await db.select({ id: buyerAccounts.id, email: buyerAccounts.email }).from(buyerAccounts)) {
    if (!isFictionalEmail(a.email)) issues.push({ table: "buyer_accounts", id: a.id, field: "email", problem: "not a reserved example domain" });
  }
  for (const p of await db.select({ id: products.id, sku: products.sku, name: products.name, description: products.description, search: products.searchDescription }).from(products)) {
    for (const [field, text] of [["name", p.name], ["description", p.description], ["search_description", p.search]] as const) {
      const brand = brandIn(text);
      if (brand) issues.push({ table: "products", id: p.sku, field, problem: `names a real brand (${brand})` });
    }
  }
  return issues;
}
