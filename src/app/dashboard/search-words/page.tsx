import { listSynonyms } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { deleteSearchWordAction } from "./actions";
import { SearchWordForm } from "./search-word-form";

export const metadata = { title: "Search words · Dealwise AI Assistant" };

export default async function SearchWordsPage() {
  const merchant = await getDemoMerchant();
  const words = await listSynonyms(getDb(), merchant.id);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Search words</h1>
        <p className="text-sm text-muted-foreground">
          Buyers don&apos;t always use your words. When a buyer searches for a word on the left, products described with the words on the right are found too. Saving a word that
          is already listed replaces what it finds.
        </p>
      </div>
      <SearchWordForm />
      {words.length ? (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="py-2 font-medium">Buyer&apos;s word</th>
              <th className="py-2 font-medium">Also finds</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {words.map((w) => (
              <tr key={w.id} className="border-b" data-testid="search-word">
                <td className="py-2 font-medium">{w.term}</td>
                <td className="py-2">{w.expandsTo.join(", ")}</td>
                <td className="py-2 text-right">
                  <form action={deleteSearchWordAction}>
                    <input type="hidden" name="id" value={w.id} />
                    <button type="submit" className="text-sm text-muted-foreground hover:text-destructive" aria-label={`Remove ${w.term}`}>
                      Remove
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-muted-foreground">No search words yet.</p>
      )}
    </div>
  );
}
