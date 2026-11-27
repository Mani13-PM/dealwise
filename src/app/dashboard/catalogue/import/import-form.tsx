"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorList, Field, Notice, Textarea } from "@/components/ui/field";
import { importCsvAction, type ImportState } from "../actions";

const STATUS_STYLE: Record<string, string> = {
  created: "text-emerald-700 dark:text-emerald-400",
  updated: "text-blue-700 dark:text-blue-400",
  unchanged: "text-muted-foreground",
  error: "text-destructive",
};

export function ImportForm({ example }: { example: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importCsvAction, { errors: [] });
  const report = state.report;
  const canApply = report && !report.dryRun ? false : report && report.fileErrors.length === 0 && report.counts.created + report.counts.updated > 0;

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-3">
        <Field label="CSV file">
          <input name="file" type="file" accept=".csv,text/csv" className="text-sm" />
        </Field>
        <Field label="…or paste CSV" hint="Money is a plain decimal in the row currency. Tiers look like 200:2.20|500:1.95.">
          <Textarea name="csv" defaultValue={state.csv ?? ""} placeholder={example} className="min-h-40 font-mono text-xs" />
        </Field>
        <ErrorList errors={state.errors} />
        <div className="flex gap-2">
          <Button type="submit" name="intent" value="preview" variant="outline" disabled={pending}>
            Preview
          </Button>
          <Button type="submit" name="intent" value="apply" disabled={pending || !canApply}>
            Apply import
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Preview runs the whole import and rolls it back, so it shows exactly what Apply will do.</p>
      </form>

      {report ? (
        <section className="flex flex-col gap-2">
          {report.fileErrors.length ? <ErrorList errors={report.fileErrors} /> : null}
          {!report.dryRun && report.fileErrors.length === 0 ? (
            <Notice>
              Imported: {report.counts.created} created, {report.counts.updated} updated, {report.counts.unchanged} unchanged, {report.counts.error} rejected.
            </Notice>
          ) : null}
          {report.rows.length ? (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Line</th>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">{report.dryRun ? "Would be" : "Result"}</th>
                    <th className="px-3 py-2">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.line} className="border-t align-top">
                      <td className="px-3 py-2 tabular-nums">{row.line}</td>
                      <td className="px-3 py-2 font-mono">{row.sku || "—"}</td>
                      <td className={`px-3 py-2 ${STATUS_STYLE[row.status]}`}>{row.status}</td>
                      <td className="px-3 py-2 text-xs">
                        {row.errors.length ? row.errors.join("; ") : row.status === "created" ? "New product" : row.changedFields?.length ? `Changes: ${row.changedFields.join(", ")}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
