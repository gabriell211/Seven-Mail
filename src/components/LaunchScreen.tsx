import { useEffect, useRef, useState } from "react";
import { getLaunchTiming } from "../lib/launch-timing";
import "./LaunchScreen.css";

type LaunchPhase = "loading" | "leaving" | "dismissed";

export function LaunchScreen({ ready, compact = false }: { ready: boolean; compact?: boolean }) {
  const [phase, setPhase] = useState<LaunchPhase>("loading");
  const [startedAt] = useState(() => performance.now());
  const finished = useRef(false);

  useEffect(() => {
    if (finished.current) return;
    if (!ready) {
      setPhase("loading");
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { waitMs, exitMs } = getLaunchTiming(performance.now() - startedAt, reducedMotion || compact);
    const dismiss = () => {
      finished.current = true;
      setPhase("dismissed");
    };

    if (exitMs === 0) {
      dismiss();
      return;
    }

    let exitTimer: number | undefined;
    const leave = () => {
      setPhase("leaving");
      exitTimer = window.setTimeout(dismiss, exitMs);
    };
    const waitTimer = window.setTimeout(leave, waitMs);

    return () => {
      window.clearTimeout(waitTimer);
      if (exitTimer !== undefined) window.clearTimeout(exitTimer);
    };
  }, [ready, compact, startedAt]);

  if (phase === "dismissed") return null;
  const leaving = phase === "leaving";

  return (
    <div
      className={`launch-screen${compact ? " launch-screen--compact" : ""}`}
      data-phase={phase}
      role="status"
      aria-live="polite"
      aria-hidden={leaving || undefined}
    >
      <div className="launch-screen__content">
        <div className="launch-screen__mark" aria-hidden="true">
          <span className="launch-screen__orbit" />
          <span className="launch-screen__plate">
            <img src="/seven-mail-logo.svg" alt="" draggable={false} />
          </span>
        </div>
        <div className="launch-screen__copy">
          <strong>Seven Mail</strong>
          <span>{ready ? "Pronto para começar" : "Iniciando…"}</span>
        </div>
        <div className="launch-screen__track" aria-hidden="true">
          <span className="launch-screen__indicator" />
        </div>
      </div>
    </div>
  );
}
