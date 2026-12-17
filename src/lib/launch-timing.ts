// Preserve a short brand reveal on fast starts; never time-limit actual loading.
export const LAUNCH_REVEAL_MS = 480;
export const LAUNCH_EXIT_MS = 240;

export function getLaunchTiming(elapsedMs: number, skipMotion: boolean) {
  if (skipMotion) return { waitMs: 0, exitMs: 0 };
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return { waitMs: Math.max(0, LAUNCH_REVEAL_MS - elapsed), exitMs: LAUNCH_EXIT_MS };
}
