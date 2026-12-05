"use client";

import { useState } from "react";
import { checkoutAction } from "../cart-actions";

export function CheckoutButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  async function continueToCheckout() {
    setPending(true);
    setError(false);
    try {
      const destination = await checkoutAction();
      // Load /pay as a document so the server's 303 to Stripe is followed by the browser.
      window.location.assign(destination);
    } catch {
      setPending(false);
      setError(true);
    }
  }

  return (
    <>
      {error ? <p role="alert" className="m-0 text-sm text-[#7A1F2B]">We could not start checkout. Please try again.</p> : null}
      <button type="button" onClick={continueToCheckout} disabled={pending} className="min-h-12 w-full cursor-pointer rounded-full border border-[#7A1F2B] bg-[#7A1F2B] px-6 text-[15px] font-semibold text-white disabled:cursor-wait disabled:opacity-70">
        {pending ? "Opening secure checkout…" : "Continue to checkout"}
      </button>
    </>
  );
}
