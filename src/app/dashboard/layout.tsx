import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireSession } from "@/server/session";
import { logout } from "../login/actions";

const NAV = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/inbox", label: "Inbox" },
  { href: "/dashboard/quotes", label: "Quotes" },
  { href: "/dashboard/orders", label: "Orders" },
  { href: "/dashboard/catalogue", label: "Products" },
  { href: "/dashboard/catalogue/attributes", label: "Attributes" },
  { href: "/dashboard/catalogue/import", label: "Import" },
  { href: "/dashboard/customers", label: "Customers" },
  { href: "/dashboard/rules", label: "Sales rules" },
  { href: "/dashboard/assistant", label: "Assistant" },
  { href: "/dashboard/search-words", label: "Search words" },
  { href: "/dashboard/billing", label: "Billing" },
  { href: "/dashboard/settings", label: "Settings" },
] as const;

async function Guarded({ children }: { children: ReactNode }) {
  await requireSession();
  return <>{children}</>;
}

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/dashboard" className="font-semibold">
            Dealwise AI Assistant
          </Link>
          <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-foreground">
                {item.label}
              </Link>
            ))}
          </nav>
          <form action={logout} className="ml-auto">
            <button className="text-sm text-muted-foreground hover:text-foreground" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <Guarded>{children}</Guarded>
        </Suspense>
      </main>
    </div>
  );
}
