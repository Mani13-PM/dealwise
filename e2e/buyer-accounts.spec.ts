import { expect, test } from "@playwright/test";

test.describe("DW-20 buyer accounts", () => {
  test("a demo repeat buyer signs in, is greeted by name in chat, and sign-out starts a new chat", async ({ page }) => {
    await page.goto("/account/sign-in");
    await page.getByLabel("Email").fill("priya.shah@mail.example");
    await page.getByLabel("Password").fill("wrong password here");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("don't match");

    await page.getByLabel("Password").fill("e2e-demo-buyer-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Priya");
    await expect(page.getByText("Saved size:")).toContainText("M");
    await expect(page.getByRole("link", { name: "Hi, Priya" })).toBeVisible();

    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    const chat = page.getByRole("complementary", { name: "Shopping assistant chat" });
    await chat.getByLabel("Message the assistant").fill("Hi, what's my size?");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator('[data-role="assistant"]').last()).toContainText("Priya");

    await page.getByRole("button", { name: "Minimise chat" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    await expect(page.getByRole("complementary", { name: "Shopping assistant chat" }).locator('[data-role="buyer"]')).toHaveCount(0);
  });

  test("a new buyer signs up with a made-up email", async ({ page }) => {
    await page.goto("/account/sign-up");
    await page.getByLabel("Your name").fill("Rhea Test");
    await page.getByLabel("Email").fill(`rhea.${Date.now()}@mail.example`);
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Rhea");
    await expect(page.getByText("No orders yet.")).toBeVisible();
  });
});
