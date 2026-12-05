"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { assertSessionSecret } from "@/lib/auth/session";
import { attachBuyerToVisitor, BUYER_COOKIE, BUYER_SESSION_SECONDS, BuyerError, signBuyerToken, signIn, signUp, type BuyerAccount } from "@/lib/buyers";
import { newVisitorId, readVisitorId, signVisitorId, VISITOR_COOKIE, VISITOR_MAX_AGE_SECONDS } from "@/lib/storefront";
import { getDb, getDemoMerchant } from "@/server/db";

/**
 * Buyer sign up, sign in and sign out. Server actions only accept requests
 * from this site's own origin, which is the CSRF protection for these forms.
 */

export interface AccountFormState {
  error?: string;
  email?: string;
  name?: string;
}

const cookieOptions = (maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge });
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Only same-site paths inside the shop; never the seller dashboard or another site. */
function safeShopPath(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/dashboard") || next.startsWith("/api")) return "/account";
  return next;
}

async function startSession(merchantId: string, account: BuyerAccount) {
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const jar = await cookies();
  jar.set(BUYER_COOKIE, signBuyerToken({ accountId: account.id, version: account.sessionVersion }, secret), cookieOptions(BUYER_SESSION_SECONDS));
  // Link this browser's guest chat to the buyer, or start a new chat if it belongs to someone else.
  const visitor = readVisitorId(jar.get(VISITOR_COOKIE)?.value, secret);
  const fresh = await attachBuyerToVisitor(getDb(), merchantId, visitor, account.customerId);
  if (fresh) jar.set(VISITOR_COOKIE, signVisitorId(fresh, secret), cookieOptions(VISITOR_MAX_AGE_SECONDS));
}

export async function signUpAction(_prev: AccountFormState, form: FormData): Promise<AccountFormState> {
  const merchant = await getDemoMerchant();
  const name = text(form, "name");
  const email = text(form, "email");
  let account: BuyerAccount;
  try {
    account = await signUp(getDb(), merchant.id, { name, email, password: text(form, "password") });
  } catch (error) {
    if (error instanceof BuyerError) return { error: error.message, name, email };
    throw error;
  }
  await startSession(merchant.id, account);
  redirect("/account");
}

export async function signInAction(_prev: AccountFormState, form: FormData): Promise<AccountFormState> {
  const merchant = await getDemoMerchant();
  const email = text(form, "email");
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  let account: BuyerAccount;
  try {
    account = await signIn(getDb(), merchant.id, { email, password: text(form, "password") }, ip);
  } catch (error) {
    if (error instanceof BuyerError) return { error: error.message, email };
    throw error;
  }
  await startSession(merchant.id, account);
  redirect(safeShopPath(text(form, "next")));
}

/** Signs out and gives the browser a new visitor id, so the next person here starts a new chat and bag (G1). */
export async function signOutAction(): Promise<void> {
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const jar = await cookies();
  jar.delete(BUYER_COOKIE);
  jar.set(VISITOR_COOKIE, signVisitorId(newVisitorId(), secret), cookieOptions(VISITOR_MAX_AGE_SECONDS));
  redirect("/");
}
