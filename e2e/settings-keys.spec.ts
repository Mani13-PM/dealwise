import { expect, test } from "@playwright/test";

/**
 * DW-15 in the browser: the seller saves a key, sees only its last four
 * characters, and the saved key replaces the server's (here, WhatsApp's
 * webhook verify token); removing it brings the server's back. All values
 * are fictional; Stripe and Meta are never called.
 */

const ENV_TOKEN = "e2e-only-verify-token";
const SAVED_TOKEN = "e2e-saved-verify-token-0042";

const challenge = (token: string) => `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=4242`;

test.describe("DW-15 seller keys", () => {
  test("a saved key is masked, refused when live, used instead of the server's, and removable", async ({ page, request }) => {
    await page.goto("/login?next=/dashboard/settings");
    await page.getByLabel("Password").fill("e2e-demo-password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

    const verify = page.getByTestId("secret-whatsapp_verify_token");
    await expect(verify.getByTestId("secret-status")).toHaveText("From the server's settings •••• oken");

    // A live Stripe key is refused.
    const stripe = page.getByTestId("secret-stripe_secret_key");
    await stripe.getByLabel("New Stripe secret key").fill(`sk_live_${"x".repeat(30)}`);
    await stripe.getByRole("button", { name: "Save", exact: true }).click();
    await expect(stripe.getByRole("alert")).toHaveText("This demo accepts test keys only.");
    await expect(stripe.getByTestId("secret-status")).toHaveText("Not set");

    // Saving shows only the last four characters, and the full value is nowhere on the page.
    await verify.getByLabel("New WhatsApp verify token").fill(SAVED_TOKEN);
    await verify.getByRole("button", { name: "Save", exact: true }).click();
    await expect(verify.getByTestId("secret-status")).toHaveText("Saved here •••• 0042");
    await expect(verify.getByLabel("New WhatsApp verify token")).toHaveValue("");
    expect(await page.content()).not.toContain(SAVED_TOKEN);

    // Meta's webhook check now uses the saved token, not the server's.
    expect((await request.get(challenge(SAVED_TOKEN))).status()).toBe(200);
    expect((await request.get(challenge(ENV_TOKEN))).status()).toBe(403);

    // The Test buttons say what's missing instead of calling anyone.
    await page.getByRole("button", { name: "Test Stripe connection" }).click();
    await expect(page.getByRole("form", { name: "Test Stripe connection" }).getByRole("status")).toHaveText("No Stripe secret key is saved here or set on the server.");
    await page.getByRole("button", { name: "Test WhatsApp connection" }).click();
    await expect(page.getByRole("form", { name: "Test WhatsApp connection" }).getByRole("status")).toHaveText("Save the WhatsApp access token and phone number ID first.");

    // Removing the saved token brings back the server's.
    await verify.getByRole("button", { name: "Remove saved key" }).click();
    await expect(verify.getByTestId("secret-status")).toHaveText("From the server's settings •••• oken");
    expect((await request.get(challenge(ENV_TOKEN))).status()).toBe(200);
    expect((await request.get(challenge(SAVED_TOKEN))).status()).toBe(403);
  });
});
