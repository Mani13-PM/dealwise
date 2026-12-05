"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelOrderAction, type CancelState } from "./actions";

/** Cancel with a confirm step; full width on a phone. */
export function CancelButton({ orderId, label }: { orderId: string; label: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState<CancelState, FormData>(cancelOrderAction, { errors: [] });
  if (state.cancelled) return <span className="text-xs text-muted-foreground">Cancelled</span>;
  return (
    <div className="flex flex-col gap-1">
      {confirming ? (
        <form action={action} className="flex flex-col gap-2 sm:flex-row">
          <input type="hidden" name="orderId" value={orderId} />
          <Button type="submit" variant="destructive" disabled={pending} className="w-full sm:w-auto">
            {pending ? "Cancelling…" : `Yes, cancel ${label}`}
          </Button>
          <Button type="button" variant="outline" onClick={() => setConfirming(false)} className="w-full sm:w-auto">
            Keep it
          </Button>
        </form>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirming(true)} className="w-full sm:w-auto">
          Cancel order
        </Button>
      )}
      {state.errors.length ? (
        <p role="alert" className="text-xs text-destructive">
          {state.errors.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
