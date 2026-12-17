import test from "node:test";
import assert from "node:assert/strict";
import { getLaunchTiming, LAUNCH_REVEAL_MS, LAUNCH_EXIT_MS } from "../src/lib/launch-timing.ts";
import { readFile } from "node:fs/promises";

test("fast startup has a brief reveal and fast exit", () => {
  assert.deepEqual(getLaunchTiming(140, false), { waitMs: LAUNCH_REVEAL_MS - 140, exitMs: LAUNCH_EXIT_MS });
  assert.ok(LAUNCH_REVEAL_MS + LAUNCH_EXIT_MS <= 800);
});

test("slow startup exits without an additional reveal delay", () => {
  assert.deepEqual(getLaunchTiming(4500, false), { waitMs: 0, exitMs: LAUNCH_EXIT_MS });
});

test("reduced motion and secondary windows add no delay", () => {
  assert.deepEqual(getLaunchTiming(0, true), { waitMs: 0, exitMs: 0 });
  assert.deepEqual(getLaunchTiming(4500, true), { waitMs: 0, exitMs: 0 });
});

test("invalid clock values never schedule unbounded delays", () => {
  for (const elapsed of [-100, NaN, Infinity]) {
    assert.deepEqual(getLaunchTiming(elapsed, false), { waitMs: LAUNCH_REVEAL_MS, exitMs: LAUNCH_EXIT_MS });
  }
});

test("one persistent splash spans lock verification and workspace readiness", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.equal([...app.matchAll(/<LaunchScreen\b/g)].length, 1);
  assert.match(app, /<LaunchScreen ready=\{locked === false && workspaceReady\} compact=\{compactLaunch\}/);
  assert.match(app, /\{locked === false && <UnlockedApp onBootReady=\{setWorkspaceReady\}\/>\}/);
  assert.match(app, /onBootReady\(bootReady\)/);
});
