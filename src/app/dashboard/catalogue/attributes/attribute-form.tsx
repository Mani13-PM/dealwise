"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Input, Notice, Select, Textarea } from "@/components/ui/field";
import { ATTRIBUTE_TYPES } from "@/lib/pim/attributes";
import { createAttributeAction, type AttributeFormState } from "../actions";

export function AttributeForm({ families }: { families: { code: string; label: string }[] }) {
  const [state, action, pending] = useActionState<AttributeFormState, FormData>(createAttributeAction, { errors: [] });
  const [type, setType] = useState<string>("text");
  return (
    <form action={action} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="text-sm font-semibold">New attribute</h2>
      <ErrorList errors={state.errors} />
      {state.created ? <Notice>Created “{state.created}”.</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Code" hint="e.g. handle_colour">
          <Input name="code" required pattern="[a-z][a-z0-9_]*" maxLength={63} />
        </Field>
        <Field label="Label">
          <Input name="label" required maxLength={120} />
        </Field>
        <Field label="Type">
          <Select name="type" value={type} onChange={(e) => setType(e.target.value)}>
            {ATTRIBUTE_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        {type === "select" || type === "multiselect" ? (
          <Field label="Options" hint="One per line: code=Label" className="sm:col-span-3">
            <Textarea name="options" placeholder={"natural=Natural\nblack=Black"} />
          </Field>
        ) : null}
        {type === "measurement" ? (
          <Field label="Units" hint="Comma separated, e.g. cm,mm">
            <Input name="units" defaultValue="cm" />
          </Field>
        ) : null}
        {type === "integer" ? (
          <>
            <Field label="Minimum">
              <Input name="min" inputMode="numeric" />
            </Field>
            <Field label="Maximum">
              <Input name="max" inputMode="numeric" />
            </Field>
          </>
        ) : null}
        <Field label="Add to family">
          <Select name="familyCode" defaultValue={families[0]?.code ?? ""}>
            <option value="">Don’t add</option>
            {families.map((f) => (
              <option key={f.code} value={f.code}>
                {f.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Group">
          <Select name="groupCode" defaultValue="specs">
            <option value="content">Content</option>
            <option value="specs">Specifications</option>
            <option value="compliance">Compliance</option>
            <option value="general">General</option>
          </Select>
        </Field>
        <div className="flex flex-col justify-end gap-1 pb-1 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="required" /> Required for completeness
          </label>
          {type === "text" || type === "textarea" ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" name="localizable" /> Translatable
            </label>
          ) : null}
        </div>
      </div>
      <Button type="submit" className="self-start" disabled={pending}>
        {pending ? "Creating…" : "Create attribute"}
      </Button>
    </form>
  );
}
