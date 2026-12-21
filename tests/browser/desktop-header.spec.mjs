import {test, expect} from "@playwright/test";

test("desktop command header keeps one account switcher, real menus and collapsible ribbon", async ({page})=>{
  await page.goto("/");
  await expect(page.locator(".launch-screen")).toHaveCount(0);
  const header=page.locator(".desktop-header");
  await expect(header).toBeVisible();
  await expect(page.locator(".nav-rail .rail-brand")).toHaveCount(0);
  await expect(header.locator(".rail-account-trigger")).toHaveCount(1);
  const menu=header.getByRole("navigation",{name:"Menu de comandos"});
  await menu.getByRole("button",{name:"Exibir",exact:true}).click();
  await menu.getByRole("button",{name:"Recolher faixa de ferramentas"}).click();
  await expect(page.locator(".mail-ribbon")).toBeHidden();
  await menu.getByRole("button",{name:"Exibir",exact:true}).click();
  await menu.getByRole("button",{name:"Mostrar faixa de ferramentas"}).click();
  await expect(page.locator(".mail-ribbon")).toBeVisible();
  await menu.getByRole("button",{name:"Enviar/Receber",exact:true}).click();
  await expect(menu.getByRole("button",{name:"Enviar/receber todas as contas"})).toBeDisabled();
  await page.keyboard.press("Escape");
  await menu.getByRole("button",{name:"Ajuda",exact:true}).click();
  await expect(page.locator(".settings-page-heading h2")).toHaveText("Sobre");
  await menu.getByRole("button",{name:"Página Inicial",exact:true}).click();
  await expect(page.locator(".mail-ribbon")).toBeVisible();
  await header.locator(".rail-account-trigger").click();
  await expect(header.getByRole("region",{name:"Contas de e-mail"})).toBeVisible();
});

test("compact header fits 640-pixel client area in dark mode with search and native actions accessible", async ({page})=>{
  await page.setViewportSize({width:640,height:420});
  await page.addInitScript(()=>localStorage.setItem("seven-mail:settings",JSON.stringify({theme:"dark",uiScale:1.2,fontSize:"large"})));
  await page.goto("/");
  await expect(page.locator(".launch-screen")).toHaveCount(0);
  const header=page.locator(".desktop-header");
  const search=header.getByLabel("Pesquisar em todo o Seven Mail",{exact:true});
  await expect(search).toBeVisible();
  const theme=header.getByRole("button",{name:"Alternar tema escuro"});
  if(await theme.getAttribute("aria-pressed")!=="true") await theme.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await search.fill("teste");
  await expect(header.locator(".global-search-popover")).toBeVisible();
  await header.getByRole("button",{name:"Exibir",exact:true}).click();
  await expect(header.locator(".global-search-popover")).toHaveCount(0);
  const box=await header.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(641);
  const panel=await header.getByRole("group",{name:"Exibir"}).boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x+panel.width).toBeLessThanOrEqual(641);
});
