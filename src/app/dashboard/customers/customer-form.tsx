"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice, Select, Textarea } from "@/components/ui/field";
import { saveCustomerAction, type CustomerFormState } from "./actions";

export interface CustomerFormValues {
  id: string;
  type: string;
  notes: string;
  sizes: string;
  colours: string;
  styles: string;
  occasions: string;
}

export function CustomerForm({ values }: { values: CustomerFormValues }) {
  const [state, action, pending] = useActionState<CustomerFormState, FormData>(saveCustomerAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={values.id} />
      <Field label="Customer type" hint="Repeat customers are recognised by the assistant; wholesale buyers are offered bulk pricing.">
        <Select name="type" defaultValue={values.type}>
          <option value="new">New</option>
          <option value="repeat">Repeat</option>
          <option value="wholesale">Wholesale</option>
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Sizes" hint="Comma separated">
          <Input name="sizes" defaultValue={values.sizes} />
        </Field>
        <Field label="Colours" hint="Comma separated">
          <Input name="colours" defaultValue={values.colours} />
        </Field>
        <Field label="Styles" hint="Comma separated">
          <Input name="styles" defaultValue={values.styles} />
        </Field>
        <Field label="Occasions" hint="Comma separated">
          <Input name="occasions" defaultValue={values.occasions} />
        </Field>
      </div>
      <Field label="Notes" hint="Visible to you and the assistant. Up to 2,000 characters.">
        <Textarea name="notes" rows={4} defaultValue={values.notes} maxLength={2000} />
      </Field>
      <ErrorList errors={state.errors} />
      {state.saved ? <Notice>Customer saved.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save customer"}
        </Button>
      </div>
    </form>
  );
}
