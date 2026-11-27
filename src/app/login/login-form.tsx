"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input } from "@/components/ui/field";
import { login, type LoginState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Password">
        <Input name="password" type="password" autoComplete="current-password" required autoFocus />
      </Field>
      <ErrorList errors={state.error ? [state.error] : []} />
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
