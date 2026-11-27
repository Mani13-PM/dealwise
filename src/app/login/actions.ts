"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { assertSessionSecret, passwordMatches, safeNextPath, SESSION_COOKIE, SESSION_TTL_SECONDS, signSession } from "@/lib/auth/session";

export interface LoginState {
  error?: string;
}

// Simple per-IP throttle for the single demo login (in-memory, per server instance).
const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;

function throttled(key: string): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_ATTEMPTS;
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const secret = assertSessionSecret(process.env.SESSION_SECRET);
  const expected = process.env.DEMO_PASSWORD ?? "";
  if (!expected) return { error: "DEMO_PASSWORD is not set on the server." };

  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (throttled(ip)) return { error: "Too many attempts. Wait a minute and try again." };

  const password = formData.get("password");
  if (typeof password !== "string" || !(await passwordMatches(password, expected, secret))) {
    return { error: "That password is not right." };
  }
  attempts.delete(ip);

  (await cookies()).set(SESSION_COOKIE, await signSession(secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  const next = formData.get("next");
  redirect(safeNextPath(typeof next === "string" ? next : null));
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
