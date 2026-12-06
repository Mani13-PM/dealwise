"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Textarea } from "@/components/ui/field";
import { replyAction, type InboxActionState } from "../actions";

export function ReplyForm({ conversationId, maxLength }: { conversationId: string; maxLength: number }) {
  const [state, action, pending] = useActionState<InboxActionState, FormData>(replyAction, { errors: [] });
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.sent) form.current?.reset();
  }, [state.sent]);
  return (
    <form ref={form} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="conversationId" value={conversationId} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Your reply</span>
        <Textarea name="text" required maxLength={maxLength} rows={3} />
      </label>
      <ErrorList errors={state.errors} />
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Sending…" : "Send reply"}
        </Button>
      </div>
    </form>
  );
}
