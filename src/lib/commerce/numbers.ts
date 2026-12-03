import { sql } from "drizzle-orm";
import { counters } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";

const PREFIX = { order: "ORD", quote: "Q" } as const;

/** Next human-readable number for a merchant, e.g. ORD-1001 or Q-1001. One atomic upsert, so safe under concurrency. */
export async function nextNumber(db: Executor, merchantId: string, name: keyof typeof PREFIX): Promise<string> {
  const [row] = await db
    .insert(counters)
    .values({ merchantId, name, value: 1001 })
    .onConflictDoUpdate({ target: [counters.merchantId, counters.name], set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return `${PREFIX[name]}-${row.value}`;
}
