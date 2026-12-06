import { firstMessageFor, getAssistantSettings, listTestChat, SETTINGS_LIMITS } from "@/lib/agent";
import type { Message } from "@/lib/conversations";
import { getDb, getDemoMerchant } from "@/server/db";
import { SettingsForm } from "./settings-form";
import { TestChat, type TestChatMessage } from "./test-chat";

export const metadata = { title: "Assistant setup · Dealwise AI Assistant" };

/** System notes are for the inbox; the test chat shows what a buyer would see. */
const shown = (m: Message): m is Message & { role: TestChatMessage["role"] } => m.role !== "system";

export default async function AssistantPage() {
  const merchant = await getDemoMerchant();
  const db = getDb();
  const [settings, messages] = await Promise.all([getAssistantSettings(db, merchant.id), listTestChat(db, merchant.id)]);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Assistant setup</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Choose how the assistant sounds and what it should know about your shop. Your notes and instructions guide it, but they can&apos;t change prices, discounts or
          your sales rules: those are set on the Sales rules page and checked by code.
        </p>
      </div>
      <div className="grid gap-8 lg:grid-cols-2">
        <SettingsForm values={settings} limits={SETTINGS_LIMITS} />
        <TestChat
          greeting={firstMessageFor(settings, merchant.name)}
          mode={process.env.ANTHROPIC_API_KEY?.trim() ? "ai" : "scripted"}
          messages={messages.filter(shown).map((m) => ({ seq: m.seq, role: m.role, text: m.text, skus: m.cards.flatMap((c) => (c.type === "product" ? [c.sku] : [])) }))}
        />
      </div>
    </div>
  );
}
