import { createHmac, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// Fictional, test-only values; playwright.config.ts gives the same to the server.
const APP_SECRET = "e2e-only-whatsapp-app-secret";
const VERIFY_TOKEN = "e2e-only-verify-token";
const PHONE_NUMBER_ID = "100000000000099";
// Priya Shah, a fictional demo customer (North American 555-01xx range).
const PRIYA = "12015550143";

function inbound(text: string) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550100000", phone_number_id: PHONE_NUMBER_ID },
              contacts: [{ profile: { name: "Priya" }, wa_id: PRIYA }],
              messages: [{ from: PRIYA, id: `wamid.e2e.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  });
}

const sign = (body: string) => `sha256=${createHmac("sha256", APP_SECRET).update(body).digest("hex")}`;

test.describe("DW-13 WhatsApp (mock adapter)", () => {
  test("Meta's verification and unsigned webhooks are refused or answered correctly", async ({ request }) => {
    const ok = await request.get(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`);
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toBe("12345");
    expect((await request.get("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345")).status()).toBe(403);

    const body = inbound("Hello");
    expect((await request.post("/api/webhooks/whatsapp", { data: body, headers: { "Content-Type": "application/json" } })).status()).toBe(401);
    expect(
      (await request.post("/api/webhooks/whatsapp", { data: body, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sign("tampered") } })).status(),
    ).toBe(401);
  });

  test("a known number is welcomed by name, and the seller takes over and replies from the inbox", async ({ page, request }) => {
    const body = inbound("Hi, is the jacket available in M?");
    const response = await request.post("/api/webhooks/whatsapp", {
      data: body,
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sign(body) },
    });
    expect(response.status()).toBe(200);

    await page.goto("/login?next=/dashboard/inbox");
    await page.getByLabel("Password").fill("e2e-demo-password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await expect(page.getByTestId("whatsapp-mock")).toContainText("not sent to phones");

    // The webhook's reply runs after the response; the inbox refreshes every 10 seconds.
    const row = page.getByTestId("inbox-row").filter({ hasText: "WhatsApp" }).filter({ hasText: "Priya" }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText("0143");
    await expect(row).not.toContainText(PRIYA);
    await row.click();

    await expect(page.getByText("Hi, is the jacket available in M?")).toBeVisible();
    await expect(page.locator('[data-testid="inbox-message"][data-role="assistant"]').first()).toContainText("Welcome back, Priya", { timeout: 30_000 });

    await page.getByRole("button", { name: "Take over" }).click();
    await page.getByLabel("Your reply").fill("Yes, M is in stock. Shall I hold one for you?");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.locator('[data-testid="inbox-message"][data-role="seller"]').last()).toContainText("Yes, M is in stock");
    // Sent through the mock adapter inside the 24-hour window: no "not delivered" note.
    await expect(page.getByText(/Not delivered on WhatsApp/)).toHaveCount(0);

    await page.getByRole("button", { name: "Hand back to the assistant" }).click();
    await expect(page.getByRole("region", { name: "Messages" }).getByText("The assistant is back.")).toBeVisible();
  });
});
