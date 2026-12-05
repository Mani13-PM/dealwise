import { expect, test } from "@playwright/test";

test.describe("DW-19 search words", () => {
  test("the seller adds a search word, and the shop's product search uses it", async ({ page, request }) => {
    // Before: "kaftan" isn't a word the catalogue uses.
    const before = await (await request.get("/api/shops/saffron-thread/products?q=kaftan")).json();
    expect(before.products).toEqual([]);

    await page.goto("/login?next=/dashboard/search-words");
    await page.getByLabel("Password").fill("e2e-demo-password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Search words" })).toBeVisible();
    await expect(page.getByTestId("search-word").filter({ hasText: "saari" })).toContainText("saree");

    await page.getByLabel("Buyer's word").fill("Kaftans");
    await page.getByLabel("Also finds").fill("kurta set");
    await page.getByRole("button", { name: "Save search word" }).click();
    await expect(page.getByText("Saved “kaftan”")).toBeVisible();
    await expect(page.getByTestId("search-word").filter({ hasText: "kaftan" })).toContainText("kurta set");

    const after = await (await request.get("/api/shops/saffron-thread/products?q=kaftan&destination=GB")).json();
    expect(after.delivers).toBe(true);
    expect(after.products.length).toBeGreaterThan(0);
    expect(after.products.every((p: { category: string }) => p.category === "Kurta Set")).toBe(true);

    // A word the form can't accept is explained, not saved.
    await page.getByLabel("Buyer's word").fill("two words");
    await page.getByLabel("Also finds").fill("saree");
    await page.getByRole("button", { name: "Save search word" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Buyer's word" })).toContainText("enter one word");

    await page.getByRole("button", { name: "Remove kaftan" }).click();
    await expect(page.getByTestId("search-word").filter({ hasText: "kaftan" })).toHaveCount(0);
    expect((await (await request.get("/api/shops/saffron-thread/products?q=kaftan")).json()).products).toEqual([]);
  });
});
