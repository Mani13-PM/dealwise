import { expect, test } from "@playwright/test";

test.describe("DW-08 storefront and chat", () => {
  test("home → product page → ask in chat → product cards appear", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Occasion wear from India");
    await expect(page.getByText("fictional shop", { exact: false }).first()).toBeVisible();

    // Product list on the home page, then a product page.
    const cards = page.getByTestId("product-card");
    await expect(cards.first()).toBeVisible();
    const name = (await cards.first().locator("span").nth(1).textContent())?.trim() ?? "";
    await cards.first().click();
    await expect(page).toHaveURL(/\/p\/[A-Z]{2,4}-\d{2,4}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByText("Delivery:")).toBeVisible();

    // Ask in chat; the scripted assistant answers with real product cards.
    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    const chat = page.getByRole("complementary", { name: "Shopping assistant chat" });
    await expect(chat.getByText("Demo mode")).toBeVisible();
    await chat.getByLabel("Message the assistant").fill("I need a wedding outfit in size M under $250, delivered to New York");
    await chat.getByRole("button", { name: "Send" }).click();

    await expect(chat.locator('[data-role="buyer"]').last()).toContainText("wedding outfit");
    const productCards = chat.getByTestId("chat-product-card");
    await expect(productCards.first()).toBeVisible();
    expect(await productCards.count()).toBeGreaterThan(0);
    await expect(productCards.first()).toContainText("$");

    // The card opens that product's page.
    await productCards.first().click();
    await expect(page).toHaveURL(/\/p\/[A-Z]{2,4}-\d{2,4}$/);
  });

  test("the chat survives a reload and an unknown product shows a 404 page", async ({ page }) => {
    await page.goto("/c/all");
    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    const chat = page.getByRole("complementary", { name: "Shopping assistant chat" });
    await chat.getByLabel("Message the assistant").fill("Hello");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator('[data-role="assistant"]').last()).not.toHaveText("…");

    await page.reload();
    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    await expect(page.getByRole("complementary", { name: "Shopping assistant chat" }).locator('[data-role="buyer"]').first()).toHaveText("Hello");

    // A new chat starts empty, and a reload doesn't bring the old one back.
    await page.getByRole("complementary", { name: "Shopping assistant chat" }).getByRole("button", { name: "Start a new chat" }).click();
    await page.getByRole("group", { name: "Start a new chat" }).getByRole("button", { name: "Start new chat" }).click();
    const fresh = page.getByRole("complementary", { name: "Shopping assistant chat" });
    await expect(fresh.locator('[data-role="buyer"]')).toHaveCount(0);
    await expect(fresh.getByTestId("chat-greeting")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
    await expect(page.getByRole("complementary", { name: "Shopping assistant chat" }).getByTestId("chat-greeting")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Shopping assistant chat" }).locator('[data-role="buyer"]')).toHaveCount(0);

    // The page streams, so the status is already sent; Next.js marks the page noindex instead.
    await page.goto("/p/ZZ-999");
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();
  });
});

test("a plain number answers the budget question and brings product suggestions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open shopping assistant chat" }).click();
  const chat = page.getByRole("complementary", { name: "Shopping assistant chat" });
  const replies = chat.locator('[data-role="assistant"]');
  const say = async (text: string) => {
    const before = await replies.count();
    await chat.getByLabel("Message the assistant").fill(text);
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(replies).toHaveCount(before + 1);
    return replies.last();
  };
  await say("I need an outfit for a wedding");
  await expect(await say("M")).toContainText("budget per outfit");
  await say("200");
  await expect(chat.getByTestId("chat-product-card").first()).toBeVisible();
});

test.describe("DW-09 cart and checkout", () => {
  test("adds a product to the bag and opens mock checkout", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("product-card").first().click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Add to bag" }).click();

    await expect(page).toHaveURL(/\/bag\?added=1$/);
    await expect(page.getByRole("heading", { name: "Your bag" })).toBeVisible();
    await expect(page.getByText("Subtotal")).toBeVisible();
    await expect(page.getByText("Mock mode: checkout is simulated; no payment is taken.")).toBeVisible();
    await page.getByRole("button", { name: "Continue to checkout" }).click();

    await expect(page).toHaveURL(/\/pay\/[A-Z2-7]{12}\/thanks\?session_id=/);
    await expect(page.getByRole("heading", { name: "Payment is being confirmed" })).toBeVisible();
  });
});
