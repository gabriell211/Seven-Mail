import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("every frontend bridge command is registered by Tauri", async () => {
  const [bridge, rust, main] = await Promise.all([
    readFile(new URL("../src/lib/bridge.ts", import.meta.url), "utf8"),
    readFile(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8"),
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
  ]);

  const bridgeCommands = new Set(
    [...bridge.matchAll(/command(?:<[^>]+>)?\(\s*["']([^"']+)["']/g)].map((match) => match[1]),
  );

  const handler = rust.match(/\.invoke_handler\(\s*\{\s*let handler[^=]*=\s*(?:Box::new\()?tauri::generate_handler!\[([\s\S]*?)\]/);
  assert.ok(handler, "Tauri invoke_handler registration block was not found");

  const registered = new Set(
    handler[1]
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  );

  assert.ok(registered.has("startup_status"), "Startup recovery status must be registered");
  assert.match(main, /invoke(?:<[^>]+>)?\(\s*["\x27]startup_status["\x27]/);
  assert.match(rust, /if\s+!startup_diagnostics::is_ready\(\)\s*&&\s*invoke\.message\.command\(\)\s*!=\s*"startup_status"\s*\{[\s\S]*?invoke\.resolver\.reject\([\s\S]*?return true;\s*\}\s*handler\(invoke\)/, "Startup guard must reject all other commands until ready");

  const missing = [...bridgeCommands].filter((name) => !registered.has(name)).sort();
  assert.deepEqual(missing, [], `Frontend invokes unregistered Tauri commands: ${missing.join(", ")}`);
});
