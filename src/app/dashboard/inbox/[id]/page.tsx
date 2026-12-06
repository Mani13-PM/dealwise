import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { InboxError, looksNonEnglish, openConversation, SELLER_REPLY_MAX } from "@/lib/inbox";
import { formatMoney, isCurrency } from "@/lib/money";
import { getDb, getDemoMerchant } from "@/server/db";
import { AutoRefresh } from "../../auto-refresh";
import { CHANNEL_LABELS, dateTime } from "../../labels";
import { handBackAction, takeOverAction, translateAction } from "../actions";
import { ReplyForm } from "./reply-form";

export const metadata = { title: "Chat · Dealwise AI Assistant" };

const ROLE_LABELS = { buyer: "Buyer", assistant: "Assistant", seller: "You", system: "" } as const;

export default async function ConversationPage({ params }: PageProps<"/dashboard/inbox/[id]">) {
  const { id } = await params;
  const merchant = await getDemoMerchant();
  let view;
  try {
    view = await openConversation(getDb(), merchant.id, id);
  } catch (error) {
    if (error instanceof InboxError) notFound();
    throw error;
  }
  const { conversation, messages, summary, customer, translations } = view;
  const taken = conversation.status === "seller";
  const currency = customer && isCurrency(customer.currency) ? customer.currency : "USD";

  return (
    <div className="flex flex-col gap-4">
      <AutoRefresh />
      <Link href="/dashboard/inbox" className="text-sm text-muted-foreground hover:text-foreground">
        ← Inbox
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{view.name}</h1>
          <p className="text-sm text-muted-foreground">
            {CHANNEL_LABELS[conversation.channel]}
            {view.phone ? ` · ${view.phone}` : ""} · {taken ? "You're replying; the assistant is paused" : conversation.status === "closed" ? "Closed" : "The assistant is replying"}
          </p>
        </div>
        {conversation.status !== "closed" ? (
          <form action={taken ? handBackAction : takeOverAction} className="w-full sm:w-auto">
            <input type="hidden" name="conversationId" value={conversation.id} />
            <Button type="submit" variant={taken ? "outline" : "default"} className="w-full sm:w-auto">
              {taken ? "Hand back to the assistant" : "Take over"}
            </Button>
          </form>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <section aria-label="Messages" className="flex flex-col gap-3">
          <ol className="flex flex-col gap-2 rounded-lg border p-3">
            {messages.map((m) => {
              if (m.role === "system") {
                return (
                  <li key={m.id} className="text-center text-xs text-muted-foreground">
                    {m.text}
                  </li>
                );
              }
              const translation = translations[m.id];
              return (
                <li key={m.id} data-testid="inbox-message" data-role={m.role} className={`flex max-w-[90%] flex-col gap-1 rounded-lg px-3 py-2 text-sm ${m.role === "buyer" ? "self-start bg-muted" : "self-end border"}`}>
                  <span className="text-xs text-muted-foreground">
                    {ROLE_LABELS[m.role]} · {dateTime.format(m.createdAt)}
                  </span>
                  <span className="whitespace-pre-wrap">{m.text}</span>
                  {m.role === "buyer" && translation ? (
                    <span className="border-t pt-1 text-xs">
                      <span className="font-medium">English: </span>
                      {translation}
                    </span>
                  ) : null}
                  {m.role === "buyer" && !translation && looksNonEnglish(m.text) ? (
                    <form action={translateAction}>
                      <input type="hidden" name="conversationId" value={conversation.id} />
                      <input type="hidden" name="messageId" value={m.id} />
                      <button type="submit" className="text-xs font-medium underline">
                        Translate to English
                      </button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {taken ? (
            <ReplyForm conversationId={conversation.id} maxLength={SELLER_REPLY_MAX} />
          ) : conversation.status !== "closed" ? (
            <p className="text-sm text-muted-foreground">Take over to reply yourself. The assistant stops on every open chat with this customer until you hand back.</p>
          ) : null}
        </section>

        <aside className="flex flex-col gap-3 text-sm">
          <section className="rounded-lg border p-3">
            <h2 className="mb-1 font-medium">Lead</h2>
            <ul className="flex flex-col gap-0.5">
              {summary.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          {customer ? (
            <section className="rounded-lg border p-3">
              <h2 className="mb-1 font-medium">Customer</h2>
              <p>
                {customer.paidOrderCount} paid orders · {formatMoney(customer.lifetimeValue, currency)} lifetime
              </p>
              <Link href={`/dashboard/customers/${customer.customer.id}`} className="text-xs underline">
                Customer record
              </Link>
            </section>
          ) : (
            <p className="text-xs text-muted-foreground">Guest: not linked to a verified customer.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
