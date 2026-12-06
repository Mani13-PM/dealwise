import { describe, expect, it } from "vitest";
import { looksNonEnglish, stripePaymentUrl } from "./service";

describe("DW-14 helpers", () => {
  it("spots messages in a non-Latin script", () => {
    expect(looksNonEnglish("मुझे शादी के लिए लहंगा चाहिए")).toBe(true);
    expect(looksNonEnglish("کیا یہ دستیاب ہے؟")).toBe(true);
    expect(looksNonEnglish("Do you ship to Canada?")).toBe(false);
    expect(looksNonEnglish("Bonjour, avez-vous des saris?")).toBe(false); // Latin script: translated on request only
    expect(looksNonEnglish("👍 123 !!")).toBe(false);
    expect(looksNonEnglish("Size M please, लाल")).toBe(false); // mostly Latin
  });

  it("links only real-looking payment intent ids to the Stripe test dashboard", () => {
    expect(stripePaymentUrl("pi_3QabcDEF123")).toBe("https://dashboard.stripe.com/test/payments/pi_3QabcDEF123");
    expect(stripePaymentUrl(null)).toBeNull();
    expect(stripePaymentUrl("pi_1")).toBeNull();
    expect(stripePaymentUrl("pi_abc/../../evil")).toBeNull();
    expect(stripePaymentUrl("cs_test_abcdef")).toBeNull();
  });
});
