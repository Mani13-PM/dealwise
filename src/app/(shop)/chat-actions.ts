"use server";

import { cookies } from "next/headers";
import { assertSessionSecret } from "@/lib/auth/session";
import { newVisitorId, signVisitorId, VISITOR_COOKIE, VISITOR_MAX_AGE_SECONDS } from "@/lib/storefront";

/**
 * "Start a new chat": gives this browser a new visitor id, as signing out
 * does (G1). The next message opens a new conversation (and so a new bag); the
 * old conversation is left as it is for the seller. Server actions only accept
 * requests from this site's own origin.
 */
export async function startNewChatAction(): Promise<void> {
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const jar = await cookies();
  jar.set(VISITOR_COOKIE, signVisitorId(newVisitorId(), secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: VISITOR_MAX_AGE_SECONDS,
  });
}
