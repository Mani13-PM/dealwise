import { expect, test } from "@playwright/test";

test.describe("DW-10 bulk quote on a phone", () => {
  test("the buyer asks for a bulk quote, sees no price, the seller approves at 390 px, and the buyer gets the payment link", async ({ browser }) => {
    // The buyer, on the shop website. LG-130 is made to order, so 20 pieces are always possible.
    const buyerContext = await browser.newContext();
    const buyer = await buyerContext.newPage();
    await buyer.goto("/");
    await buyer.getByRole("button", { name: "Open shopping assistant chat" }).click();
    const chat = buyer.getByRole("complementary", { name: "Shopping assistant chat" });
    await chat.getByLabel("Message the assistant").fill("I'd like a bulk quote for 20 pieces of LG-130 size S in Custom");
    await chat.getByRole("button", { name: "Send" }).click();

    const reply = chat.locator('[data-role="assistant"]').last();
    await expect(reply).toContainText(/sent quote Q-\d+ to the shop owner for approval/);
    const quoteNumber = (await reply.innerText()).match(/Q-\d+/)![0];
    const card = chat.getByTestId("chat-quote-card").last();
    await expect(card).toContainText(`Quote ${quoteNumber}`);
    await expect(card).toContainText("20 pieces");
    await expect(card.getByTestId("chat-quote-status")).toHaveText("With the shop for approval");
    // No price before the seller approves.
    await expect(reply).not.toContainText("$");

    // The seller, on a phone.
    const sellerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const seller = await sellerContext.newPage();
    await seller.goto("/login?next=/dashboard");
    await seller.getByLabel("Password").fill("e2e-demo-password");
    await seller.getByRole("button", { name: /sign in/i }).click();
    await expect(seller.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await seller.getByRole("link", { name: /Quotes to approve/ }).click();

    await expect(seller.getByRole("heading", { level: 1, name: "Quotes" })).toBeVisible();
    await seller.getByTestId("quote-row").filter({ hasText: quoteNumber }).click();
    await expect(seller.getByRole("heading", { level: 1, name: `Quote ${quoteNumber}` })).toBeVisible();
    await expect(seller.getByTestId("quote-reasons")).toContainText("Bulk orders of 10 or more pieces are confirmed by the seller.");
    await expect(seller.getByTestId("quote-total")).toHaveText("$5,200.00");
    expect(await seller.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    const approve = seller.getByRole("button", { name: "Approve and send link" });
    // Full width on a phone.
    expect((await approve.boundingBox())!.width).toBeGreaterThan(300);
    await approve.click();
    await seller.getByRole("button", { name: `Yes, approve ${quoteNumber}` }).click();
    // The decision forms are gone once the quote is decided; the page says what happened.
    await expect(seller.getByTestId("quote-outcome")).toHaveText("Approved and sent: the payment link is in the buyer's chat.");
    await expect(seller.getByTestId("quote-status")).toContainText("Sent to buyer");

    // The buyer's widget picks up the approval with the shop's pay link on its next poll.
    const approved = chat.locator('[data-role="assistant"]').filter({ hasText: `your quote ${quoteNumber} is approved` });
    await expect(approved).toContainText("$5,200.00", { timeout: 20_000 });
    const pay = chat.getByRole("link", { name: "Pay securely with Stripe" }).last();
    await expect(pay).toHaveAttribute("href", /^\/pay\/[A-Z2-7]{12}$/);

    await buyerContext.close();
    await sellerContext.close();
  });
});
