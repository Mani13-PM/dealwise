"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice } from "@/components/ui/field";
import { saveRulesAction, type RulesFormState } from "./actions";

export interface RulesFormValues {
  maxAutoDiscount: string;
  maxApprovalDiscount: string;
  minBulkQty: string;
  customOrdersNeedApproval: boolean;
  specialPriceNeedsApproval: boolean;
  repeatBuyerDraftOnly: boolean;
  quoteValidityDays: string;
  transitDays: string;
  countriesServed: string;
}

function Toggle({ name, label, hint, defaultChecked }: { name: string; label: string; hint: string; defaultChecked: boolean }) {
  return (
    <label className="flex items-start gap-3 rounded-lg border p-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-1" />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

export function RulesForm({ values }: { values: RulesFormValues }) {
  const [state, action, pending] = useActionState<RulesFormState, FormData>(saveRulesAction, { errors: [] });
  return (
    <form action={action} className="flex flex-col gap-6">
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 font-medium">Discounts and bulk orders</legend>
        <Field label="Automatic discount limit (%)" hint="The assistant may offer up to this much on its own.">
          <Input name="maxAutoDiscount" inputMode="decimal" defaultValue={values.maxAutoDiscount} required />
        </Field>
        <Field label="Approval discount limit (%)" hint="Larger discounts go to you, up to this limit. Above it they are refused.">
          <Input name="maxApprovalDiscount" inputMode="decimal" defaultValue={values.maxApprovalDiscount} required />
        </Field>
        <Field label="Bulk quantity (pieces)" hint="Bulk pricing starts here and always needs your approval.">
          <Input name="minBulkQty" inputMode="numeric" defaultValue={values.minBulkQty} required />
        </Field>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">Send to me for approval</legend>
        <Toggle name="customOrdersNeedApproval" label="Custom orders" hint="Colour, fit or design changes." defaultChecked={values.customOrdersNeedApproval} />
        <Toggle name="specialPriceNeedsApproval" label="Special price requests" hint="A buyer asks for a better price." defaultChecked={values.specialPriceNeedsApproval} />
        <Toggle
          name="repeatBuyerDraftOnly"
          label="Offers for repeat and wholesale buyers"
          hint="The assistant prepares a draft; it never sends them a final discounted price."
          defaultChecked={values.repeatBuyerDraftOnly}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 font-medium">Delivery and quotes</legend>
        <Field label="Transit time (days)" hint="Added to each product's lead time for delivery estimates.">
          <Input name="transitDays" inputMode="numeric" defaultValue={values.transitDays} required />
        </Field>
        <Field label="Quote validity (days)">
          <Input name="quoteValidityDays" inputMode="numeric" defaultValue={values.quoteValidityDays} required />
        </Field>
        <Field label="Countries served" hint="Two-letter codes, comma separated. Other destinations are handed to you.">
          <Input name="countriesServed" defaultValue={values.countriesServed} required />
        </Field>
      </fieldset>

      <p className="text-sm text-muted-foreground">
        Always on: out-of-stock pieces are never offered, no price goes below a product&apos;s minimum price, and only your shop currency is accepted.
      </p>
      <ErrorList errors={state.errors} />
      {state.saved ? <Notice>Sales rules saved. They apply to the next message, cart and quote.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save rules"}
        </Button>
      </div>
    </form>
  );
}
