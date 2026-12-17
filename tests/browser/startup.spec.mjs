import { test, expect } from "@playwright/test";

async function fixture(page, query = "") {
  await page.goto("/tests/browser/startup.html" + query);
  await page.waitForFunction(() => Boolean(window.startupTest));
}

test("native handoff emits exactly once from the main window", async ({ page }) => {
  await fixture(page);
  await page.evaluate(() => {
    window.startupTest.ready();
    window.startupTest.ready();
  });
  await expect.poll(() => page.evaluate(() => window.startupTest.events)).toEqual(["seven-mail:startup-ui-ready"]);
});

test("storage recovery screen bypasses animation without invoking mail operations", async ({ page }) => {
  await fixture(page);
  await page.evaluate(() => window.startupTest.recovery());
  await expect.poll(() => page.evaluate(() => window.startupTest.events)).toEqual(["seven-mail:startup-ui-reveal"]);
});

test("a separate message window cannot trigger the startup handoff", async ({ page }) => {
  await fixture(page, "?label=message-example");
  await page.evaluate(() => {
    window.startupTest.ready();
    window.startupTest.recovery();
  });
  expect(await page.evaluate(() => window.startupTest.events)).toEqual([]);
});

test("reduced motion reveals the main window without waiting", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await fixture(page);
  await page.evaluate(() => window.startupTest.ready());
  await expect.poll(() => page.evaluate(() => window.startupTest.events)).toEqual(["seven-mail:startup-ui-reveal"]);
});

test("compact splash displays the approved logo with no external assets", async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 300 });
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto("/splash.html");
  await expect(page.getByRole("heading", { name: "Seven Mail" })).toBeVisible();
  const logo = page.locator(".logo img");
  await expect.poll(() => logo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  expect(await logo.evaluate(img => img.currentSrc)).toContain("/startup-logo.svg");
  await expect(page.getByRole("status")).toHaveText("Iniciando…");
  expect(requests.every(url => new URL(url).origin === "http://127.0.0.1:1420")).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => logo.evaluate(img => img.currentSrc)).toContain("/seven-mail-logo.svg");
});
