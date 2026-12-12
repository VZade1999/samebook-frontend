/**
 * Runs `refresh` every `everyMs` while SameBook is on screen, and once when
 * the page comes back (tab shown again or window focused), at most once per
 * `minGapMs`. A hidden tab asks the server nothing: every request can cost
 * one of the database's 500 new connections an hour.
 *
 * Returns a stop function (use it as a useEffect cleanup).
 */
export function pollWhileVisible(refresh: () => void, everyMs: number, minGapMs = 30_000): () => void {
  let last = -Infinity;
  const run = () => {
    if (document.hidden) return;
    const now = Date.now();
    if (now - last < minGapMs) return;
    last = now;
    refresh();
  };
  run();
  const timer = window.setInterval(run, everyMs);
  const onBack = () => run();
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onBack);
    window.removeEventListener("focus", onBack);
  };
}
