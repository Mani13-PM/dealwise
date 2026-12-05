"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Status = "loading" | "paid" | "expired" | "pending_payment" | "unavailable";

export function PayStatus({ code, mockMode }: { code: string; mockMode: boolean }) {
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    let stopped = false;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/pay/${encodeURIComponent(code)}`, { cache: "no-store" });
        const body = (await response.json()) as { status?: Status };
        const next = response.ok ? body.status : "unavailable";
        if (stopped) return;
        setStatus(next ?? "unavailable");
        if (next !== "pending_payment" || Date.now() - startedAt >= 30_000) return;
        timer = setTimeout(poll, 3_000);
      } catch {
        if (!stopped) setStatus("unavailable");
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [code]);

  const content = {
    loading: ["Checking your order", "Please wait while we check the payment status."],
    pending_payment: ["Payment is being confirmed", "Stripe is processing your payment. This page will update when the shop confirms it."],
    paid: ["Thank you for your order", "Your payment is confirmed by the shop."],
    expired: ["This payment link has expired", "Return to your bag or ask the assistant for help."],
    unavailable: ["We couldn't check this order", "Please return to your bag or ask the shop owner for help."],
  } as const;
  const [title, description] = content[status];

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">{title}</h1>
      <p role="status" className="m-0 leading-relaxed text-[#4A433D]">{description}</p>
      {mockMode ? <p className="m-0 rounded-lg bg-[#F6F1EA] px-4 py-3 text-sm text-[#4A433D]">Mock mode: no payment is taken.</p> : null}
      {status === "paid" ? <Link href="/c/all" className="text-[#7A1F2B]">Continue shopping</Link> : null}
      {status === "expired" || status === "unavailable" ? <Link href="/bag" className="text-[#7A1F2B]">Return to your bag</Link> : null}
    </div>
  );
}
