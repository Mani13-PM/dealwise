import { sql } from "drizzle-orm";
import { bigint, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { ts } from "./columns";
import { conversations } from "./conversations";
import { merchants } from "./merchant";

// ---------------------------------------------------------------------------
// Assistant runs (DW-07): one row per assistant turn. A partial unique index
// allows only one running turn per conversation, and failed WhatsApp turns
// can be retried from here.
// ---------------------------------------------------------------------------

export const agentRunStatus = pgEnum("agent_run_status", ["running", "done", "failed", "skipped"]);
export const agentRunMode = pgEnum("agent_run_mode", ["ai", "scripted", "canned"]);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** The last buyer message this run answers. */
    triggerSeq: bigint("trigger_seq", { mode: "number" }).notNull(),
    status: agentRunStatus("status").notNull().default("running"),
    mode: agentRunMode("mode"),
    attempts: integer("attempts").notNull().default(1),
    /** Tool names and argument keys only: never free text from the buyer. */
    toolCalls: jsonb("tool_calls").$type<{ name: string; keys: string[]; ok: boolean }[]>().notNull().default([]),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    errorCode: text("error_code"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    uniqueIndex("agent_runs_one_running").on(t.conversationId).where(sql`${t.status} = 'running'`),
    index("agent_runs_status").on(t.status, t.startedAt),
  ],
);

/** Fixed-window counters for chat and AI caps (no Redis in this stack). */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
