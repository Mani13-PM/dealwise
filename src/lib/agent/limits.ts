import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { agentRuns, rateLimits } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";

/** Defaults from GAPS.md G5. A cap reached means a fixed reply and no AI call. */
export const CHAT_LIMIT = { count: 20, windowSeconds: 10 * 60 };
export const MERCHANT_AI_LIMIT = { count: 500, windowSeconds: 24 * 60 * 60 };
/** A running turn older than this is treated as lost (G6). */
export const STALE_RUN_MS = 2 * 60 * 1000;

/** Hashes a phone, email or visitor id before it is used in a counter key. */
export function hashKey(value: string): string {
  return createHash("sha256")
    .update(`${process.env.SESSION_SECRET ?? ""}:${value}`)
    .digest("base64url")
    .slice(0, 22);
}

/**
 * Counts one hit in a fixed window and reports whether it is within the limit.
 * Safe under concurrency: the increment is a single upsert.
 */
export async function hit(db: Executor, key: string, limit: { count: number; windowSeconds: number }, now = new Date()): Promise<boolean> {
  const windowMs = limit.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });
  // Old windows are cleared now and then, on write.
  if (row.count === 1) await db.delete(rateLimits).where(and(eq(rateLimits.key, key), lt(rateLimits.windowStart, new Date(now.getTime() - 24 * 60 * 60 * 1000))));
  return row.count <= limit.count;
}

export type AgentRun = typeof agentRuns.$inferSelect;

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/**
 * Starts the one running turn a conversation may have. Returns null when
 * another turn is already running; that turn will see the newer message.
 * A turn running for longer than STALE_RUN_MS is marked failed and replaced.
 */
export async function claimRun(db: Executor, merchantId: string, conversationId: string, triggerSeq: number, now = new Date()): Promise<AgentRun | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const [run] = await db.insert(agentRuns).values({ merchantId, conversationId, triggerSeq, startedAt: now }).returning();
      return run;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const stale = await db
        .update(agentRuns)
        .set({ status: "failed", errorCode: "stale", finishedAt: now })
        .where(and(eq(agentRuns.conversationId, conversationId), eq(agentRuns.status, "running"), lt(agentRuns.startedAt, new Date(now.getTime() - STALE_RUN_MS))))
        .returning({ id: agentRuns.id });
      if (stale.length === 0) return null;
    }
  }
  return null;
}

export async function finishRun(
  db: Executor,
  runId: string,
  outcome: Pick<AgentRun, "status"> & Partial<Pick<AgentRun, "mode" | "toolCalls" | "inputTokens" | "outputTokens" | "errorCode">>,
): Promise<void> {
  await db
    .update(agentRuns)
    .set({ ...outcome, finishedAt: new Date() })
    .where(eq(agentRuns.id, runId));
}
