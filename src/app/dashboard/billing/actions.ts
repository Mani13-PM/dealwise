"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { billingGateway, billingInterval } from "@/lib/stripe";
import { advanceDemoClock, BillingError, startPlan } from "@/lib/stripe/billing";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface BillingActionState {
  errors: string[];
  message?: string;
}

/** A Stripe failure is reported, never replaced with mock behaviour. */
const STRIPE_FAILED = "Stripe didn't accept the request. Try again in a minute.";

async function appBaseUrl(): Promise<string> {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured;
  return (await headers()).get("origin") ?? "http://localhost:3000";
}

export async function startPlanAction(): Promise<BillingActionState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  let url: string;
  try {
    ({ url } = await startPlan(getDb(), merchant.id, billingGateway(), { appBaseUrl: await appBaseUrl(), interval: billingInterval() }));
  } catch (error) {
    if (error instanceof BillingError) return { errors: [error.message] };
    return { errors: [STRIPE_FAILED] };
  }
  redirect(url);
}

export async function advanceClockAction(): Promise<BillingActionState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  try {
    const result = await advanceDemoClock(getDb(), merchant.id, billingGateway());
    if (result.status === "advancing") return { errors: [], message: "The clock is still moving. Try again in a minute." };
  } catch (error) {
    if (error instanceof BillingError) return { errors: [error.message] };
    return { errors: [STRIPE_FAILED] };
  }
  revalidatePath("/dashboard/billing");
  return { errors: [], message: "Moved the clock a day on. Stripe makes the invoice and the page updates when it arrives." };
}
