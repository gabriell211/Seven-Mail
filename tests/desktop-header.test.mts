import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read=(path:string)=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const app=read("src/App.tsx");
const shell=app.slice(app.indexOf('<a className="skip-link"'),app.indexOf('<div className="content" role="region"'));
const menu=read("src/components/DesktopMenu.tsx");
const css=read("src/styles.css");

test("desktop shell has a single native window identity, not a duplicate rail logo",()=>{
  assert.doesNotMatch(shell,/rail-brand|<BrandLogo|<strong>Seven Mail/);
  assert.equal(shell.match(/<AccountSwitcher/g)?.length,1);
  const window=JSON.parse(read("src-tauri/tauri.conf.json")).app.windows.find((item:{label:string})=>item.label==="main");
  assert.ok(window);
  assert.notEqual(window.decorations,false);
  assert.equal(window.title,"Seven Mail");
  assert.match(shell,/<header className="topbar desktop-header"[\s\S]+<aside className="nav-rail"/);
});

test("header retains global search, account switcher, theme, lock and undo",()=>{
  for(const item of ["seven-mail-search-suggestions","setGlobalSearchOpen","saveCurrentSearch","<AccountSwitcher","toggleTheme","lockNativeApp","undoQueuedSend","gemini-trigger"]) assert.ok(shell.includes(item),item);
});

test("command menus use real handlers and ribbon collapse keeps content layout",()=>{
  for(const handler of ["onHome","onAddAccount","onOpenSettings","onSync(false)","onSync(true)","onToggleRibbon","onReadingPane(pane)"]) assert.ok(menu.includes(handler),handler);
  assert.match(menu,/onOpenSettings\("about"\)/);
  assert.match(shell,/onSync=\{all=>void syncNow\(all\)\}/);
  assert.match(css,/\.ribbon-collapsed \.mail-ribbon\{display:none\}/);
  assert.match(css,/\.ribbon-collapsed \.mail-workspace\{grid-template-rows:minmax\(0,1fr\)\}/);
  assert.match(css,/\.main\.gemini-open>\.content\{grid-column:1;grid-row:1/);
});
