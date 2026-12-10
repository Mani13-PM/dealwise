"use client";

/* eslint-disable @next/next/no-img-element -- product images come from our own /api/images route. */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatCard, ChatEvent, ChatMessage, ChatMode } from "@/lib/storefront";
import { startNewChatAction } from "./chat-actions";
import { OPEN_CHAT_EVENT } from "./chat-events";

const POLL_VISIBLE_MS = 4_000;
const POLL_HIDDEN_MS = 15_000;
const MAX_LENGTH = 2000;

type Shown = ChatMessage & { pending?: boolean };

function merge(current: Shown[], incoming: ChatMessage[]): Shown[] {
  const bySeq = new Map(current.filter((m) => !m.pending).map((m) => [m.seq, m as Shown]));
  for (const m of incoming) bySeq.set(m.seq, m);
  const pending = current.filter((m) => m.pending);
  return [...[...bySeq.values()].sort((a, b) => a.seq - b.seq), ...pending];
}

function Card({ card }: { card: ChatCard }) {
  if (card.type === "payment") {
    return (
      <a href={card.href} className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#7A1F2B] px-4 text-sm font-semibold text-white no-underline">
        Pay securely with Stripe
      </a>
    );
  }
  if (card.type === "quote") {
    return (
      <div data-testid="chat-quote-card" className="flex flex-col gap-0.5 rounded-xl border border-[#EDE6DC] bg-white p-3 text-[#1E1A17]">
        <span className="text-sm font-semibold">Quote {card.number}</span>
        <span className="text-xs text-[#4A433D]">
          {card.itemCount} {card.itemCount === 1 ? "piece" : "pieces"}
          {card.totalFormatted ? ` · ${card.totalFormatted}` : ""}
        </span>
        <span className="text-xs text-[#4A433D]" data-testid="chat-quote-status">{card.statusLabel}</span>
      </div>
    );
  }
  if (card.type === "cart") {
    return (
      <Link href={card.href} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#7A1F2B] bg-white px-4 text-sm font-semibold text-[#7A1F2B] no-underline">
        View bag ({card.itemCount} {card.itemCount === 1 ? "item" : "items"}) · {card.totalFormatted}
      </Link>
    );
  }
  return (
    <Link href={card.href} data-testid="chat-product-card" className="flex items-center gap-3 rounded-xl border border-[#EDE6DC] bg-white p-2 text-[#1E1A17] no-underline">
      {card.imageUrl ? <img src={card.imageUrl} alt="" className="h-16 w-13 shrink-0 rounded object-cover" /> : <span className="h-16 w-13 shrink-0 rounded bg-[#F6F1EA]" />}
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{card.name}</span>
        <span className="text-sm font-semibold">{card.priceFormatted}</span>
        {card.reason ? <span className="text-xs text-[#4A433D]" data-testid="chat-product-reason">Why: {card.reason}</span> : null}
        <span className="text-xs font-semibold text-[#7A1F2B]">View</span>
      </span>
    </Link>
  );
}

