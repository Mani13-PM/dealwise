import Link from "next/link";
import type { ReactNode } from "react";
import { overview } from "@/lib/inbox";
import { formatMoney, isCurrency } from "@/lib/money";
import { getDb, getDemoMerchant } from "@/server/db";
import { STAGE_LABELS } from "./labels";

export const metadata = { title: "Overview · Dealwise AI Assistant" };

function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: string; href?: string }) {
  const body = (
    <>
      <span className="text-xs uppercase text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold" data-testid={`stat-${label}`}>
        {value}
      </span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </>
  );
  const className = "flex flex-col gap-1 rounded-lg border p-4";
  return href ? (
    <Link href={href} className={`${className} hover:bg-muted/40`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export default async function OverviewPage() {
  const merchant = await getDemoMerchant();
  const o = await overview(getDb(), merchant.id);
  const currency = isCurrency(o.currency) ? o.currency : "USD";
  const totalLeads = Object.values(o.leadsByStage).reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Overview</h1>
        <p className="text-sm text-muted-foreground">The last 7 days, in UTC.</p>
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="needs-you">
        <h2 id="needs-you" className="font-medium">
          Needs you
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Chats you're handling" value={o.handedOff} href="/dashboard/inbox?filter=handed_off" />
          <Stat label="Flagged orders" value={o.flaggedOrders} hint="Oversold or paid twice" href="/dashboard/orders?filter=flagged" />
          <Stat label="Quotes to approve" value={o.pendingQuotes ?? "—"} hint={o.pendingQuotes === null ? "Arrives with quotes (DW-10)" : undefined} />
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="sales">
        <h2 id="sales" className="font-medium">
          Sales
        </h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Paid today" value={o.paidToday} href="/dashboard/orders?filter=paid" />
          <Stat label="Paid in 7 days" value={o.paid7Days} />
          <Stat label="Revenue in 7 days" value={formatMoney(o.revenue7Days, currency)} />
          <Stat
            label="Dealwise usage"
            value={o.usageThisPeriod ? formatMoney(o.usageThisPeriod.amountMinor, "USD") : "—"}
            hint={o.usageThisPeriod ? `${o.usageThisPeriod.paidOrders} paid orders this period` : "No Dealwise plan yet"}
            href="/dashboard/billing"
          />
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="leads">
        <h2 id="leads" className="font-medium">
          Leads started in 7 days: {totalLeads}
        </h2>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {Object.entries(o.leadsByStage).map(([stage, n]) => (
            <Stat key={stage} label={STAGE_LABELS[stage as keyof typeof STAGE_LABELS]} value={n} />
          ))}
        </div>
      </section>
    </div>
  );
}
