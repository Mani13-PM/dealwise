import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getCustomerContext } from "@/lib/crm";
import { conversations, customers, leads, merchants, messages, type LeadDetails, type MessageCard } from "@/lib/db/schema";
import { formatMoney, isCurrency } from "@/lib/money";
import type { Executor } from "@/lib/pim/service";

/**
 * Conversations, messages and leads. Every function takes the merchant id and
 * checks the conversation belongs to that merchant.
 */

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type Channel = Conversation["channel"];
export type LeadStage = Lead["stage"];
export type LeadIntent = Lead["intent"];

export const MAX_MESSAGE_LENGTH = 4000;

export class ConversationError extends Error {
  constructor(
    public readonly code: "validation" | "not_found",
    public readonly issues: string[],
  ) {
    super(issues.join("; "));
    this.name = "ConversationError";
  }
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

/** The conversation for a channel thread, created (with its lead) on first contact. Safe under concurrency. */
export async function getOrCreateConversation(
  db: Executor,
  merchantId: string,
  thread: { channel: Channel; externalId: string; customerId?: string | null; /** The seller's test chat (DW-17). */ isTest?: boolean },
): Promise<Conversation> {
  const externalId = thread.externalId.trim();
  if (!externalId || externalId.length > 200) throw new ConversationError("validation", ["externalId: 1 to 200 characters"]);
  const [created] = await db
    .insert(conversations)
    .values({ merchantId, channel: thread.channel, externalId, customerId: thread.customerId ?? null, isTest: thread.isTest ?? false })
    .onConflictDoNothing()
    .returning();
  if (created) {
    await db.insert(leads).values({ merchantId, conversationId: created.id }).onConflictDoNothing();
    return created;
  }
  const [existing] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.channel, thread.channel), eq(conversations.externalId, externalId)));
  if (!existing) throw new ConversationError("not_found", ["Conversation disappeared while being created"]);
  if (thread.customerId && !existing.customerId) return linkCustomer(db, merchantId, existing.id, thread.customerId);
  return existing;
}

export async function getConversation(db: Executor, merchantId: string, conversationId: string): Promise<Conversation> {
  const [row] = /^[0-9a-f-]{36}$/i.test(conversationId)
    ? await db.select().from(conversations).where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, conversationId)))
    : [];
  if (!row) throw new ConversationError("not_found", ["Conversation not found"]);
  return row;
}

/**
 * Links a conversation to a customer. Callers must only pass a customer found
 * from a verified identity (storefront sign-in or WhatsApp sender), never from
 * text the buyer typed.
 */
export async function linkCustomer(db: Executor, merchantId: string, conversationId: string, customerId: string): Promise<Conversation> {
  const [customer] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.merchantId, merchantId), eq(customers.id, customerId)));
  if (!customer) throw new ConversationError("not_found", ["Customer not found"]);
  const [row] = await db
    .update(conversations)
    .set({ customerId, updatedAt: new Date() })
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, conversationId)))
    .returning();
  if (!row) throw new ConversationError("not_found", ["Conversation not found"]);
  return row;
}

export async function setConversationStatus(db: Executor, merchantId: string, conversationId: string, status: Conversation["status"]): Promise<Conversation> {
  const [row] = await db
    .update(conversations)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.id, conversationId)))
    .returning();
  if (!row) throw new ConversationError("not_found", ["Conversation not found"]);
  return row;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export interface NewMessage {
  role: Message["role"];
  text: string;
  cards?: MessageCard[];
  /** The channel's own id; a second delivery with the same id is skipped. */
  channelMessageId?: string;
}

