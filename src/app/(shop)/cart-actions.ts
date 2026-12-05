"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { addToCart, CartError, setCartQuantity, startCheckout } from "@/lib/commerce";
import { assertSessionSecret } from "@/lib/auth/session";
import { resolveWebConversation, signVisitorId, VISITOR_COOKIE, VISITOR_MAX_AGE_SECONDS } from "@/lib/storefront";
import { getDb, getDemoMerchant } from "@/server/db";

const addInput = z.object({
  sku: z.string().trim().min(1).max(40),
  size: z.string().trim().min(1).max(20),
  colour: z.string().trim().min(1).max(60),
  quantity: z.coerce.number().int().min(1).max(50),
});

async function storefront() {
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const jar = await cookies();
  const cookie = jar.getAll().map(({ name, value }) => `${name}=${value}`).join("; ");
  const request = new Request(process.env.APP_BASE_URL?.trim() || "http://localhost:3000", { headers: cookie ? { cookie } : undefined });
  const merchant = await getDemoMerchant();
  const identity = await resolveWebConversation(getDb(), merchant.id, request, secret, { create: true });
  if (identity.issueCookie) {
    jar.set(VISITOR_COOKIE, signVisitorId(identity.visitorId, secret), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: VISITOR_MAX_AGE_SECONDS,
    });
  }
  if (!identity.conversation) throw new Error("Could not resolve the shop conversation.");
  return { merchant, conversation: identity.conversation };
}

export async function addToBagAction(formData: FormData): Promise<void> {
  const parsed = addInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) redirect("/bag?error=invalid");
  const { merchant, conversation } = await storefront();
  try {
    await addToCart(getDb(), merchant.id, conversation.id, parsed.data);
  } catch (error) {
    if (error instanceof CartError) redirect(`/bag?error=${error.code === "not_found" ? "unavailable" : "rules"}`);
    throw error;
  }
  redirect("/bag?added=1");
}

export async function updateBagQuantityAction(formData: FormData): Promise<void> {
  const lineId = String(formData.get("lineId") ?? "");
  const quantity = Number(formData.get("quantity"));
  if (!/^[0-9a-f-]{36}$/i.test(lineId) || !Number.isInteger(quantity) || quantity < 0 || quantity > 50) redirect("/bag?error=invalid");
  const { merchant, conversation } = await storefront();
  try {
    await setCartQuantity(getDb(), merchant.id, conversation.id, lineId, quantity);
  } catch (error) {
    if (error instanceof CartError) redirect("/bag?error=unavailable");
    throw error;
  }
  redirect("/bag?updated=1");
}

export async function checkoutAction(): Promise<string> {
  const { merchant, conversation } = await storefront();
  try {
    const checkout = await startCheckout(getDb(), merchant.id, conversation.id);
    return `/pay/${checkout.payCode}`;
  } catch (error) {
    if (error instanceof CartError) return `/bag?error=${error.code === "needs_approval" ? "approval" : "checkout"}`;
    throw error;
  }
}
