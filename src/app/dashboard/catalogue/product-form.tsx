"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice, Select, Textarea } from "@/components/ui/field";
import { minorToDecimalString, isCurrency } from "@/lib/money";
import type { FamilyAttribute } from "@/lib/pim/attributes";
import { SEARCH_DESCRIPTION_MAX } from "@/lib/pim/product-input";
import { saveProductAction, type ProductFormState } from "./actions";

export interface ProductFormValues {
  sku: string;
  name: string;
  familyCode: string;
  category: string;
  description: string;
  searchDescription: string;
  fabric: string;
  style: string;
  occasions: string;
  colours: string;
  currency: string;
  price: string;
  minPrice: string;
  madeToOrder: boolean;
  leadTimeDays: string;
  active: boolean;
  variants: { size: string; colour: string; stock: string }[];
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

const GROUP_LABELS: Record<string, string> = { design: "Design", content: "Content", general: "General" };
const EMPTY_VARIANT = { size: "", colour: "", stock: "" };

export function ProductForm({ mode, values, families, locales, currencies }: Props) {
  const [state, action, pending] = useActionState<ProductFormState, FormData>(saveProductAction, { errors: [] });
  const [familyCode, setFamilyCode] = useState(values.familyCode);
  const [variants, setVariants] = useState(values.variants.length ? values.variants : [EMPTY_VARIANT]);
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
          {state.saved.status === "unchanged" ? (state.saved.stockChanged ? "Stock updated." : "No changes to save.") : `Saved as version ${state.saved.version}.`} Completeness {state.saved.completeness}%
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
        <Field label="Category" hint="e.g. Lehenga, Anarkali, Saree">
          <Input name="category" defaultValue={values.category} required maxLength={60} />
        </Field>
        <Field label="Fabric">
          <Input name="fabric" defaultValue={values.fabric} maxLength={100} />
        </Field>
        <Field label="Style">
          <Input name="style" defaultValue={values.style} maxLength={100} placeholder="Contemporary" />
        </Field>
        <Field label="Occasions" hint="Comma separated" className="sm:col-span-2">
          <Input name="occasions" defaultValue={values.occasions} placeholder="Wedding, Sangeet" />
        </Field>
        <Field label="Colours" hint="Comma separated; defaults to the variant colours">
          <Input name="colours" defaultValue={values.colours} />
        </Field>
        <Field label="Description" className="sm:col-span-3">
          <Textarea name="description" defaultValue={values.description} maxLength={5000} />
        </Field>
        <Field
          label="Search description"
          hint={`Words buyers type to find this, including other spellings and Hindi terms. Up to ${SEARCH_DESCRIPTION_MAX} characters.`}
          className="sm:col-span-3"
        >
          <Textarea name="searchDescription" defaultValue={values.searchDescription} maxLength={SEARCH_DESCRIPTION_MAX} />
        </Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-4">
        <Field label="Currency">
          <Select name="currency" defaultValue={values.currency}>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Retail price" hint="Per piece, e.g. 220.00">
          <Input name="price" inputMode="decimal" defaultValue={values.price} required />
        </Field>
        <Field label="Minimum price" hint="Lowest per-piece price any offer may reach">
          <Input name="minPrice" inputMode="decimal" defaultValue={values.minPrice} />
        </Field>
        <Field label="Lead time (days)" hint="Dispatch, or making time if made to order">
          <Input name="leadTimeDays" inputMode="numeric" defaultValue={values.leadTimeDays} required />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="madeToOrder" defaultChecked={values.madeToOrder} /> Made to order (can sell without stock)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={values.active} /> Active (shown and sold)
        </label>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Variants (size, colour, stock)</h2>
        <p className="text-xs text-muted-foreground">Each size and colour gets its own SKU. Stock changes do not create a new product version.</p>
        <div className="flex flex-col gap-2">
          {variants.map((variant, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <Input aria-label={`Variant ${index + 1} size`} name={`variants.${index}.size`} placeholder="M" defaultValue={variant.size} className="w-28" />
              <Input aria-label={`Variant ${index + 1} colour`} name={`variants.${index}.colour`} placeholder="Pink" defaultValue={variant.colour} className="w-40" />
              <Input aria-label={`Variant ${index + 1} stock`} name={`variants.${index}.stock`} inputMode="numeric" placeholder="0" defaultValue={variant.stock} className="w-24" />
              <span className="text-xs text-muted-foreground">in stock</span>
              {variants.length > 1 ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setVariants(variants.filter((_, i) => i !== index))}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        {variants.length < 100 ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setVariants([...variants, EMPTY_VARIANT])}>
            Add variant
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
