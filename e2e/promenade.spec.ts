/**
 * PromenADE's own workbench (the `promenade` project of playwright.config.ts, served without
 * VITE_PROMENADE_VANILLA): it boots with PromenADE's features, and its tool windows open.
 */
import { expect, test } from "@playwright/test";

// The only spec on its server: the first page load transforms the whole app.
test.describe.configure({ timeout: 120_000 });

test("PromenADE boots and opens its Review and GitLab tool windows", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  await page.goto("/");
  await expect(page.getByRole("tree", { name: "Project" })).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("#splash")).toHaveCount(0);
  const bar = page.getByRole("toolbar", { name: "Tool windows" });
  for (const name of ["Review", "GitLab"]) {
    const button = bar.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(`section[aria-label="${name}"]`)).toBeVisible();
  }
  expect(errors, "uncaught page errors").toEqual([]);
});
