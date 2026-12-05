import Link from "next/link";
import { AccountForm } from "../account-form";

export const metadata = { title: "Create an account · Saffron Thread" };

export default function SignUpPage() {
  return (
    <div className="flex w-full max-w-md flex-col gap-5">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">Create an account</h1>
      <p className="m-0 leading-relaxed text-[#4A433D]">Save your sizes and see your orders. This is a fictional demo shop: use a made-up email, for example name@mail.example.</p>
      <AccountForm mode="sign-up" />
      <p className="m-0 text-sm text-[#4A433D]">
        Already have an account?{" "}
        <Link href="/account/sign-in" className="font-semibold text-[#7A1F2B]">
          Sign in
        </Link>
      </p>
    </div>
  );
}
