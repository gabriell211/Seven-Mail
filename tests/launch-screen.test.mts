import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL("../"+path, import.meta.url), "utf8");

test("native startup uses the approved 480×300 popup and keeps main hidden", async () => {
  const config = JSON.parse(await read("src-tauri/tauri.conf.json"));
  const [splash, main] = config.app.windows;
  assert.equal(splash.label, "splash");
  assert.equal(splash.url, "splash.html");
  assert.deepEqual([splash.width, splash.height], [480, 300]);
  assert.equal(splash.center, true);
  assert.equal(splash.resizable, false);
  assert.equal(splash.skipTaskbar, true);
  assert.equal(splash.visible, true);
  assert.equal(main.label, "main");
  assert.equal(main.visible, false);
});

test("splash uses an isolated local animated logo, without loading the mail application", async () => {
  const [html, svg, css, capability] = await Promise.all([
    read("public/splash.html"), read("public/startup-logo.svg"), read("public/splash.css"),
    read("src-tauri/capabilities/default.json"),
  ]);
  assert.match(html, /src="\.\/startup-logo\.svg"/);
  assert.doesNotMatch(html, /<script|https?:\/\//i);
  assert.match(svg, /logo-seven-stroke/);
  assert.match(svg, /stroke-dashoffset:1/);
  assert.match(svg, /prefers-reduced-motion/);
  assert.match(html, /media="\(prefers-reduced-motion: reduce\)" srcset="\.\/seven-mail-logo\.svg"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(html + css, /orbit|spinner|track/);
  assert.ok(!JSON.parse(capability).windows.includes("splash"));
});

test("one persistent internal fallback spans lock verification and workspace readiness", async () => {
  const app = await read("src/App.tsx");
  assert.equal([...app.matchAll(/<LaunchScreen\b/g)].length, 1);
  assert.match(app, /<LaunchScreen ready=\{locked === false && workspaceReady\} compact=\{compactLaunch\}/);
  assert.match(app, /locked === true \|\| \(locked === false && workspaceReady\)\) revealNativeStartup\(\)/);
  assert.match(app, /onBootReady\(bootReady\)/);
});

test("window handoff does not touch mail readiness and recovery UI bypasses animation", async () => {
  const [native, client, index, lib] = await Promise.all([
    read("src-tauri/src/startup_window.rs"), read("src/lib/native-startup-window.ts"),
    read("index.html"), read("src-tauri/src/lib.rs"),
  ]);
  assert.match(native, /if let Err\(error\) = main\.show\(\)/);
  assert.ok(native.indexOf("main.show()") < native.indexOf("splash.destroy()"));
  assert.match(native, /WATCHDOG: Duration = Duration::from_secs\(15\)/);
  assert.match(native, /revealed\.load\(Ordering::Acquire\)/);
  assert.doesNotMatch(native, /mark_ready|AppPaths|invoke_handler/);
  assert.match(client, /main\.startup-recovery\[role="alert"\]/);
  assert.match(client, /getCurrentWindow\(\)\.label === "main"/);
  assert.match(index, /native-startup-window\.ts/);
  assert.match(lib, /\.plugin\(startup_window::init\(\)\)/);
  assert.equal([...lib.matchAll(/startup_window::focus_active\(app\)/g)].length, 2);
});
