import { isTauri } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

let reported = false;
let recoveryObserver: MutationObserver | undefined;

function isMainWindow() {
  return isTauri() && getCurrentWindow().label === "main";
}

/** Sends a UI-only notification. It never changes storage or lock state. */
export function revealNativeStartup(recovery = false) {
  if (reported || !isMainWindow()) return;
  reported = true;
  recoveryObserver?.disconnect();
  const immediate = recovery || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  void emit(immediate ? "seven-mail:startup-ui-reveal" : "seven-mail:startup-ui-ready").catch(() => {
    // The native watchdog reveals the window if the WebView bridge is unavailable.
  });
}

// The independent bootstrap also sees a native startup recovery screen that never mounts App.
if (isMainWindow()) {
  const root = document.getElementById("root");
  if (root) {
    const check = () => {
      if (root.querySelector('main.startup-recovery[role="alert"]')) revealNativeStartup(true);
    };
    recoveryObserver = new MutationObserver(check);
    recoveryObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
    check();
  }
}
