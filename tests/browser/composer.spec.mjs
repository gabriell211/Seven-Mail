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

test("narrow desktop composer keeps a writable document above its signature", async ({ page }) => {
  await page.setViewportSize({ width: 870, height: 768 });
  const { editor, errors } = await openComposer(page, true);
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  const footer = page.getByLabel("Assinatura e histórico da mensagem");
  const sendButton = page.getByRole("button", { name: "Enviar", exact: true });
  const toolbar = page.getByRole("group", { name: "Formatação da mensagem" });
  await expect(footer).toBeVisible();
  await expect(page.locator(".composer-content .composer-toolbar")).toHaveCount(0);
  await expect(toolbar).toBeHidden();
  await expect(sendButton).toBeVisible();
  const before = await editor.boundingBox();
  const signature = await footer.boundingBox();
  const envelope = await sendButton.boundingBox();
  expect(before.height).toBeGreaterThanOrEqual(76);
  expect(signature.y).toBeGreaterThanOrEqual(before.y + before.height - 1);
  expect(envelope.y).toBeLessThan(before.y);
  await editor.click({ position: { x: 26, y: 19 } });
  await page.keyboard.type("Bom dia");
  await page.keyboard.press("Home");
  await page.keyboard.type("Ola, ");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("Mensagem com acentuação.");
  await expect(editor).toContainText("Ola, Bom dia");
  await expect(editor).toContainText("Mensagem com acentuação.");
  await expect(editor).toBeFocused();
  await expect(footer).toContainText("Equipe Seven");
  const options = page.getByText("Mais opções", { exact: true });
  const signaturePicker = page.getByLabel("Inserir assinatura");
  const priority = page.getByLabel("Prioridade", { exact: true });
  const schedule = page.getByRole("button", { name: "Programar", exact: true, includeHidden: true });
  const merge = page.getByRole("button", { name: "Mala direta", exact: true, includeHidden: true });
  await expect(signaturePicker).toBeHidden();
  await expect(priority).toBeHidden();
  await expect(schedule).toBeHidden();
  await expect(merge).toBeHidden();
  await expect(page.getByText("Recibo leitura", { exact: true })).toBeHidden();
  await options.click();
  await expect(signaturePicker).toBeVisible();
  await expect(priority).toBeVisible();
  await expect(schedule).toBeVisible();
  await expect(merge).toBeVisible();
  await expect(page.getByText("Recibo leitura", { exact: true })).toBeVisible();
  await page.getByText("Formatação", { exact: true }).click();
  await expect(toolbar).toBeVisible();
  await page.getByText("Formatação", { exact: true }).click();
  await options.click();
  await expect(toolbar).toBeHidden();
  await expect(signaturePicker).toBeHidden();
  const payload = await send(page);
  expect(payload.bodyText).toMatch(/Ola, Bom dia\s+Mensagem com acentuação\.\s+Atenciosamente,/);
  expect(payload.bodyHtml.match(/data-seven-signature=/g)).toHaveLength(1);
  expect(errors).toEqual([]);
});
