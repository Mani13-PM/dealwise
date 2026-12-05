import Link from "next/link";
import { Suspense } from "react";
import { AccountForm } from "../account-form";

export const metadata = { title: "Sign in · Saffron Thread" };

async function SignInForm({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { next } = await searchParams;
  return <AccountForm mode="sign-in" next={typeof next === "string" ? next : "/account"} />;
}

export default function SignInPage({ searchParams }: PageProps<"/account/sign-in">) {
  return (
    <div className="flex w-full max-w-md flex-col gap-5">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">Sign in</h1>
      <p className="m-0 leading-relaxed text-[#4A433D]">Signed in, our assistant remembers your sizes and past orders. You can also chat and shop as a guest.</p>
      <Suspense fallback={<p className="m-0 text-sm text-[#6B635B]">Loading…</p>}>
        <SignInForm searchParams={searchParams} />
      </Suspense>
      <p className="m-0 text-sm text-[#4A433D]">
        New here?{" "}
        <Link href="/account/sign-up" className="font-semibold text-[#7A1F2B]">
          Create an account
        </Link>
      </p>
      <p className="m-0 rounded-lg bg-[#F6F1EA] p-4 text-sm leading-relaxed text-[#4A433D]">
        Trying the demo? Sign in as the fictional repeat buyer <strong>priya.shah@mail.example</strong>. The demo password is in the project README. There&apos;s no
        password reset in this demo.
      </p>
    </div>
  );
}