export async function appendMessage(db: Executor, merchantId: string, conversationId: string, input: NewMessage): Promise<{ message: Message; duplicate: boolean }> {
  const text = input.text.trim();
  if (!text) throw new ConversationError("validation", ["text: a message cannot be empty"]);
  if (text.length > MAX_MESSAGE_LENGTH) throw new ConversationError("validation", [`text: at most ${MAX_MESSAGE_LENGTH} characters`]);
  await getConversation(db, merchantId, conversationId);

  const [inserted] = await db
    .insert(messages)
    .values({ merchantId, conversationId, role: input.role, text, cards: input.cards ?? [], channelMessageId: input.channelMessageId ?? null })
    .onConflictDoNothing()
    .returning();
  if (!inserted) {
    const [existing] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.merchantId, merchantId), eq(messages.channelMessageId, input.channelMessageId!)));
    return { message: existing, duplicate: true };
  }
  await db
    .update(conversations)
    .set({ lastMessageAt: inserted.createdAt, ...(inserted.role === "buyer" ? { lastBuyerMessageAt: inserted.createdAt } : {}), updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
  return { message: inserted, duplicate: false };
}

export async function listMessages(db: Executor, merchantId: string, conversationId: string, opts: { limit?: number } = {}): Promise<Message[]> {
  await getConversation(db, merchantId, conversationId);
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const newest = await db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(desc(messages.seq)).limit(limit);
  return newest.reverse();
}

export interface ConversationListItem extends Conversation {
  lastMessage: string | null;
  stage: LeadStage;
}

/** A customer's conversations, newest first, with the last message (CRM-06). */
export async function listCustomerConversations(db: Executor, merchantId: string, customerId: string): Promise<ConversationListItem[]> {
  const lastMessage = sql<string | null>`(select ${messages.text} from ${messages} where ${messages.conversationId} = ${conversations.id} order by ${messages.seq} desc limit 1)`;
  const rows = await db
    .select({ conversation: conversations, lastMessage, stage: leads.stage })
    .from(conversations)
    .innerJoin(leads, eq(leads.conversationId, conversations.id))
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.customerId, customerId)))
    .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`), asc(conversations.id));
  return rows.map((r) => ({ ...r.conversation, lastMessage: r.lastMessage, stage: r.stage }));
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

const tags = z.array(z.string().trim().min(1).max(40)).max(10);

export const leadDetailsSchema = z
  .object({
    occasion: z.string().trim().min(1).max(80),
    style: z.string().trim().min(1).max(80),
    colours: tags,
    sizes: tags.transform((list) => list.map((s) => s.toUpperCase())),
    budgetMinor: z.number().int("budget: whole cents").min(0, "budget: cannot be negative").max(100_000_000),
    quantity: z.number().int().min(1, "quantity: at least 1").max(1000),
    neededBy: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "neededBy: use a date such as 2027-01-20")
      .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "neededBy: not a real date"),
    destinationCountry: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "destinationCountry: a two-letter country code such as US"),
    customisation: z.string().trim().min(1).max(500),
    notes: z.string().trim().min(1).max(1000),
  })
  .partial()
  .strict();

export const LEAD_INTENTS = ["unknown", "product_enquiry", "price_enquiry", "custom_order", "bulk_order", "support"] as const satisfies readonly LeadIntent[];

/** Details the assistant should collect before recommending, in the order to ask for them (AGT-02). */
const REQUIRED: { key: keyof LeadDetails; name: string; label: string }[] = [
  { key: "occasion", name: "occasion", label: "occasion" },
  { key: "sizes", name: "size", label: "size" },
  { key: "budgetMinor", name: "budget", label: "budget" },
  { key: "neededBy", name: "neededBy", label: "date needed" },
  { key: "destinationCountry", name: "destinationCountry", label: "destination" },
];

export function missingDetails(details: LeadDetails): string[] {
  return REQUIRED.filter(({ key }) => {
    const value = details[key];
    return value === undefined || (Array.isArray(value) && value.length === 0);
  }).map((r) => r.name);
}

const STAGE_ORDER: LeadStage[] = ["new", "qualifying", "qualified", "quoted", "won", "lost"];

export async function getLead(db: Executor, merchantId: string, conversationId: string): Promise<Lead> {
  const [row] = await db.select().from(leads).where(and(eq(leads.merchantId, merchantId), eq(leads.conversationId, conversationId)));
  if (!row) throw new ConversationError("not_found", ["Lead not found"]);
  return row;
}

/**
 * Merges new details into the lead: values given replace earlier ones,
 * anything not given is kept. A lead moves forward to qualifying, then to
 * qualified once nothing required is missing; it never moves backwards.
 */
export async function updateLead(db: Executor, merchantId: string, conversationId: string, update: { intent?: LeadIntent; details?: unknown }): Promise<Lead> {
  const parsed = leadDetailsSchema.safeParse(update.details ?? {});
  if (!parsed.success) throw new ConversationError("validation", parsed.error.issues.map((i) => i.message));
  if (update.intent && !LEAD_INTENTS.includes(update.intent)) throw new ConversationError("validation", [`intent: unknown intent "${update.intent}"`]);

  const lead = await getLead(db, merchantId, conversationId);
  const details: LeadDetails = { ...lead.details, ...parsed.data };
  let stage = lead.stage;
  let qualifiedAt = lead.qualifiedAt;
  if (stage === "new" || stage === "qualifying") {
    stage = missingDetails(details).length === 0 ? "qualified" : "qualifying";
    if (stage === "qualified") qualifiedAt = new Date();
  }
  const [row] = await db
    .update(leads)
    .set({ details, intent: update.intent ?? lead.intent, stage, qualifiedAt, updatedAt: new Date() })
    .where(eq(leads.id, lead.id))
    .returning();
  return row;
}

/** Moves a lead forward (quoted, won) or closes it (lost). Never moves backwards except to lost. */
export async function setLeadStage(db: Executor, merchantId: string, conversationId: string, stage: LeadStage): Promise<Lead> {
  const lead = await getLead(db, merchantId, conversationId);
  if (stage !== "lost" && STAGE_ORDER.indexOf(stage) <= STAGE_ORDER.indexOf(lead.stage)) return lead;
  const [row] = await db.update(leads).set({ stage, updatedAt: new Date() }).where(eq(leads.id, lead.id)).returning();
  return row;
}

export interface LeadSummary {
  customer: { name: string; type: string; paidOrders: number } | null;
  intent: LeadIntent;
  stage: LeadStage;
  details: LeadDetails;
  missing: string[];
  /** Plain lines for the seller's inbox and handoff notes (AGT-09). */
  lines: string[];
}

/** A structured lead summary for the seller (AGT-09). */
export async function leadSummary(db: Executor, merchantId: string, conversationId: string): Promise<LeadSummary> {
  const conversation = await getConversation(db, merchantId, conversationId);
  const lead = await getLead(db, merchantId, conversationId);
  const [merchant] = await db.select({ currency: merchants.baseCurrency }).from(merchants).where(eq(merchants.id, merchantId));
  const ctx = conversation.customerId ? await getCustomerContext(db, merchantId, conversation.customerId) : null;
  const customer = ctx ? { name: ctx.customer.name || "Unnamed buyer", type: ctx.customer.type, paidOrders: ctx.paidOrderCount } : null;
  const d = lead.details;
  const missing = missingDetails(d);
  const money = (minor: number) => (isCurrency(merchant.currency) ? formatMoney(minor, merchant.currency) : `${minor / 100} ${merchant.currency}`);

  const lines = [
    customer ? `Customer: ${customer.name} (${customer.type}, ${customer.paidOrders} paid ${customer.paidOrders === 1 ? "order" : "orders"})` : "Customer: not identified",
    `Intent: ${lead.intent.replace(/_/g, " ")}`,
    d.occasion && `Occasion: ${d.occasion}`,
    d.style && `Style: ${d.style}`,
    d.colours?.length && `Colours: ${d.colours.join(", ")}`,
    d.sizes?.length && `Sizes: ${d.sizes.join(", ")}`,
    d.quantity !== undefined && `Quantity: ${d.quantity}`,
    d.budgetMinor !== undefined && `Budget: ${money(d.budgetMinor)}`,
    d.neededBy && `Needed by: ${d.neededBy}`,
    d.destinationCountry && `Ship to: ${d.destinationCountry}`,
    d.customisation && `Customisation: ${d.customisation}`,
    d.notes && `Notes: ${d.notes}`,
    missing.length > 0 && `Still to ask: ${missing.map((m) => REQUIRED.find((r) => r.name === m)!.label).join(", ")}`,
  ].filter((line): line is string => typeof line === "string");

  return { customer, intent: lead.intent, stage: lead.stage, details: d, missing, lines };
}
