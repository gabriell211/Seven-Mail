import { test, expect } from "@playwright/test";

async function openComposer(page, signature = false) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/browser/composer.html" + (signature ? "?signature" : ""));
  const editor = page.getByRole("textbox", { name: "Corpo da mensagem" });
  await expect(editor).toBeVisible();
  await expect(editor).toBeEditable();
  await expect(editor).toBeFocused();
  return { editor, errors };
}

async function send(page) {
  await page.getByPlaceholder("destinatario@dominio.com").fill("recipient@example.test");
  await page.getByPlaceholder("Assunto", { exact: true }).fill("Teste de digitação");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.composerTest.queued.length)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.composerTest.closed)).toBe(true);
  return page.evaluate(() => window.composerTest.queued[0].payload);
}

test("empty composer accepts actual keystrokes, caret edits and accents", async ({ page }) => {
  const { editor, errors } = await openComposer(page);
  // Type individual keyboard events rather than assigning innerHTML or using fill().
  await page.keyboard.type("Bom dia");
  await expect(editor).toHaveText("Bom dia");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("X");
  await expect(editor).toHaveText("BXom dia");
  await page.keyboard.press("Backspace");
  await expect(editor).toHaveText("Bom dia");
  await page.keyboard.press("End");
  await page.keyboard.insertText(", João!");
  await expect(editor).toHaveText("Bom dia, João!");
  await expect(editor).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.composerTest.drafts.at(-1)?.payload.bodyText)).toBe("Bom dia, João!");
  const payload = await send(page);
  expect(payload.bodyText).toBe("Bom dia, João!");
  expect(payload.bodyHtml).toContain("Bom dia, João!");
  expect(errors).toEqual([]);
});

test("default signature stays below editable multiline message and is queued once", async ({ page }) => {
  const { editor, errors } = await openComposer(page, true);
  const footer = page.getByLabel("Assinatura e histórico da mensagem");
  await expect(footer).toBeVisible();
  await expect(footer).toContainText("Equipe Seven");
  await expect(editor).not.toContainText("Equipe Seven");
  await page.keyboard.type("Primeira linha");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Segunda linha");
  await page.keyboard.insertText(" — ação");
  await expect(editor).toHaveText(/Primeira linha\s+Segunda linha — ação/, { useInnerText: true });
  await expect(editor).toBeFocused();
  await expect(footer).toContainText("Equipe Seven");
  await expect(editor).not.toContainText("Equipe Seven");
  const payload = await send(page);
  expect(payload.bodyText).toMatch(/Primeira linha\s+Segunda linha — ação\s+Atenciosamente,\s+Equipe Seven/);
  expect(payload.bodyText.match(/Equipe Seven/g)).toHaveLength(1);
  expect(payload.bodyHtml.indexOf("Segunda linha")).toBeLessThan(payload.bodyHtml.indexOf("data-seven-signature"));
  expect(payload.bodyHtml.match(/data-seven-signature=/g)).toHaveLength(1);
  expect(errors).toEqual([]);
});
