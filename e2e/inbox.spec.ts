import { expect, test } from "@playwright/test";

test.describe("DW-14 seller inbox on a phone", () => {
  test("the seller takes over a web chat at 390 px, replies, and the buyer sees it", async ({ browser }) => {
    // The buyer, on the shop website.
    const buyerContext = await browser.newContext();
    const buyer = await buyerContext.newPage();
    await buyer.goto("/");
    await buyer.getByRole("button", { name: "Open shopping assistant chat" }).click();
    const chat = buyer.getByRole("complementary", { name: "Shopping assistant chat" });
    const question = `Is the jacket available in XL? (${Date.now()})`;
    await chat.getByLabel("Message the assistant").fill(question);
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator('[data-role="assistant"]').last()).toBeVisible();

    // The seller, on a phone.
    const sellerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const seller = await sellerContext.newPage();
    await seller.goto("/login?next=/dashboard");
    await seller.getByLabel("Password").fill("e2e-demo-password");
    await seller.getByRole("button", { name: /sign in/i }).click();
    await expect(seller.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(seller.getByRole("link", { name: /Quotes to approve/ })).toBeVisible();

    await seller.getByRole("link", { name: "Inbox", exact: true }).click();
    // Newest first: the buyer's chat is the top row. It shows the latest message, the assistant's answer.
    const row = seller.getByTestId("inbox-row").first();
    await expect(row).toContainText("Guest");
    await expect(row).toContainText("Web chat");
    await expect(row.getByLabel(/unread/)).toBeVisible();
    await row.click();

    await expect(seller.getByText(question)).toBeVisible();
    const takeOver = seller.getByRole("button", { name: "Take over" });
    // Full-width on a phone.
    expect((await takeOver.boundingBox())!.width).toBeGreaterThan(300);
    await takeOver.click();
    await expect(seller.getByText("The shop owner has joined the chat.")).toBeVisible();

    await seller.getByLabel("Your reply").fill("Yes, XL is in stock. Shall I add it to your bag?");
    await seller.getByRole("button", { name: "Send reply" }).click();
    await expect(seller.locator('[data-testid="inbox-message"][data-role="seller"]')).toContainText("Yes, XL is in stock");

    // The buyer's widget picks the reply up on its next poll.
    await expect(chat.locator('[data-role="seller"]').last()).toContainText("Yes, XL is in stock", { timeout: 20_000 });
    await expect(chat.getByText("Shop owner").last()).toBeVisible();

    await seller.getByRole("button", { name: "Hand back to the assistant" }).click();
    await expect(seller.getByText("The assistant is back.")).toBeVisible();
    await expect(seller.getByLabel("Your reply")).toHaveCount(0);

    // Orders fit the phone screen too.
    await seller.getByRole("link", { name: "Orders", exact: true }).click();
    await expect(seller.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    const width = await seller.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);

    await buyerContext.close();
    await sellerContext.close();
  });
});
