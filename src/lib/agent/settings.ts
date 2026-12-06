import { eq } from "drizzle-orm";
import { z } from "zod";
import { assistantSettings } from "@/lib/db/schema";
import type { Executor } from "@/lib/pim/service";

/**
 * The seller's assistant settings (DW-17): tone, first message, shop notes and
 * instructions. They are data for the system prompt, placed after the locked
 * rules inside their own fences, so they can't change rules, prices or discounts.
 */

export const ASSISTANT_TONES = ["warm", "formal", "playful"] as const;
export type AssistantTone = (typeof ASSISTANT_TONES)[number];

export const SETTINGS_LIMITS = { firstMessage: 300, shopNotes: 2000, sellerInstructions: 1000 } as const;

export interface AssistantSettings {
  tone: AssistantTone;
  /** Empty means the default greeting. */
  firstMessage: string;
  shopNotes: string;
  sellerInstructions: string;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = { tone: "warm", firstMessage: "", shopNotes: "", sellerInstructions: "" };

export class AssistantSettingsError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join("; "));
    this.name = "AssistantSettingsError";
  }
}

// Control characters (keeping tab and newline), zero-width and bidi overrides.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
// The fences the prompt puts around seller text, in any case or spacing.
const FENCE = /<\s*\/?\s*seller_(?:notes|instructions)\s*>/gi;

/** Removes control characters and fence markers, so seller text can't close its own fence. */
export function cleanSellerText(value: string): string {
  let text = value.replace(/\r\n?/g, "\n").replace(CONTROL, "");
  // Repeat: removing one marker must not join the pieces of another.
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(FENCE, "");
  }
  return text.trim();
}

const field = (label: string, max: number) =>
  z
    .string({ error: `${label} must be text` })
    .transform(cleanSellerText)
    .pipe(z.string().max(max, `${label}: at most ${max} characters`));

export const assistantSettingsInput = z
  .object({
    tone: z.enum(ASSISTANT_TONES, { error: "Tone must be warm, formal or playful" }),
    firstMessage: field("First message", SETTINGS_LIMITS.firstMessage),
    shopNotes: field("Shop notes", SETTINGS_LIMITS.shopNotes),
    sellerInstructions: field("Your instructions", SETTINGS_LIMITS.sellerInstructions),
  })
  .strict();

export type AssistantSettingsInput = z.input<typeof assistantSettingsInput>;

/** The merchant's settings, or the defaults if none are saved. */
export async function getAssistantSettings(db: Executor, merchantId: string): Promise<AssistantSettings> {
  const [row] = await db.select().from(assistantSettings).where(eq(assistantSettings.merchantId, merchantId));
  if (!row) return { ...DEFAULT_ASSISTANT_SETTINGS };
  return { tone: row.tone, firstMessage: row.firstMessage, shopNotes: row.shopNotes, sellerInstructions: row.sellerInstructions };
}

export async function saveAssistantSettings(db: Executor, merchantId: string, input: AssistantSettingsInput): Promise<AssistantSettings> {
  const parsed = assistantSettingsInput.safeParse(input);
  if (!parsed.success) throw new AssistantSettingsError(parsed.error.issues.map((issue) => issue.message));
  await db
    .insert(assistantSettings)
    .values({ merchantId, ...parsed.data })
    .onConflictDoUpdate({ target: assistantSettings.merchantId, set: { ...parsed.data, updatedAt: new Date() } });
  return parsed.data;
}

/** The greeting shown before the buyer types: the seller's first message, or the default. */
export function firstMessageFor(settings: Pick<AssistantSettings, "firstMessage">, shopName: string): string {
  return settings.firstMessage || `Hi! I'm ${shopName}'s AI assistant. Tell me the occasion, your size and your budget, and I'll suggest a few outfits. The shop owner can join any time.`;
}

/** A buyer's opening hello, which gets the seller's first message on WhatsApp. */
export function isGreeting(text: string): boolean {
  return /^\s*(?:hi+|hello+|hey+|hiya|namaste|namaskar|good (?:morning|afternoon|evening))[\s!.,🙏👋]*$/iu.test(text);
}
