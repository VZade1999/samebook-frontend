import api from "@/api/axios";

/** Set while this browser gets phone notifications (Chat & Meetings, modules/connect/push.ts). */
export const PUSH_ON_KEY = "samebook-push-on";

/**
 * Signing out: this browser stops getting phone notifications. The server
 * forgets it now (if it answers quickly), and the browser's sign-up is
 * cancelled, so any later push to it is refused and dropped.
 */
export async function stopPushHere(): Promise<void> {
  try {
    localStorage.removeItem(PUSH_ON_KEY);
  } catch {
    // storage blocked
  }
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    await Promise.race([api.post("/connect/push/remove", { endpoint: sub.endpoint }).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
    await sub.unsubscribe();
  } catch {
    // nothing to stop
  }
}
