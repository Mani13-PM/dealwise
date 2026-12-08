import { expect, test, type Page } from "@playwright/test";

/**
 * DW-16: the browser side of demo journeys 1 and 3 (journey 2 is
 * e2e/quotes.spec.ts). Stripe and WhatsApp are mocked and the assistant is
 * scripted, so the run ends where Stripe Checkout would take over; the
 * signed payment webhook that follows is proven in
 * src/test/journeys.integration.test.ts.
 */

async function openChat(page: Page) {
  await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
  const chat = page.getByRole("complementary", { name: "Shopping assistant chat" });
  const say = async (text: string) => {
    const before = await chat.locator('[data-role="assistant"]').count();
    await chat.getByLabel("Message the assistant").fill(text);
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator('[data-role="assistant"]')).toHaveCount(before + 1);
    return chat.locator('[data-role="assistant"]').last();
  };
  return { chat, say };
}

test.describe("DW-16 demo journeys", () => {
  test("journey 1: a new buyer describes an outfit, picks a suggested product in size M, and reaches checkout; the seller sees the order", async ({ page, browser }) => {
    await page.goto("/");
    const { chat, say } = await openChat(page);

    // Only the missing details are asked for, then 2 or 3 real products with prices under $250.
    await expect(await say("Hi, I need an outfit for a wedding in New York.")).toContainText(/size/i);
    await expect(await say("Size M")).toContainText(/budget/i);
    await expect(await say("Under $250 please")).toContainText("Here are some options for your wedding");
    const cards = chat.getByTestId("chat-product-card");
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);
    expect(count).toBeLessThanOrEqual(3);
    for (const price of await cards.locator("span.font-semibold").allInnerTexts()) expect(Number(price.replace(/[^\d.]/g, ""))).toBeLessThanOrEqual(250);

    // The buyer opens the first suggestion that comes in M (free-size pieces like dupattas also match a size-M search) and adds it.
    const hrefs = await cards.evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
    let found = false;
    for (const href of hrefs) {
      await page.goto(href);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if ((await page.getByLabel("Size").locator('option[value="M"]').count()) > 0) {
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
    await page.getByLabel("Size").selectOption("M");
    await page.getByRole("button", { name: "Add to bag" }).click();
    await expect(page).toHaveURL(/\/bag\?added=1$/);
    const totalRow = page.locator("div").filter({ hasText: /^Total\$[\d,]+\.\d{2}$/ }).last();
    const total = (await totalRow.innerText()).replace(/^Total\s*/, "");
    await page.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(page).toHaveURL(/\/pay\/[A-Z2-7]{12}\/thanks\?session_id=/);
    await expect(page.getByRole("heading", { name: "Payment is being confirmed" })).toBeVisible();

    // The seller sees it on the Orders page, waiting for Stripe.
    const sellerContext = await browser.newContext();
    const seller = await sellerContext.newPage();
    await seller.goto("/login?next=/dashboard/orders");
    await seller.getByLabel("Password").fill("e2e-demo-password");
    await seller.getByRole("button", { name: /sign in/i }).click();
    await expect(seller.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(seller.getByTestId("order-row").filter({ hasText: "Awaiting payment" }).filter({ hasText: total }).first()).toBeVisible();
    await sellerContext.close();
  });

  test("journey 3: a repeat buyer signs in, is greeted with her saved size, and a better price becomes a quote with no price shown", async ({ page }) => {
    await page.goto("/account/sign-in");
    await page.getByLabel("Email").fill("priya.shah@mail.example");
    await page.getByLabel("Password").fill("e2e-demo-buyer-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Priya");

    await page.goto("/p/AK-210");
    await page.getByLabel("Size").selectOption("M");
    await page.getByRole("button", { name: "Add to bag" }).click();
    await expect(page).toHaveURL(/\/bag\?added=1$/);

    const { chat, say } = await openChat(page);
    const hello = await say("What's my size?");
    await expect(hello).toContainText("Priya");
    await expect(hello).toContainText("Your saved size is M");

    const better = await say("Can I get a better price on this?");
    await expect(better).toContainText(/needs the shop owner's approval, so I've sent it to them as quote Q-\d+/);
    await expect(better).not.toContainText("$");
    await expect(chat.getByTestId("chat-quote-card").last().getByTestId("chat-quote-status")).toHaveText("With the shop for approval");

    // No discount was put on the bag.
    await page.goto("/bag");
    await expect(page.locator("div").filter({ hasText: /^Discount−\$0\.00$/ }).last()).toBeVisible();
  });
});
