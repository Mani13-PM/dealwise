import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { appendMessage, getConversation, leadSummary, listMessages, type Message } from "@/lib/conversations";
import type { Db } from "@/lib/db/client";
import { merchants, type MessageCard } from "@/lib/db/schema";
import { getSalesPolicy } from "@/lib/rules/policy";
import { amountsIn, guardReply } from "./guard";
import { CHAT_LIMIT, claimRun, finishRun, hashKey, hit, MERCHANT_AI_LIMIT, type AgentRun } from "./limits";
import type { ModelClient } from "./model";
import type { SearchReranker } from "@/lib/pim/smart-search";
import { buildSystemPrompt } from "./prompt";
import { scriptedTurn } from "./scripted";
import { getAssistantSettings } from "./settings";
import { runTool, shopCurrency, TOOLS, type ToolContext, type ToolOutcome } from "./tools";

/**
 * One assistant turn, used by web chat, WhatsApp and the test chat:
 * read the conversation, decide (Claude or scripted mode), act through
 * tools, check the reply, store it. The AI talks; code decides money.
 */

export const MAX_TOOL_CALLS = 8;
export const HISTORY_LIMIT = 30;
export const SAFE_FALLBACK = "Sorry, I couldn't answer that just now. Please try again in a moment, or ask for the shop owner and they'll reply here.";
export const BUSY_REPLY = "You're sending messages faster than I can keep up. Please wait a few minutes, or ask for the shop owner and they'll reply here.";

export type AssistantMode = NonNullable<AgentRun["mode"]>;

export interface AssistantDeps {
  db: Db;
  /** Claude, or null for scripted mode. */
  model: ModelClient | null;
  /** Re-orders product search results (DW-19); null or absent keeps the lexical order. */
  reranker?: SearchReranker | null;
  /** The shop's own origin, e.g. https://dealwise.example; links elsewhere are removed. */
  appOrigin?: string | null;
  /** Receives streamed text (AI mode only). The stored reply may differ if the guard changed it. */
  onText?: (delta: string) => void;
  now?: Date;
}

export interface AssistantReply {
  message: Message;
  mode: AssistantMode;
  /** True when the guard removed a price or link from the reply. */
  guarded: boolean;
}

interface TurnResult {
  text: string;
  outcomes: ToolOutcome[];
  inputTokens: number;
  outputTokens: number;
}

/** Turns the stored history into alternating user and assistant turns that end with the buyer. */
export function toModelMessages(history: Message[]): Anthropic.MessageParam[] {
  const turns: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of history) {
    if (m.role === "system") continue;
    const role = m.role === "buyer" ? "user" : "assistant";
    const text = m.role === "seller" ? `[The shop owner wrote] ${m.text}` : m.text;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text += `\n\n${text}`;
    else turns.push({ role, text });
  }
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns.map((t) => ({ role: t.role, content: t.text }));
}

const MODEL_TOOLS: Anthropic.Tool[] = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));

