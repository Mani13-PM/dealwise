"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Notice, Select, Textarea } from "@/components/ui/field";
import type { AssistantSettings, SETTINGS_LIMITS } from "@/lib/agent/settings";
import { saveAssistantAction, type SettingsFormState } from "./actions";

type Limits = typeof SETTINGS_LIMITS;

/** A textarea with a live character count against its limit. */
function Counted({ name, label, hint, limit, initial, rows }: { name: keyof Limits; label: string; hint: string; limit: number; initial: string; rows: number }) {
  const [value, setValue] = useState(initial);
  return (
    <Field label={label} hint={<>{hint} <span aria-live="polite">{value.length}/{limit}</span></>}>
      <Textarea name={name} rows={rows} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={value.length > limit || undefined} />
    </Field>
  );
}

/** `limits` comes from the server, so this client file imports no database code. */
export function SettingsForm({ values, limits }: { values: AssistantSettings; limits: Limits }) {
  const [state, action, pending] = useActionState<SettingsFormState, FormData>(saveAssistantAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Assistant settings">
      <Field label="Tone">
        <Select name="tone" defaultValue={values.tone}>
          <option value="warm">Warm</option>
          <option value="formal">Formal</option>
          <option value="playful">Playful</option>
        </Select>
      </Field>
      <Counted name="firstMessage" label="First message" hint="Shown in the website chat before the buyer types, and sent once in reply to a first WhatsApp hello. Leave empty for the default greeting." limit={limits.firstMessage} initial={values.firstMessage} rows={3} />
      <Counted name="shopNotes" label="Shop notes" hint={`Facts the assistant may mention, e.g. "Alterations take 3 days". Stock and prices always come from your catalogue.`} limit={limits.shopNotes} initial={values.shopNotes} rows={6} />
      <Counted
        name="sellerInstructions"
        label="Your instructions"
        hint={`How you'd like it to help, e.g. "Suggest a dupatta with every suit". They can't change prices, discounts or your sales rules.`}
        limit={limits.sellerInstructions}
        initial={values.sellerInstructions}
        rows={4}
      />
      <ErrorList errors={state.errors} />
      {state.saved ? <Notice>Assistant settings saved. They apply to the next reply.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </form>
  );
}
