import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {desktopLayout,logicalSize} from "../src/lib/desktop-layout.ts";
test("Windows DPI is converted once at 100, 125, 150 and 200 percent",()=>{
 for(const scaleFactor of [1,1.25,1.5,2]){
  const logical={width:1280,height:720};
  const client={width:logical.width*scaleFactor,height:logical.height*scaleFactor};
  assert.deepEqual(logicalSize(client,scaleFactor),logical);
  assert.deepEqual(desktopLayout(logical,1,{client,scaleFactor}),{...logical,mode:"wide",short:false});
 }
});
test("small windows and accessibility zoom select a compact or stacked layout",()=>{
 assert.equal(desktopLayout({width:1366,height:768},1.2).mode,"compact");
 assert.equal(desktopLayout({width:800,height:600},1).mode,"narrow");
 assert.equal(desktopLayout({width:800,height:600},1).short,true);
 assert.equal(desktopLayout({width:1400,height:900},1,{client:{width:1200,height:900},scaleFactor:1.5}).mode,"narrow");
 assert.equal(desktopLayout({width:800,height:600},NaN,{client:{width:0,height:0},scaleFactor:0}).width,800);
});
test("native monitor events and startup work-area fitting are wired to the responsive layout",()=>{
 const native=readFileSync(new URL("../src/lib/desktop-layout-native.ts",import.meta.url),"utf8");
 const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
 const config=JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json",import.meta.url),"utf8"));
 for(const method of ["innerSize","scaleFactor","onResized","onScaleChanged","onMoved"])assert.ok(native.includes(method+"("));
 const main=config.app.windows.find((window: { label?: string })=>window.label==="main");
 assert.ok(main,"The primary window must be explicitly labeled main");
 assert.equal(main.preventOverflow,true);
 assert.ok(main.minWidth<980);
 assert.match(css,/html,body,#root\{[^}]*min-width:0/);
 assert.ok(css.includes('data-desktop-layout="narrow"'));
});
