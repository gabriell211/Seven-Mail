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
  await expect(editor).toHaveValue("Bom dia");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("X");
  await expect(editor).toHaveValue("BXom dia");
  await page.keyboard.press("Backspace");
  await expect(editor).toHaveValue("Bom dia");
  await page.keyboard.press("End");
  await page.keyboard.insertText(", João!");
  await expect(editor).toHaveValue("Bom dia, João!");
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
  await expect(editor).not.toHaveValue(/Equipe Seven/);
  await page.keyboard.type("Primeira linha");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Segunda linha");
  await page.keyboard.insertText(" — ação");
  await expect(editor).toHaveValue(/Primeira linha\s+Segunda linha — ação/);
  await expect(editor).toBeFocused();
  await expect(footer).toContainText("Equipe Seven");
  await expect(editor).not.toHaveValue(/Equipe Seven/);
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
  await expect.poll(() => editor.inputValue()).toContain("Ola, Bom dia");
  await expect.poll(() => editor.inputValue()).toContain("Mensagem com acentuação.");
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

test("CC and CCO are optional and populated copy recipients cannot become hidden", async ({ page }) => {
  await openComposer(page, true);
  const cc = page.getByPlaceholder("copia@dominio.com");
  const bcc = page.getByPlaceholder("copia.oculta@dominio.com");
  const ccToggle = page.getByLabel("Mostrar CC", { exact: true });
  const bccToggle = page.getByLabel("Mostrar CCO", { exact: true });
  const options = page.getByText("Mais opções", { exact: true });
  await expect(page.locator(".recipient-toggles")).toHaveCount(0);
  await expect(cc).toHaveCount(0);
  await expect(bcc).toHaveCount(0);
  await expect(ccToggle).toBeHidden();
  await expect(bccToggle).toBeHidden();
  await options.click();
  await ccToggle.check();
  await bccToggle.check();
  await expect(cc).toBeVisible();
  await expect(bcc).toBeVisible();
  await cc.fill("copy@example.test");
  await bcc.fill("blind@example.test");
  await expect(ccToggle).toBeDisabled();
  await expect(bccToggle).toBeDisabled();
  await options.click();
  await expect(cc).toBeVisible();
  await expect(bcc).toBeVisible();
  await expect(cc).toHaveValue("copy@example.test");
  await expect(bcc).toHaveValue("blind@example.test");
  await cc.clear();
  await bcc.clear();
  await options.click();
  await ccToggle.uncheck();
  await bccToggle.uncheck();
  await expect(cc).toHaveCount(0);
  await expect(bcc).toHaveCount(0);
});

