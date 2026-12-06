import type { ReactNode } from "react";
import { formatMoney, isCurrency } from "@/lib/money";
import { billingGateway, type BillingGateway } from "@/lib/stripe";
import { billingView, flushUsage, USAGE_PRICE_MINOR } from "@/lib/stripe/billing";
import { getDb, getDemoMerchant } from "@/server/db";
import { dateTime } from "../labels";
import { AdvanceClockButton, StartPlanButton } from "./plan-buttons";

export const metadata = { title: "Billing · Dealwise AI Assistant" };

const PLAN_LABELS: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment overdue",
  canceled: "Cancelled",
  incomplete: "Not finished",
  incomplete_expired: "Not finished",
  unpaid: "Unpaid",
  paused: "Paused",
};

function money(amount: number, currency: string | null) {
  const code = currency?.toUpperCase() ?? "USD";
  return formatMoney(amount, isCurrency(code) ? code : "USD");
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border p-4" aria-label={title}>
      <h2 className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

export default async function BillingPage({ searchParams }: PageProps<"/dashboard/billing">) {
  const { started } = await searchParams;
  const merchant = await getDemoMerchant();
  const db = getDb();

  let gateway: BillingGateway | null = null;
  let configError: string | null = null;
  try {
    gateway = billingGateway();
  } catch (error) {
    configError = error instanceof Error ? error.message : "The Stripe billing key isn't set up.";
  }
  if (!configError) {
    try {
      await flushUsage(db, merchant.id, gateway);
    } catch {
      // Rows stay pending; they are listed as waiting and retried on the next load.
    }
  }
  const view = await billingView(db, merchant.id, gateway);
  const mock = view.mode === "mock" && !configError;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Billing</h1>
        <p className="text-sm text-muted-foreground">Dealwise costs {formatMoney(USAGE_PRICE_MINOR, "USD")} per paid order, billed by Stripe.</p>
      </div>

      {mock ? (
        <p className="rounded-lg border border-dashed p-3 text-sm" data-testid="billing-mock">
          Mock mode: Stripe isn&apos;t called, so a plan can&apos;t be started and usage isn&apos;t sent. Set STRIPE_MODE=test to use the Stripe sandbox.
        </p>
      ) : null}
      {configError ? (
        <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">
          {configError}
        </p>
      ) : null}
      {started === "1" && !view.plan?.active ? (
        <p role="status" className="rounded-lg border p-3 text-sm">
          Thanks. Stripe is confirming your plan; this page shows it once Stripe tells Dealwise.
        </p>
      ) : null}
      {view.warning ? (
        <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive" data-testid="billing-warning">
          {view.warning === "past_due" ? "Your Dealwise payment is overdue." : "Your last Dealwise invoice payment failed."} Update your card to keep your plan. (Changing the card from this page isn&apos;t built yet.)
        </p>
      ) : null}
      {view.stripeUnavailable ? (
        <p role="alert" className="rounded-lg border p-3 text-sm">
          Stripe didn&apos;t answer, so the upcoming invoice and demo clock aren&apos;t shown. Reload in a minute.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Section title="Plan">
          <p className="text-2xl font-semibold" data-testid="plan-status">
            {view.plan?.status ? (PLAN_LABELS[view.plan.status] ?? view.plan.status) : "No plan yet"}
          </p>
          {view.plan?.periodStart && view.plan.periodEnd ? (
            <p className="text-sm text-muted-foreground">
              This period: {dateTime.format(view.plan.periodStart)} to {dateTime.format(view.plan.periodEnd)} (UTC)
            </p>
          ) : null}
          {view.plan?.active ? null : (
            <>
              <p className="text-sm text-muted-foreground">Stripe saves your card; you pay nothing until orders are paid. Paid orders before you start aren&apos;t billed.</p>
              <StartPlanButton disabled={mock || Boolean(configError)} />
            </>
          )}
        </Section>

        <Section title="Usage this period">
          <p className="text-2xl font-semibold" data-testid="usage-amount">
            {view.usage ? formatMoney(view.usage.amountMinor, "USD") : "—"}
          </p>
          <p className="text-sm text-muted-foreground">
            {view.usage ? `${view.usage.paidOrders} paid orders.` : "Counted once a plan starts."} Stripe&apos;s meter totals can lag by a few minutes.
          </p>
          {view.upcoming ? (
            <p className="text-sm" data-testid="upcoming-invoice">
              Upcoming invoice: {money(view.upcoming.amountDue, view.upcoming.currency)}
            </p>
          ) : null}
          {view.lastInvoice ? (
            <p className="text-sm" data-testid="last-invoice">
              Last invoice: {view.lastInvoice.total === null ? "—" : money(view.lastInvoice.total, view.lastInvoice.currency)} ·{" "}
              {view.lastInvoice.status === "payment_failed" ? "payment failed" : (view.lastInvoice.status ?? "unknown")}
            </p>
          ) : null}
        </Section>
      </div>

      {view.plan?.hasClock ? (
        <Section title="Demo clock">
          <p className="text-sm text-muted-foreground">
            The demo plan bills daily on a Stripe test clock.
            {view.plan.clock ? ` Clock time: ${dateTime.format(new Date(view.plan.clock.frozenTime * 1000))} UTC${view.plan.clock.status === "ready" ? "" : " (moving)"}.` : ""}
          </p>
          <AdvanceClockButton />
        </Section>
      ) : null}

      <Section title="Recent usage">
        {view.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No paid orders yet.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {view.recent.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="usage-row">
                <span>
                  {row.kind === "order_paid" ? "Paid order" : "Refund"} {row.orderNumber ?? ""}
                  <span className="ml-2 text-muted-foreground">{dateTime.format(row.occurredAt)}</span>
                </span>
                <span className="rounded bg-muted px-1.5 text-xs">{row.label}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
