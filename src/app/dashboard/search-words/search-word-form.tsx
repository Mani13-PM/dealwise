"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice } from "@/components/ui/field";
import { saveSearchWordAction, type SearchWordFormState } from "./actions";

export function SearchWordForm() {
  const [state, action, pending] = useActionState<SearchWordFormState, FormData>(saveSearchWordAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
        <Field label="Buyer's word" hint="One word, such as saari or shaadi.">
          <Input name="term" required maxLength={30} autoComplete="off" />
        </Field>
        <Field label="Also finds" hint="Words or phrases from your catalogue, comma separated, such as saree or kurta set. Up to 8.">
          <Input name="expandsTo" required maxLength={400} autoComplete="off" />
        </Field>
      </div>
      <ErrorList errors={state.errors} />
      {state.saved ? <Notice>Saved “{state.saved}”. It applies to the next search.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save search word"}
        </Button>
      </div>
    </form>
  );
}
