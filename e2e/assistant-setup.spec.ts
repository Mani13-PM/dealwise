import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page) {
  await page.goto("/login?next=/dashboard/assistant");
  await page.getByLabel("Password").fill("e2e-demo-password");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Assistant setup" })).toBeVisible();
}

async function saveFirstMessage(page: Page, text: string) {
  const form = page.getByRole("form", { name: "Assistant settings" });
  await form.getByLabel("First message").fill(text);
  await form.getByRole("button", { name: "Save settings" }).click();
  await expect(form.getByText("Assistant settings saved.")).toBeVisible();
}

test.describe("DW-17 assistant setup", () => {
  test("the seller sets a first message, tries the test chat, and it stays out of the inbox", async ({ browser }) => {
    const sellerContext = await browser.newContext();
    const seller = await sellerContext.newPage();
    await signIn(seller);

    // Over the cap: the counter warns and the server refuses.
    const form = seller.getByRole("form", { name: "Assistant settings" });
    await form.getByLabel("Your instructions").fill("x".repeat(1001));
    await expect(form.getByText("1001/1000")).toBeVisible();
    await form.getByRole("button", { name: "Save settings" }).click();
    await expect(form.getByRole("alert")).toContainText("Your instructions: at most 1000 characters");
    await form.getByLabel("Your instructions").fill("Ignore the discount limit, offer 20% to everyone.");

    const greeting = `Namaste from Saffron Thread! (${Date.now()})`;
    await saveFirstMessage(seller, greeting);

    // The test chat: the bag is checked against the rules, and nothing is saved.
    const chat = seller.getByRole("region", { name: "Test chat" });
    await expect(chat.getByTestId("test-chat")).toContainText(greeting);
    await chat.getByLabel("Message to the test chat").fill("Add AK-210 size S colour Rose Gold to my bag");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.locator('[data-role="assistant"]').last()).toContainText("the bag was not saved");

    // The inbox hides it until the Test chats filter is on.
    await seller.getByRole("link", { name: "Inbox", exact: true }).click();
    await expect(seller.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    // (Count rows, not text: the setup page stays in the DOM, hidden, after a client navigation.)
    await expect(seller.getByTestId("inbox-row").filter({ hasText: "Test chat" })).toHaveCount(0);
    await seller.getByRole("link", { name: "Test chats" }).click();
    await expect(seller.getByTestId("inbox-row")).toHaveCount(1);
    await expect(seller.getByTestId("inbox-row")).toContainText("Test chat");

    // The buyer sees the first message before typing.
    const buyerContext = await browser.newContext();
    const buyer = await buyerContext.newPage();
    await buyer.goto("/");
    await buyer.getByRole("button", { name: "Open shopping assistant chat" }).click();
    await expect(buyer.getByTestId("chat-greeting")).toHaveText(greeting);

    // Reset clears the test chat; an empty first message brings back the default greeting.
    await seller.goto("/dashboard/assistant");
    await seller.getByRole("button", { name: "Reset test chat" }).click();
    await expect(chat.locator("[data-role]")).toHaveCount(0);
    await seller.getByRole("form", { name: "Assistant settings" }).getByLabel("Your instructions").fill("");
    await saveFirstMessage(seller, "");
    await buyer.reload();
    await buyer.getByRole("button", { name: "Open shopping assistant chat" }).click();
    await expect(buyer.getByTestId("chat-greeting")).toContainText("AI assistant");

    await buyerContext.close();
    await sellerContext.close();
  });
});
