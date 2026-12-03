import { listFamilies } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { AttributeForm } from "./attribute-form";

export const metadata = { title: "Attributes · Dealwise AI Assistant" };

export default async function AttributesPage() {
  const merchant = await getDemoMerchant();
  const families = await listFamilies(getDb(), merchant.id);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Families and attributes</h1>
        <p className="text-sm text-muted-foreground">
          A family lists the attributes its products carry. Required attributes count toward completeness; translatable ones are entered per language.
        </p>
      </div>
      {families.map((family) => (
        <section key={family.id} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">
            {family.label} <span className="font-mono text-xs text-muted-foreground">({family.code})</span>
          </h2>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Label</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Group</th>
                  <th className="px-3 py-2">Required</th>
                  <th className="px-3 py-2">Translatable</th>
                  <th className="px-3 py-2">Options / rules</th>
                </tr>
              </thead>
              <tbody>
                {family.attributes.map((a) => (
                  <tr key={a.code} className="border-t">
                    <td className="px-3 py-2 font-mono">{a.code}</td>
                    <td className="px-3 py-2">{a.label}</td>
                    <td className="px-3 py-2">{a.type}</td>
                    <td className="px-3 py-2">{a.groupCode}</td>
                    <td className="px-3 py-2">{a.required ? "Yes" : "—"}</td>
                    <td className="px-3 py-2">{a.localizable ? "Yes" : "—"}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {a.options.length
                        ? a.options.map((o) => o.label).join(", ")
                        : [
                            a.validation.units?.length ? `units: ${a.validation.units.join(", ")}` : "",
                            a.validation.min !== undefined ? `min ${a.validation.min}` : "",
                            a.validation.max !== undefined ? `max ${a.validation.max}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <AttributeForm families={families.map((f) => ({ code: f.code, label: f.label }))} />
    </div>
  );
}
