"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Input } from "@/components/ui/field";
import { resetTestChatAction, sendTestMessageAction, type TestChatState } from "./actions";

export interface TestChatMessage {
  seq: number;
  role: "buyer" | "assistant" | "seller";
  text: string;
  skus: string[];
}

const WHO: Record<TestChatMessage["role"], string> = { buyer: "You, as a buyer", assistant: "Assistant", seller: "Shop owner" };

/** The setup page's test chat: the real assistant, with tools that check the rules and save nothing. */
export function TestChat({ greeting, mode, messages }: { greeting: string; mode: "ai" | "scripted"; messages: TestChatMessage[] }) {
  const [state, action, pending] = useActionState<TestChatState, FormData>(sendTestMessageAction, { errors: [] });
  const form = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const count = messages.length;

  useEffect(() => {
    if (!pending && state.errors.length === 0) form.current?.reset();
  }, [pending, state]);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [count]);

  return (
    <section aria-labelledby="test-chat-title" className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="test-chat-title" className="font-medium">
            Test chat
          </h2>
          <p className="text-xs text-muted-foreground">
            {mode === "ai" ? "Claude, with your saved settings." : "Scripted demo mode (no Claude key)."} Bags, discounts and quotes are checked against your rules, but nothing is
            saved, no payment link is made, and this chat stays out of your inbox.
          </p>
        </div>
        <form action={resetTestChatAction}>
          <Button type="submit" variant="outline" size="sm" disabled={count === 0}>
            Reset test chat
          </Button>
        </form>
      </div>
      <ol ref={list} className="flex max-h-[420px] min-h-40 flex-col gap-2 overflow-y-auto rounded-md bg-muted/40 p-3 text-sm" data-testid="test-chat">
        <li className="max-w-[85%] self-start rounded-lg border bg-background px-3 py-2">
          <span className="block text-xs text-muted-foreground">First message</span>
          {greeting}
        </li>
        {messages.map((m) => (
          <li key={m.seq} className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 ${m.role === "buyer" ? "self-end bg-foreground text-background" : "self-start border bg-background"}`} data-role={m.role}>
            <span className={`block text-xs ${m.role === "buyer" ? "opacity-70" : "text-muted-foreground"}`}>{WHO[m.role]}</span>
            {m.text}
            {m.skus.length ? <span className="mt-1 block text-xs text-muted-foreground">Products shown: {m.skus.join(", ")}</span> : null}
          </li>
        ))}
        {pending ? <li className="self-start text-xs text-muted-foreground">The assistant is replying…</li> : null}
      </ol>
      <ErrorList errors={state.errors} />
      <form ref={form} action={action} className="flex gap-2">
        <Input name="text" aria-label="Message to the test chat" placeholder="Write as a buyer would…" maxLength={4000} required className="h-9" />
        <Button type="submit" disabled={pending}>
          Send
        </Button>
      </form>
    </section>
  );
}
