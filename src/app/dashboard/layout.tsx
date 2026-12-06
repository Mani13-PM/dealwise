import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireSession } from "@/server/session";
import { logout } from "../login/actions";

const NAV = [
  { href: "/dashboard/catalogue", label: "Products" },
  { href: "/dashboard/catalogue/attributes", label: "Attributes" },
  { href: "/dashboard/catalogue/import", label: "Import" },
  { href: "/dashboard/customers", label: "Customers" },
  { href: "/dashboard/rules", label: "Sales rules" },
  { href: "/dashboard/search-words", label: "Search words" },
] as const;

async function Guarded({ children }: { children: ReactNode }) {
  await requireSession();
  return <>{children}</>;
}

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/dashboard/catalogue" className="font-semibold">
            Dealwise AI Assistant
          </Link>
          <nav className="flex gap-4 text-sm text-muted-foreground">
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
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <Guarded>{children}</Guarded>
        </Suspense>
      </main>
    </div>
  );
}
