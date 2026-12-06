"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { approveQuoteAction, rejectQuoteAction, saveQuoteAction, sendLinkAction, type QuoteActionState } from "./actions";

const initial: QuoteActionState = { errors: [] };

function Result({ state }: { state: QuoteActionState }) {
  if (state.errors.length) {
    return (
      <p role="alert" className="text-sm text-destructive" data-testid="quote-errors">
        {state.errors.join(" ")}
      </p>
    );
  }
  return state.message ? (
    <p role="status" className="text-sm text-muted-foreground" data-testid="quote-message">
      {state.message}
    </p>
  ) : null;
}

export interface EditableLine {
  id: string;
  label: string;
  quantity: number;
}

/** Quantities, one discount for all lines and a private note. Saving re-runs the rules; nothing reaches the buyer. */
export function EditQuoteForm({ quoteId, lines, sellerNote }: { quoteId: string; lines: EditableLine[]; sellerNote: string }) {
  const [state, action, pending] = useActionState(saveQuoteAction, initial);
  return (
    <form action={action} className="flex flex-col gap-3 rounded-lg border p-3" aria-label="Change the quote">
      <input type="hidden" name="quoteId" value={quoteId} />
      <h2 className="text-sm font-semibold">Change the quote</h2>
      {lines.map((line) => (
        <label key={line.id} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 flex-1">{line.label}</span>
          <input name={`qty_${line.id}`} type="number" min={0} max={500} defaultValue={line.quantity} aria-label={`Quantity for ${line.label}`} className="h-11 w-20 rounded-md border px-2" />
        </label>
      ))}
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>Discount on every line (%)</span>
        <input name="discountPercent" type="number" min={0} max={90} step="0.5" placeholder="Keep" className="h-11 w-20 rounded-md border px-2" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Note for yourself (not sent)</span>
        <textarea name="sellerNote" maxLength={1000} defaultValue={sellerNote} rows={2} className="rounded-md border p-2" />
      </label>
      <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Checking…" : "Save changes"}
      </Button>
      <Result state={state} />
    </form>
  );
}

/** Approve, or reject with an optional message; each asks once more before it acts. */
export function DecideQuote({ quoteId, number, totalFormatted }: { quoteId: string; number: string; totalFormatted: string }) {
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [approveState, approve, approving] = useActionState(approveQuoteAction, initial);
  const [rejectState, reject, rejecting] = useActionState(rejectQuoteAction, initial);
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3">
      {mode === "idle" ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" onClick={() => setMode("approve")} className="w-full sm:w-auto">
            Approve and send link
          </Button>
          <Button type="button" variant="outline" onClick={() => setMode("reject")} className="w-full sm:w-auto">
            Reject
          </Button>
        </div>
      ) : null}
      {mode === "approve" ? (
        <form action={approve} className="flex flex-col gap-2">
          <input type="hidden" name="quoteId" value={quoteId} />
          <p className="text-sm">
            Send {number} for {totalFormatted} with free delivery? The rules and stock are checked again first.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={approving} className="w-full sm:w-auto">
              {approving ? "Approving…" : `Yes, approve ${number}`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setMode("idle")} className="w-full sm:w-auto">
              Back
            </Button>
          </div>
        </form>
      ) : null}
      {mode === "reject" ? (
        <form action={reject} className="flex flex-col gap-2">
          <input type="hidden" name="quoteId" value={quoteId} />
          <label className="flex flex-col gap-1 text-sm">
            <span>Message to the buyer (optional; the quote itself is never sent)</span>
            <textarea name="message" maxLength={1000} rows={2} className="rounded-md border p-2" />
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" variant="destructive" disabled={rejecting} className="w-full sm:w-auto">
              {rejecting ? "Rejecting…" : `Yes, reject ${number}`}
            </Button>
            <Button type="button" variant="outline" onClick={() => setMode("idle")} className="w-full sm:w-auto">
              Back
            </Button>
          </div>
        </form>
      ) : null}
      <Result state={approveState} />
      <Result state={rejectState} />
    </div>
  );
}

/** An approved quote whose Payment Link Stripe didn't create: try again. */
export function SendLinkForm({ quoteId }: { quoteId: string }) {
  const [state, action, pending] = useActionState(sendLinkAction, initial);
  return (
    <form action={action} className="flex flex-col gap-2 rounded-lg border p-3">
      <input type="hidden" name="quoteId" value={quoteId} />
      <p className="text-sm">The quote is approved, but the payment link wasn&apos;t created.</p>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Sending…" : "Send payment link"}
      </Button>
      <Result state={state} />
    </form>
  );
}