async function aiTurn(model: ModelClient, ctx: ToolContext, system: string, history: Message[], onText?: (d: string) => void): Promise<TurnResult> {
  const messages = toModelMessages(history);
  const outcomes: ToolOutcome[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let calls = 0;
  let limitHit = false;

  for (let round = 0; round <= MAX_TOOL_CALLS + 1; round++) {
    const response = await model.turn({ system, messages, tools: MODEL_TOOLS, onText });
    inputTokens += response.inputTokens;
    outputTokens += response.outputTokens;
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");

    if (response.stopReason === "refusal") return { text: SAFE_FALLBACK, outcomes, inputTokens, outputTokens };
    if (toolUses.length === 0) return { text: text || SAFE_FALLBACK, outcomes, inputTokens, outputTokens };
    if (response.stopReason === "max_tokens" || limitHit) return { text: SAFE_FALLBACK, outcomes, inputTokens, outputTokens };

    messages.push({ role: "assistant", content: response.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    if (calls + toolUses.length > MAX_TOOL_CALLS) {
      limitHit = true;
      for (const use of toolUses) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: "Tool limit reached. Answer the buyer now with what you already know." });
      }
    } else {
      for (const use of toolUses) {
        calls++;
        const outcome = await runTool(ctx, use.name, use.input);
        outcomes.push(outcome);
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: outcome.isError, content: JSON.stringify(outcome.result) });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { text: SAFE_FALLBACK, outcomes, inputTokens, outputTokens };
}

/** Product cards are limited to products the reply mentions; commerce cards come from trusted tools. */
function cardsFor(text: string, outcomes: ToolOutcome[]): MessageCard[] {
  const names: Record<string, string> = Object.assign({}, ...outcomes.map((o) => o.names ?? {}));
  const lower = text.toLowerCase();
  const mentioned = Object.entries(names)
    .map(([sku, name]) => ({ sku, at: Math.min(...[lower.indexOf(name.toLowerCase()), lower.indexOf(sku.toLowerCase())].filter((i) => i >= 0)) }))
    .filter((m) => Number.isFinite(m.at))
    .sort((a, b) => a.at - b.at);
  const reasons = new Map(outcomes.flatMap((o) => o.cards.flatMap((card) => (card.type === "product" && card.reason ? [[card.sku, card.reason] as const] : []))));
  const products: MessageCard[] = mentioned.slice(0, 3).map((m) => {
    const reason = reasons.get(m.sku);
    return reason ? { type: "product", sku: m.sku, reason } : { type: "product", sku: m.sku };
  });
  const commerce = outcomes.flatMap((outcome) => outcome.cards.filter((card) => card.type === "cart" || card.type === "payment" || card.type === "quote"));
  return [...products, ...commerce];
}

/**
 * Runs one assistant turn for the conversation and stores the reply. Returns
 * null when there's nothing to send: the seller has taken over, or another
 * turn is already running and will answer the newer message.
 */
export async function runAssistant(deps: AssistantDeps, merchantId: string, conversationId: string, triggerSeq: number): Promise<AssistantReply | null> {
  const { db } = deps;
  const conversation = await getConversation(db, merchantId, conversationId);
  if (conversation.status !== "assistant") return null;
  const run = await claimRun(db, merchantId, conversationId, triggerSeq, deps.now);
  if (!run) return null;

  let mode: AssistantMode = deps.model ? "ai" : "scripted";
  try {
    const [shop] = await db.select().from(merchants).where(eq(merchants.id, merchantId));
    // A test chat (DW-17, G21) runs the same path, but its tools save nothing.
    const ctx: ToolContext = { db, merchantId, conversation, currency: shopCurrency(shop.baseCurrency), reranker: deps.reranker, dryRun: conversation.isTest };
    const history = await listMessages(db, merchantId, conversationId, { limit: HISTORY_LIMIT });
    const buyerMessages = history.filter((m) => m.role === "buyer");
    const lastBuyer = buyerMessages[buyerMessages.length - 1];
    if (!lastBuyer) {
      await finishRun(db, run.id, { status: "skipped", errorCode: "no_buyer_message" });
      return null;
    }

    const who = `${conversation.channel}:${hashKey(conversation.externalId)}`;
    const withinCaps = (await hit(db, `chat:${who}`, CHAT_LIMIT, deps.now)) && (await hit(db, `ai:merchant:${merchantId}`, MERCHANT_AI_LIMIT, deps.now));

    let turn: TurnResult;
    if (!withinCaps) {
      mode = "canned";
      turn = { text: BUSY_REPLY, outcomes: [], inputTokens: 0, outputTokens: 0 };
    } else if (!deps.model) {
      const firstReply = !history.some((m) => m.role === "assistant");
      const scripted = await scriptedTurn(ctx, lastBuyer.text, { firstReply });
      turn = { ...scripted, inputTokens: 0, outputTokens: 0 };
    } else {
      const policy = await getSalesPolicy(db, merchantId);
      const lead = await leadSummary(db, merchantId, conversationId);
      const settings = await getAssistantSettings(db, merchantId);
      const system = buildSystemPrompt(
        { name: shop.name, country: shop.country, currency: shop.baseCurrency, countriesServed: shop.countriesServed, shippingPolicy: shop.shippingPolicy, returnsPolicy: shop.returnsPolicy },
        policy,
        lead,
        settings,
      );
      turn = await aiTurn(deps.model, ctx, system, history, deps.onText);
    }

    // The reply may quote only amounts a tool returned or the buyer said.
    const allowed = [...turn.outcomes.flatMap((o) => o.amounts), ...buyerMessages.flatMap((m) => amountsIn(m.text))];
    const guarded = guardReply(turn.text, allowed, deps.appOrigin ?? null);
    const handedOff = turn.outcomes.some((o) => o.handedOff);
    const toolCalls = turn.outcomes.map((o) => ({ name: o.toolName ?? "unknown", keys: o.inputKeys ?? [], ok: !o.isError }));

    // The seller may have taken over while this turn was running.
    const now = await getConversation(db, merchantId, conversationId);
    if (now.status !== "assistant" && !handedOff) {
      await finishRun(db, run.id, { status: "skipped", mode, errorCode: "taken_over", toolCalls });
      return null;
    }

    const { message } = await appendMessage(db, merchantId, conversationId, { role: "assistant", text: guarded.text, cards: cardsFor(guarded.text, turn.outcomes) });
    await finishRun(db, run.id, { status: "done", mode, toolCalls, inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, errorCode: guarded.changed ? "guard_changed_reply" : null });
    return { message, mode, guarded: guarded.changed };
  } catch (error) {
    const code = error instanceof Error ? error.name : "unknown";
    await finishRun(db, run.id, { status: "failed", mode, errorCode: code });
    if (conversation.channel !== "web") throw error;
    const { message } = await appendMessage(db, merchantId, conversationId, { role: "assistant", text: SAFE_FALLBACK });
    return { message, mode, guarded: false };
  }
}
