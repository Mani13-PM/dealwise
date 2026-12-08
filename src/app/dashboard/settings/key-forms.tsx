"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice } from "@/components/ui/field";
import type { SecretStatus } from "@/lib/settings/secrets";
import { removeKeyAction, saveKeyAction, testConnectionAction, type KeyFormState, type TestState } from "./actions";

const SOURCE_LABELS: Record<SecretStatus["source"], string> = {
  saved: "Saved here",
  environment: "From the server's settings",
  missing: "Not set",
};

/** One key: where the one in use comes from (masked), a box to paste a new one, and Remove for a saved one. */
export function KeyRow({ status, hint }: { status: SecretStatus; hint: string }) {
  const [state, action, pending] = useActionState<KeyFormState, FormData>(saveKeyAction, { errors: [] });
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3" data-testid={`secret-${status.kind}`}>
      <p className="text-sm">
        <span className="font-medium">{status.label}</span>
        <span className="text-muted-foreground"> · </span>
        <span data-testid="secret-status">
          {SOURCE_LABELS[status.source]}
          {status.masked ? <span className="font-mono"> {status.masked}</span> : null}
        </span>
      </p>
      {status.unreadable ? (
        <p className="text-sm text-destructive" role="status">
          The saved key can&apos;t be read any more (the server&apos;s encryption key changed). Paste it again.
        </p>
      ) : null}
      <form action={action} className="flex flex-col gap-2" aria-label={`Save ${status.label}`}>
        <input type="hidden" name="kind" value={status.kind} />
        <Field label={`New ${status.label}`} hint={hint}>
          <Input name="value" type="password" autoComplete="off" spellCheck={false} />
        </Field>
        <ErrorList errors={state.errors} />
        {state.saved && !pending ? <Notice>Saved and encrypted. Only the last four characters are shown.</Notice> : null}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
          {status.source === "saved" ? (
            <Button type="submit" size="sm" variant="outline" formAction={removeKeyAction}>
              Remove saved key
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

export function TestButton({ target, label }: { target: "stripe" | "whatsapp"; label: string }) {
  const [state, action, pending] = useActionState<TestState, FormData>(testConnectionAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3" aria-label={label}>
      <input type="hidden" name="target" value={target} />
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {pending ? "Testing…" : label}
      </Button>
      {state.result ? (
        <span role="status" className={state.result.ok ? "text-sm text-green-700" : "text-sm text-destructive"}>
          {state.result.message}
        </span>
      ) : null}
    </form>
  );
}
