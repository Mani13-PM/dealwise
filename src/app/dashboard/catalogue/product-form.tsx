"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice, Select, Textarea } from "@/components/ui/field";
import { minorToDecimalString, isCurrency } from "@/lib/money";
import type { FamilyAttribute } from "@/lib/pim/attributes";
import { saveProductAction, type ProductFormState } from "./actions";

export interface ProductFormValues {
  sku: string;
  name: string;
  familyCode: string;
  description: string;
  material: string;
  dimensions: string;
  gsm: string;
  moq: string;
  leadTimeDays: string;
  currency: string;
  sampleUnitPrice: string;
  floorUnitPrice: string;
  active: boolean;
  tiers: { minQty: string; unitPrice: string }[];
  attributes: { common: Record<string, unknown>; locales: Record<string, Record<string, unknown>> };
  version: number;
}

interface Props {
  mode: "create" | "edit";
  values: ProductFormValues;
  families: { code: string; label: string; attributes: FamilyAttribute[] }[];
  locales: string[];
  currencies: readonly string[];
}

const GROUP_LABELS: Record<string, string> = { content: "Content", specs: "Specifications", compliance: "Compliance", general: "General" };

export function ProductForm({ mode, values, families, locales, currencies }: Props) {
  const [state, action, pending] = useActionState<ProductFormState, FormData>(saveProductAction, { errors: [] });
  const [familyCode, setFamilyCode] = useState(values.familyCode);
  const [tiers, setTiers] = useState(values.tiers.length ? values.tiers : [{ minQty: "", unitPrice: "" }]);
  const familyAttributes = families.find((f) => f.code === familyCode)?.attributes ?? [];
  const groups = [...new Set(familyAttributes.map((a) => a.groupCode))];
  const version = state.saved?.version ?? values.version;

  return (
    <form action={action} className="flex flex-col gap-6">
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="expectedVersion" value={version} />
      <input type="hidden" name="locales" value={locales.join(",")} />

      <ErrorList errors={state.errors} />
      {state.saved ? (
        <Notice>
          {state.saved.status === "unchanged" ? "No changes to save." : `Saved as version ${state.saved.version}.`} Completeness {state.saved.completeness}%
          {state.saved.missingRequired.length ? ` (missing: ${state.saved.missingRequired.join(", ")})` : ""}.
        </Notice>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <Field label="SKU" hint={mode === "edit" ? "SKUs cannot be renamed." : "Letters, digits, '.', '_' or '-'."}>
          <Input name="sku" defaultValue={values.sku} readOnly={mode === "edit"} required maxLength={64} />
        </Field>
        <Field label="Name" className="sm:col-span-2">
          <Input name="name" defaultValue={values.name} required maxLength={200} />
        </Field>
        <Field label="Family">
          <Select name="familyCode" value={familyCode} onChange={(e) => setFamilyCode(e.target.value)}>
            <option value="">No family</option>
            {families.map((f) => (
              <option key={f.code} value={f.code}>
                {f.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Material">
          <Input name="material" defaultValue={values.material} maxLength={200} />
        </Field>
        <Field label="Dimensions">
          <Input name="dimensions" defaultValue={values.dimensions} maxLength={100} placeholder="38 × 42 cm" />
        </Field>
        <Field label="Description" className="sm:col-span-3">
          <Textarea name="description" defaultValue={values.description} maxLength={5000} />
        </Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-4">
        <Field label="GSM">
          <Input name="gsm" inputMode="numeric" defaultValue={values.gsm} />
        </Field>
        <Field label="MOQ (pieces)">
          <Input name="moq" inputMode="numeric" defaultValue={values.moq} required />
        </Field>
        <Field label="Lead time (days)">
          <Input name="leadTimeDays" inputMode="numeric" defaultValue={values.leadTimeDays} required />
        </Field>
        <Field label="Currency">
          <Select name="currency" defaultValue={values.currency}>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Sample unit price" hint="Plain decimal, e.g. 3.00">
          <Input name="sampleUnitPrice" inputMode="decimal" defaultValue={values.sampleUnitPrice} required />
        </Field>
        <Field label="Floor unit price" hint="Lowest goods price a discount may reach">
          <Input name="floorUnitPrice" inputMode="decimal" defaultValue={values.floorUnitPrice} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={values.active} /> Active (can be quoted)
        </label>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Price tiers (ex-works, per piece)</h2>
        <div className="flex flex-col gap-2">
          {tiers.map((tier, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                aria-label={`Tier ${index + 1} minimum quantity`}
                name={`tiers.${index}.minQty`}
                inputMode="numeric"
                placeholder="From qty"
                defaultValue={tier.minQty}
                className="w-32"
              />
              <span className="text-sm text-muted-foreground">pieces and up at</span>
              <Input
                aria-label={`Tier ${index + 1} unit price`}
                name={`tiers.${index}.unitPrice`}
                inputMode="decimal"
                placeholder="1.95"
                defaultValue={tier.unitPrice}
                className="w-28"
              />
              {tiers.length > 1 ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setTiers(tiers.filter((_, i) => i !== index))}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        {tiers.length < 20 ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setTiers([...tiers, { minQty: "", unitPrice: "" }])}>
            Add tier
          </Button>
        ) : null}
      </section>

      {groups.map((group) => (
        <section key={group} className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">{GROUP_LABELS[group] ?? group}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {familyAttributes
              .filter((a) => a.groupCode === group)
              .map((attribute) => (
                <AttributeInput key={attribute.code} attribute={attribute} values={values.attributes} locales={locales} />
              ))}
          </div>
        </section>
      ))}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : mode === "create" ? "Create product" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

function AttributeInput({ attribute, values, locales }: { attribute: FamilyAttribute; values: ProductFormValues["attributes"]; locales: string[] }) {
  const name = `attr.${attribute.code}`;
  const label = `${attribute.label}${attribute.required ? " *" : ""}`;
  const current = values.common[attribute.code];

  if (attribute.localizable) {
    return (
      <fieldset className="flex flex-col gap-2 sm:col-span-2">
        <legend className="text-sm font-medium">{label}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {locales.map((locale) => {
            const value = values.locales[locale]?.[attribute.code];
            return (
              <Field key={locale} label={locale.toUpperCase()}>
                {attribute.type === "textarea" ? (
                  <Textarea name={`${name}@${locale}`} defaultValue={typeof value === "string" ? value : ""} />
                ) : (
                  <Input name={`${name}@${locale}`} defaultValue={typeof value === "string" ? value : ""} />
                )}
              </Field>
            );
          })}
        </div>
      </fieldset>
    );
  }

  switch (attribute.type) {
    case "textarea":
      return (
        <Field label={label} className="sm:col-span-2">
          <Textarea name={name} defaultValue={typeof current === "string" ? current : ""} />
        </Field>
      );
    case "boolean":
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="hidden" name={name} value="false" />
          <input type="checkbox" name={name} value="true" defaultChecked={current === true} /> {label}
        </label>
      );
    case "select":
      return (
        <Field label={label}>
          <Select name={name} defaultValue={typeof current === "string" ? current : ""}>
            <option value="">—</option>
            {attribute.options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
      );
    case "multiselect": {
      const selected = Array.isArray(current) ? (current as string[]) : [];
      return (
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="font-medium">{label}</legend>
          <div className="flex flex-wrap gap-3">
            {attribute.options.map((o) => (
              <label key={o.code} className="flex items-center gap-1.5">
                <input type="checkbox" name={name} value={o.code} defaultChecked={selected.includes(o.code)} /> {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case "measurement": {
      const m = (current ?? {}) as { amount?: string; unit?: string };
      const units = attribute.validation.units ?? [];
      return (
        <Field label={label}>
          <div className="flex gap-2">
            <Input name={`${name}.amount`} inputMode="decimal" defaultValue={m.amount ?? ""} />
            <Select name={`${name}.unit`} defaultValue={m.unit ?? units[0]} className="w-24">
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </Select>
          </div>
        </Field>
      );
    }
    case "price": {
      const p = (current ?? {}) as { amount?: number; currency?: string };
      return (
        <Field label={label} hint="In the product currency">
          <Input name={`${name}.amount`} inputMode="decimal" defaultValue={typeof p.amount === "number" && p.currency && isCurrency(p.currency) ? minorToDecimalString(p.amount, p.currency) : ""} />
        </Field>
      );
    }
    case "integer":
      return (
        <Field label={label}>
          <Input name={name} inputMode="numeric" defaultValue={typeof current === "number" ? String(current) : ""} />
        </Field>
      );
    default:
      return (
        <Field label={label}>
          <Input name={name} defaultValue={typeof current === "string" ? current : ""} />
        </Field>
      );
  }
}
