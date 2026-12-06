import { NextResponse } from "next/server";
import { openPayLink } from "@/lib/commerce";
import { shopCheckoutGateway } from "@/lib/stripe";
import { getDb, getDemoMerchant } from "@/server/db";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const merchant = await getDemoMerchant();
  const appBaseUrl = process.env.APP_BASE_URL?.trim() || new URL(request.url).origin;
  try {
    const result = await openPayLink(getDb(), merchant.id, code, { gateway: shopCheckoutGateway(), appBaseUrl });
    if (result.kind === "not_found") return new Response("Payment link not found.", { status: 404 });
    if (result.kind === "redirect" || result.kind === "link") return NextResponse.redirect(new URL(result.url), 303);
    const target = new URL(`/pay/${code}/thanks?state=${result.kind}`, request.url);
    return NextResponse.redirect(target, 303);
  } catch (error) {
    console.error("pay: checkout session unavailable", error instanceof Error ? error.name : "unknown");
    return NextResponse.redirect(new URL(`/pay/${code}/thanks?state=unavailable`, request.url), 303);
  }
}
