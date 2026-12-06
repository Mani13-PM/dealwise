import { expect, test } from "@playwright/test";

test.describe("DW-12 billing", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("on a phone, the seller reaches Billing from the overview and sees mock mode stated plainly", async ({ page }) => {
    await page.goto("/login?next=/dashboard");
    await page.getByLabel("Password").fill("e2e-demo-password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();

    const usage = page.getByRole("link", { name: /Dealwise usage/ });
    await expect(usage).toContainText("No Dealwise plan yet");
    await usage.click();

    await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
    await expect(page.getByText("$0.50 per paid order")).toBeVisible();
    await expect(page.getByTestId("billing-mock")).toContainText("Mock mode: Stripe isn't called");
    await expect(page.getByTestId("plan-status")).toHaveText("No plan yet");
    await expect(page.getByRole("button", { name: "Start plan" })).toBeDisabled();
    await expect(page.getByTestId("usage-amount")).toHaveText("—");
    await expect(page.getByText("Stripe's meter totals can lag by a few minutes.", { exact: false })).toBeVisible();
    await expect(page.getByRole("region", { name: "Recent usage" })).toContainText("No paid orders yet.");
    await expect(page.getByRole("region", { name: "Demo clock" })).toHaveCount(0);

    // Nothing on the page is wider than the phone.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole("navigation").getByRole("link", { name: "Billing" })).toBeVisible();
  });
});
