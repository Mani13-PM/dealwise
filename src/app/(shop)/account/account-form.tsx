"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInAction, signUpAction, type AccountFormState } from "./actions";

const input = "min-h-11 w-full rounded-full border border-[#C9BFB2] px-4 text-[15px]";
const label = "flex flex-col gap-1.5 text-sm font-semibold";

export function AccountForm({ mode, next = "/account" }: { mode: "sign-in" | "sign-up"; next?: string }) {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(mode === "sign-in" ? signInAction : signUpAction, {});
  const signUp = mode === "sign-up";
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      {signUp ? (
        <label className={label}>
          Your name
          <input name="name" autoComplete="name" required maxLength={100} defaultValue={state.name} className={`${input} font-normal`} />
        </label>
      ) : null}
      <label className={label}>
        Email
        <input name="email" type="email" autoComplete="email" required defaultValue={state.email} className={`${input} font-normal`} />
      </label>
      <label className={label}>
        Password
        <input
          name="password"
          type="password"
          autoComplete={signUp ? "new-password" : "current-password"}
          required
          minLength={signUp ? 10 : undefined}
          maxLength={200}
          aria-describedby={signUp ? "password-hint" : undefined}
          className={`${input} font-normal`}
        />
        {signUp ? (
          <span id="password-hint" className="text-xs font-normal text-[#6B635B]">
            At least 10 characters.
          </span>
        ) : null}
      </label>
      {state.error ? (
        <p role="alert" className="m-0 text-sm text-[#7A1F2B]">
          {state.error}
          {state.error.includes("Sign in instead") ? (
            <>
              {" "}
              <Link href="/account/sign-in" className="font-semibold text-[#7A1F2B]">
                Sign in
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className="min-h-12 cursor-pointer rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white disabled:opacity-60">
        {pending ? (signUp ? "Creating your account…" : "Signing in…") : signUp ? "Create account" : "Sign in"}
      </button>
    </form>
  );
}
