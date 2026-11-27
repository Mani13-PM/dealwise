import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { assertSessionSecret, SESSION_COOKIE, verifySession } from "@/lib/auth/session";

/**
 * Server-side session check. The proxy already redirects signed-out visitors;
 * this repeats the check next to the data so a proxy misconfiguration can
 * never expose the dashboard.
 */
export async function requireSession(): Promise<void> {
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await verifySession(token, assertSessionSecret(process.env.SESSION_SECRET));
  if (!session) redirect("/login");
}