test("complete sentence keeps every typed character across autosave and parent refresh with image signature", async ({ page }) => {
  await page.setViewportSize({ width: 870, height: 768 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/browser/composer.html?signature-image&parent-refresh");
  const editor = page.getByRole("textbox", { name: "Corpo da mensagem" });
  await expect(editor).toBeFocused();
  const signature = page.getByLabel("Assinatura e histórico da mensagem");
  await expect(signature.getByRole("img", { name: "Assinatura de teste" })).toBeVisible();
  await editor.click({ position: { x: 26, y: 19 } });
  const first = "Bom dia, segue o relatorio completo para sua analise.";
  const second = " Agradeco a atencao e fico a disposicao.";
  let typed = "";
  async function typeAndVerify(sentence) {
    for (const char of sentence) {
      await page.keyboard.type(char, { delay: 45 });
      typed += char;
      const actual = await editor.evaluate(node => node.value.replace(/\u00a0/g, " ").trimEnd());
      expect(actual, "Text after typing " + JSON.stringify(typed)).toBe(typed.trimEnd());
      await expect(editor).toBeFocused();
      expect(await editor.evaluate(node => [node.selectionStart, node.selectionEnd])).toEqual([typed.length, typed.length]);
    }
  }
  await typeAndVerify(first);
  await expect.poll(() => page.evaluate(() => window.composerTest.drafts.at(-1)?.payload.bodyText)).toBe(first + "\n\nAtenciosamente,\nEquipe Seven");
  await expect(editor).toBeFocused();
  await typeAndVerify(second);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("Confirmação com acentuação: João, você está bem?");
  await expect.poll(() => editor.inputValue()).toContain(first + second);
  await expect.poll(() => editor.inputValue()).toContain("Confirmação com acentuação: João, você está bem?");
  await expect(editor).toBeFocused();
  const payload = await send(page);
  expect(payload.bodyText).toContain(first + second);
  expect(payload.bodyText).toContain("Confirmação com acentuação: João, você está bem?");
  expect(payload.bodyText.match(/Equipe Seven/g)).toHaveLength(1);
  expect(payload.bodyHtml.match(/data-seven-signature=/g)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("approved AI draft opens with complete text and accepts continued manual typing", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/tests/browser/composer.html?ai-draft&signature-image");
  const question = page.getByRole("textbox", { name: "Pergunte ao Gemini" });
  await expect(question).toBeEnabled();
  await question.fill("Escreva um e-mail confirmando a revisão do relatório.");
  await page.getByRole("button", { name: "Enviar pergunta" }).click();
  const approve = page.getByRole("button", { name: "Abrir rascunho" });
  await expect(approve).toBeVisible();
  expect(await page.evaluate(() => window.composerTest.queued.length)).toBe(0);
  page.once("dialog", dialog => dialog.accept());
  await approve.click();
  const editor = page.getByRole("textbox", { name: "Corpo da mensagem" });
  const generated = "Bom dia, o relatório foi revisado.\nAguardamos sua confirmação.";
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(generated);
  const footer = page.getByLabel("Assinatura e histórico da mensagem");
  await expect(footer.getByRole("img", { name: "Assinatura de teste" })).toBeVisible();
  await expect(page.getByPlaceholder("destinatario@dominio.com")).toHaveValue("recipient@example.test");
  await expect(page.getByPlaceholder("Assunto", { exact: true })).toHaveValue("Resposta gerada");
  await editor.press("Control+End");
  await page.keyboard.press("Enter");
  const manual = "Obrigado pelo retorno. Fico a disposicao.";
  await page.keyboard.type(manual, { delay: 30 });
  await expect.poll(() => editor.inputValue()).toContain(manual);
  await expect.poll(() => editor.inputValue()).toContain("Aguardamos sua confirmação.");
  await expect(editor).toBeFocused();
  const payload = await send(page);
  expect(payload.bodyText).toContain(generated);
  expect(payload.bodyText).toContain(manual);
  expect(payload.bodyText.match(/Equipe Seven/g)).toHaveLength(1);
  expect(payload.bodyHtml.match(/data-seven-signature=/g)).toHaveLength(1);
  expect(errors).toEqual([]);
});


test("native manual input preserves lowercase oi, caret and exact draft across repeated rerenders", async ({ page }) => {
  await page.goto("/tests/browser/composer.html?signature-image&parent-refresh");
  const editor = page.getByRole("textbox", { name: "Corpo da mensagem" });
  await expect(editor).toBeFocused();
  expect(await editor.evaluate(node => node.tagName)).toBe("TEXTAREA");
  await page.keyboard.type("o");
  await expect(editor).toHaveValue("o");
  expect(await editor.evaluate(node => node.selectionStart)).toBe(1);
  await page.waitForTimeout(600);
  await page.keyboard.type("i");
  await expect(editor).toHaveValue("oi");
  expect(await editor.evaluate(node => node.selectionStart)).toBe(2);
  await page.keyboard.type(", tudo bem?", { delay: 60 });
  await expect(editor).toHaveValue("oi, tudo bem?");
  await editor.press("Home");
  await editor.press("ArrowRight");
  await page.keyboard.type("X");
  await expect(editor).toHaveValue("oXi, tudo bem?");
  expect(await editor.evaluate(node => node.selectionStart)).toBe(2);
  await page.keyboard.press("Backspace");
  await expect(editor).toHaveValue("oi, tudo bem?");
  await editor.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("João & <teste>");
  await expect(editor).toHaveValue("oi, tudo bem?\nJoão & <teste>");
  const payload = await send(page);
  expect(payload.bodyText).toContain("oi, tudo bem?\nJoão & <teste>");
  expect(payload.bodyHtml).toContain("João &amp; &lt;teste&gt;");
  expect(payload.bodyHtml.match(/data-seven-signature=/g)).toHaveLength(1);
});

test("explicit rich formatting preserves selected text and further native rich input", async ({ page }) => {
  const { editor, errors } = await openComposer(page, true);
  await page.keyboard.type("Bom dia");
  await editor.press("Control+A");
  await page.getByText("Mais opções", { exact: true }).click();
  await page.getByText("Formatação", { exact: true }).click();
  await page.getByRole("button", { name: "Negrito", exact: true }).click();
  await expect(editor).toHaveAttribute("contenteditable", "true");
  await expect(editor).toHaveText("Bom dia");
  const content = await editor.evaluate(node => node.innerHTML);
  expect(content).toMatch(/<(b|strong)>Bom dia<\/(b|strong)>|font-weight:\s*(bold|700)/i);
  // A normal input event in the rich host must not cause programmatic HTML writes.
  await editor.evaluate(node => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    window.richEditorWrites = 0;
    Object.defineProperty(node, "innerHTML", {
      get() { return descriptor.get.call(this); },
      set(value) { window.richEditorWrites += 1; descriptor.set.call(this, value); },
    });
  });
  await editor.press("End");
  await page.keyboard.type("!");
  await expect(editor).toHaveText("Bom dia!");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.richEditorWrites)).toBe(0);
  const payload = await send(page);
  expect(payload.bodyText).toContain("Bom dia!");
  expect(payload.bodyHtml).toMatch(/<(b|strong)>|font-weight:/i);
  expect(errors).toEqual([]);
});
