"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice } from "@/components/ui/field";
import { savePricingAction, type PricingFormState } from "./actions";

export interface PricingFormValues {
  currency: string;
  printSetupPerColour: string;
  printPerUnitPerColour: string;
  samplePrintSetup: string;
  fobChargePerUnit: string;
  fobMinCharge: string;
  courier: Record<string, string>;
  quoteValidityDays: string;
  samplePackPrice: string;
  discountAutoMax: string;
  discountApprovalMax: string;
  discountAllowSamples: boolean;
  autoSendInBand: boolean;
}

const REGION_LABELS: Record<string, string> = { EU: "EU", UK: "UK", US: "US", MIDDLE_EAST: "Middle East", REST_OF_WORLD: "Rest of world" };

export function PricingForm({ values, portOfLoading }: { values: PricingFormValues; portOfLoading: string }) {
  const [state, action, pending] = useActionState<PricingFormState, FormData>(savePricingAction, { errors: [] });
  const c = values.currency;
  return (
    <form action={action} className="flex max-w-3xl flex-col gap-6">
      <input type="hidden" name="currency" value={c} />
      <ErrorList errors={state.errors} />
      {state.saved ? <Notice>Pricing rules saved. New quotes use them; approved quotes keep their snapshot.</Notice> : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <h2 className="text-sm font-semibold sm:col-span-3">Printing and port charges ({c})</h2>
        <Field label="Print setup per colour">
          <Input name="printSetupPerColour" defaultValue={values.printSetupPerColour} inputMode="decimal" />
        </Field>
        <Field label="Print per bag per colour">
          <Input name="printPerUnitPerColour" defaultValue={values.printPerUnitPerColour} inputMode="decimal" />
        </Field>
        <Field label="Sample print setup">
          <Input name="samplePrintSetup" defaultValue={values.samplePrintSetup} inputMode="decimal" />
        </Field>
        <Field label={`FOB ${portOfLoading} per bag`}>
          <Input name="fobChargePerUnit" defaultValue={values.fobChargePerUnit} inputMode="decimal" />
        </Field>
        <Field label="FOB minimum charge">
          <Input name="fobMinCharge" defaultValue={values.fobMinCharge} inputMode="decimal" />
        </Field>
        <Field label="Quote validity (days)">
          <Input name="quoteValidityDays" defaultValue={values.quoteValidityDays} inputMode="numeric" />
        </Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-5">
        <h2 className="text-sm font-semibold sm:col-span-5">Sample courier by region ({c})</h2>
        {Object.entries(values.courier).map(([region, amount]) => (
          <Field key={region} label={REGION_LABELS[region] ?? region}>
            <Input name={`courier.${region}`} defaultValue={amount} inputMode="decimal" />
          </Field>
        ))}
        <Field label="Standard sample pack">
          <Input name="samplePackPrice" defaultValue={values.samplePackPrice} inputMode="decimal" />
        </Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <h2 className="text-sm font-semibold sm:col-span-2">Discounts the assistant may offer</h2>
        <Field label="Automatic up to (%)" hint="Applied without asking you">
          <Input name="discountAutoMax" defaultValue={values.discountAutoMax} inputMode="decimal" />
        </Field>
        <Field label="With your approval up to (%)" hint="Anything higher is refused">
          <Input name="discountApprovalMax" defaultValue={values.discountApprovalMax} inputMode="decimal" />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="discountAllowSamples" defaultChecked={values.discountAllowSamples} /> Allow discounts on samples
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="autoSendInBand" defaultChecked={values.autoSendInBand} /> Auto-send quotes whose discount is within the automatic limit
        </label>
      </section>

      <Button type="submit" className="self-start" disabled={pending}>
        {pending ? "Saving…" : "Save pricing rules"}
      </Button>
    </form>
  );
}
