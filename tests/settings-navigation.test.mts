import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeAccent,accentHex,accentTokens,ACCENT_PRESETS,accentSelectionMode} from "../src/lib/accent-theme.ts";
test("accent color is bounded and uses safe valid CSS values",()=>{
 assert.deepEqual(normalizeAccent({hue:999,saturation:-1,lightness:NaN}),{hue:360,saturation:0,lightness:60});
 assert.equal(accentHex({hue:0,saturation:100,lightness:50}),"#ff0000");
 for(const {hue} of ACCENT_PRESETS)for(const lightness of [0,50,100])for(const token of Object.values(accentTokens({hue,saturation:100,lightness})))assert.match(token,/^#[0-9a-f]{6}$/);
});
test("settings categories preserve existing panels and appearance is color based",()=>{
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 const ui=readFileSync(new URL("../src/components/SettingsNavigation.tsx",import.meta.url),"utf8");
 for(const name of ["AccountsPanel","ProfilesPanel","SignaturesPanel","SmimePanel","CorporatePoliciesPanel","ComposerAssetsPanel","ExtensionsPanel","CloudPanel","SettingsAbout"])assert.ok(app.includes("<"+name));
 assert.ok(ui.includes("Personalização de cores"));assert.ok(ui.includes("Pré-visualização"));assert.ok(ui.includes("seven-mail:display-info"));assert.ok(!ui.includes("set(\"theme\""));
});

test("approved appearance reference has aligned panels and a single custom hue control",()=>{
 const ui=readFileSync(new URL("../src/components/SettingsNavigation.tsx",import.meta.url),"utf8");
 const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
 assert.ok(ui.includes('name="eyedropper"'));
 assert.ok(ui.includes('hueRef.current?.focus()'));
 assert.equal((ui.match(/className="hue-slider"/g)||[]).length,1);
 assert.ok(ui.includes("Personalização de cor"));
 assert.ok(css.includes('grid-template-areas:"colors preview" "controls display"'));
 assert.ok(css.includes("clamp(220px,21%,330px)"));
});

test("custom mode is explicit, survives equal preset hues and supports legacy saved colors",()=>{
 assert.equal(accentSelectionMode(undefined,undefined),"preset");
 for(const {hue} of ACCENT_PRESETS){
  const color={hue,saturation:70,lightness:60};
  assert.equal(accentSelectionMode(color,"custom"),"custom");
  assert.equal(accentSelectionMode(color,"preset"),"preset");
 }
 assert.equal(accentSelectionMode({hue:41},"preset"),"custom");
 assert.equal(accentSelectionMode({hue:41},undefined),"custom");
});
test("rainbow slider is mounted only in custom mode; brightness and saturation stay available",()=>{
 const ui=readFileSync(new URL("../src/components/SettingsNavigation.tsx",import.meta.url),"utf8");
 assert.ok(ui.includes('{custom&&<label>Ajuste da cor (personalizada)'));
 assert.ok(ui.includes('accentSelectionMode:"custom"'));
 assert.ok(ui.includes('accentSelectionMode:"preset"'));
 assert.ok(ui.includes('aria-expanded={custom} onClick={chooseCustom}'));
 assert.ok(ui.includes('["saturation","Intensidade da cor"],["lightness","Brilho do destaque"]'));
});

test("app accent is applied globally, including the startup and lock screen decoration",()=>{
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 const main=readFileSync(new URL("../src/main.tsx",import.meta.url),"utf8");
 const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
 assert.ok(app.includes("applyAccent(settings.accentColor)"));
 assert.ok(main.includes("applyAccent(savedAccent())"));
 for(const {hue} of ACCENT_PRESETS)assert.notEqual(accentTokens({hue,saturation:70,lightness:60}).selected,accentTokens({hue:(hue+60)%360,saturation:70,lightness:60}).selected);
 assert.equal(new Set(ACCENT_PRESETS.map(({hue})=>accentTokens({hue,saturation:70,lightness:60}).action)).size,ACCENT_PRESETS.length);
 for(const fixed of ["rgba(111,96,244,.14)","rgba(103,87,230,.2)","rgba(103,87,230,.16)","rgba(55,45,115,.1)","rgba(55,45,115,.07)","rgba(110,82,255,.12)","rgba(115,87,255,.16)","rgba(104,77,255,.15)","rgba(113,83,255,.16)","background:linear-gradient(145deg,#ece9ff,#d9d4ff);color:#6254d9","background:#302c50;color:#c6beff"])assert.ok(!css.includes(fixed),fixed);
});

test("About tab exposes developer contact and Seven Desk without replacing update actions",()=>{
 const nav=readFileSync(new URL("../src/components/SettingsNavigation.tsx",import.meta.url),"utf8");
 const about=readFileSync(new URL("../src/components/SettingsAbout.tsx",import.meta.url),"utf8");
 assert.ok(nav.includes('["about","Sobre","info"'));
 for(const value of ["Gabriel Barcelos","barcelosgabriel211@gmail.com","https://seven-desk.com","Conheça o novo acesso remoto","Verificar atualizações","Notas da versão"])assert.ok(about.includes(value),value);
 assert.ok(about.includes('openExternalLink(SEVEN_DESK_URL)'));
 assert.ok(about.includes('openExternalLink(`mailto:${DEVELOPER_EMAIL}`)'));
});
