"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { advanceClockAction, startPlanAction, type BillingActionState } from "./actions";

function Messages({ state }: { state: BillingActionState }) {
  if (state.errors.length) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.errors.join(" ")}
      </p>
    );
  }
  return state.message ? (
    <p role="status" className="text-sm text-muted-foreground">
      {state.message}
    </p>
  ) : null;
}

/** Opens Stripe Checkout for the plan. Disabled in mock mode, where Stripe isn't called. */
export function StartPlanButton({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<BillingActionState>(startPlanAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-2">
      <Button type="submit" disabled={disabled || pending} className="w-full sm:w-auto">
        {pending ? "Opening Stripe…" : "Start plan"}
      </Button>
      <Messages state={state} />
    </form>
  );
}

/** Demo only: moves the Stripe test clock so the day's invoice is made. */
export function AdvanceClockButton() {
  const [state, action, pending] = useActionState<BillingActionState>(advanceClockAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-2">
      <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Advancing…" : "Advance demo clock"}
      </Button>
      <Messages state={state} />
    </form>
  );
}