function Bubble({ message }: { message: Shown }) {
  if (message.role === "system") {
    return <p className="m-0 self-center text-center text-xs text-[#6B635B]">{message.text}</p>;
  }
  const mine = message.role === "buyer";
  return (
    <div className={`flex max-w-[85%] flex-col gap-1.5 ${mine ? "self-end items-end" : "self-start items-start"}`}>
      {message.role === "seller" ? <span className="text-xs font-semibold text-[#7A1F2B]">Shop owner</span> : null}
      <div
        data-role={message.role}
        className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-snug ${mine ? "bg-[#7A1F2B] text-white" : "border border-[#EDE6DC] bg-white text-[#1E1A17]"} ${message.pending ? "opacity-80" : ""}`}
      >
        {message.text || "…"}
      </div>
      {message.cards.length ? (
        <div className="flex w-full flex-col gap-1.5">
          {message.cards.map((c, i) => (
            <Card key={i} card={c} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** `greeting` is the seller's first message (DW-17), shown before the buyer types. */
export function ChatWidget({ greeting }: { greeting: string }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [mode, setMode] = useState<ChatMode | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cookiesBlocked, setCookiesBlocked] = useState(false);
  const [confirmingNew, setConfirmingNew] = useState(false);
  const [startingNew, setStartingNew] = useState(false);
  const loaded = useRef(false);
  /** Raised when a new chat starts, so a request made for the old chat is ignored. */
  const generation = useRef(0);
  const sendingRef = useRef(false);
  const lastSeq = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const apply = useCallback((incoming: ChatMessage[]) => {
    if (!incoming.length) return;
    lastSeq.current = Math.max(lastSeq.current, ...incoming.map((m) => m.seq));
    setMessages((current) => merge(current, incoming));
  }, []);

  const fetchMessages = useCallback(
    async (after?: number) => {
      const asked = generation.current;
      const res = await fetch(after ? `/api/chat/messages?after=${after}` : "/api/chat/messages", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { mode: ChatMode; messages: ChatMessage[] };
      if (asked !== generation.current) return;
      setMode(body.mode);
      apply(body.messages);
    },
    [apply],
  );

  /** Opens the panel. The first time, checks cookies and loads the last 30 messages. */
  const openWidget = useCallback(
    (text?: string) => {
      setOpen(true);
      if (text) setDraft(text);
      setTimeout(() => inputRef.current?.focus(), 0);
      if (loaded.current) return;
      loaded.current = true;
      if (!navigator.cookieEnabled) {
        setCookiesBlocked(true);
        return;
      }
      fetchMessages().catch(() => setNotice("Couldn't load the chat. Check your connection."));
    },
    [fetchMessages],
  );

  // Open from anywhere on the page, with an optional draft.
  useEffect(() => {
    const onOpen = (e: Event) => openWidget((e as CustomEvent<{ draft?: string }>).detail?.draft);
    window.addEventListener(OPEN_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpen);
  }, [openWidget]);

  // While open, poll for seller replies and payment confirmations (G7).
  useEffect(() => {
    if (!open || cookiesBlocked) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (!sendingRef.current && lastSeq.current > 0) await fetchMessages(lastSeq.current).catch(() => undefined);
      if (!stopped) timer = setTimeout(tick, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
    };
    timer = setTimeout(tick, document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, cookiesBlocked, fetchMessages]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    sendingRef.current = true;
    setNotice(null);
    setDraft("");
    const placeholder: Shown = { seq: Number.MAX_SAFE_INTEGER, role: "assistant", text: "", cards: [], createdAt: new Date().toISOString(), pending: true };
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setNotice(body?.error ?? "Your message wasn't sent. Please try again.");
        setDraft(text);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamed = "";
      const handle = (event: ChatEvent) => {
        if (event.type === "buyer") {
          apply([event.message]);
          setMessages((m) => [...m, placeholder]);
        } else if (event.type === "text") {
          streamed += event.delta;
          setMessages((m) => m.map((x) => (x.pending ? { ...x, text: streamed } : x)));
        } else if (event.type === "reply") {
          setMode(event.mode === "ai" ? "ai" : "scripted");
          // The stored reply is the guarded one: it replaces whatever was streamed.
          setMessages((m) => m.filter((x) => !x.pending));
          if (event.message) apply([event.message]);
        } else if (event.type === "handed_off") {
          setMessages((m) => m.filter((x) => !x.pending));
          setNotice("The shop owner is handling this chat and will reply here.");
        } else if (event.type === "error") {
          setMessages((m) => m.filter((x) => !x.pending));
          setNotice("Sorry, something went wrong. Please try again.");
        }
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) handle(JSON.parse(line) as ChatEvent);
        }
      }
    } catch {
      setNotice("Your message may not have been sent. Check your connection.");
    } finally {
      setMessages((m) => m.filter((x) => !x.pending));
      setSending(false);
      sendingRef.current = false;
      inputRef.current?.focus();
    }
  }

  /** Gives this browser a new visitor id; the next message opens a new conversation and bag. */
  async function startNewChat() {
    setStartingNew(true);
    try {
      await startNewChatAction();
      generation.current += 1;
      lastSeq.current = 0;
      setMessages([]);
      setNotice(null);
      setDraft("");
      setConfirmingNew(false);
    } catch {
      setNotice("Couldn't start a new chat. Please try again.");
    } finally {
      setStartingNew(false);
      inputRef.current?.focus();
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        aria-label="Open shopping assistant chat"
        onClick={() => openWidget()}
        className="fixed bottom-6 right-6 z-10 flex h-15 w-15 cursor-pointer items-center justify-center rounded-full border-0 bg-[#7A1F2B] text-white shadow-[0_8px_24px_rgba(122,31,43,.35)]"
      >
        <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </button>
    );
  }

  return (
    <aside
      aria-label="Shopping assistant chat"
      className="fixed bottom-6 right-6 z-10 flex max-h-[min(620px,calc(100vh-48px))] w-[380px] max-w-[calc(100%-48px)] flex-col overflow-hidden rounded-[18px] border border-[#E4DCD0] bg-white shadow-[0_12px_40px_rgba(30,26,23,.18)]"
    >
      <div className="flex items-center gap-2.5 bg-[#7A1F2B] px-4 py-3 text-white">
        <div aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F3EDE4] font-[family-name:var(--font-display)] text-[#7A1F2B]">
          ST
        </div>
        <div className="flex flex-1 flex-col">
          <strong className="text-[15px]">Saffron assistant</strong>
          <span className="text-xs text-[#F3D9DC]">{mode === "scripted" ? "Demo mode: scripted replies" : "AI assistant · the shop can join any time"}</span>
        </div>
        {cookiesBlocked ? null : (
          <button
            type="button"
            aria-label="Start a new chat"
            aria-expanded={confirmingNew}
            onClick={() => setConfirmingNew((v) => !v)}
            disabled={sending || startingNew}
            className="h-11 cursor-pointer rounded-full border border-[#F3D9DC]/60 bg-transparent px-3 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            New chat
          </button>
        )}
        <button type="button" aria-label="Minimise chat" onClick={() => setOpen(false)} className="h-11 w-11 cursor-pointer border-0 bg-transparent text-xl text-white">
          –
        </button>
      </div>

      {confirmingNew ? (
        <div role="group" aria-label="Start a new chat" className="flex flex-col gap-2 border-b border-[#EDE6DC] bg-[#F6F1EA] px-4 py-3 text-sm text-[#1E1A17]">
          <p className="m-0">Start a new chat? You&apos;ll begin with an empty chat and an empty bag. The shop keeps a copy of this conversation.</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={startNewChat}
              disabled={startingNew || sending}
              className="min-h-11 cursor-pointer rounded-full border-0 bg-[#7A1F2B] px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {startingNew ? "Starting…" : "Start new chat"}
            </button>
            <button type="button" onClick={() => setConfirmingNew(false)} className="min-h-11 cursor-pointer rounded-full border border-[#E4DCD0] bg-white px-4 text-sm text-[#1E1A17]">
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <div ref={listRef} aria-live="polite" className="flex min-h-[280px] flex-1 flex-col gap-2 overflow-y-auto bg-[#FBF8F3] p-3.5">
        <div className="max-w-[85%] self-start rounded-2xl border border-[#EDE6DC] bg-white px-3 py-2 text-sm leading-snug" data-testid="chat-greeting">
          {greeting}
        </div>
        {messages.map((m) => (
          <Bubble key={m.pending ? "pending" : m.seq} message={m} />
        ))}
        {cookiesBlocked ? (
          <p role="alert" className="m-0 text-sm text-[#7A1F2B]">
            Chat needs cookies to keep your conversation. Please allow cookies for this site and reload the page.
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="m-0 text-center text-xs text-[#6B635B]">
            {notice}
          </p>
        ) : null}
      </div>

      <form onSubmit={send} className="flex gap-2 border-t border-[#EDE6DC] px-3 py-2.5">
        <label htmlFor="chat-input" className="sr-only">
          Message the assistant
        </label>
        <input
          id="chat-input"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_LENGTH}
          disabled={sending || cookiesBlocked}
          placeholder="Ask about sizes, delivery, occasions…"
          autoComplete="off"
          className="min-h-11 flex-1 rounded-full border border-[#E4DCD0] px-3.5 text-sm"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={sending || cookiesBlocked || !draft.trim()}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border-0 bg-[#7A1F2B] text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 2 11 13" />
            <path d="M22 2 15 22l-4-9-9-4 20-7z" />
          </svg>
        </button>
      </form>
    </aside>
  );
}
