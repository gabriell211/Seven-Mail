import { isTauri } from "@tauri-apps/api/core";
import "./LaunchScreen.css";

/** Internal fallback; desktop startup animation is displayed once in the native splash window. */
export function LaunchScreen({ ready, compact = false }: { ready: boolean; compact?: boolean }) {
  if (ready) return null;
  const staticLogo = compact || isTauri();
  return (
    <div className={`launch-screen${compact ? " launch-screen--compact" : ""}`} role="status" aria-live="polite">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/seven-mail-logo.svg" />
        <img src={staticLogo ? "/seven-mail-logo.svg" : "/startup-logo.svg"} alt="" draggable={false} />
      </picture>
      <strong>Seven Mail</strong>
      <span>Iniciando…</span>
    </div>
  );
}
