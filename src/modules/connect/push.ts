import { useSyncExternalStore } from "react";
import { PUSH_ON_KEY } from "@/session/stopPush";
import { pushApi } from "./api";

/**
 * Phone notifications when SameBook is closed (Web Push, public/sw.js).
 *  - ok: this browser can do it
 *  - install-first: iPhone / iPad — only from the home-screen app (Share → Add to Home Screen)
 *  - unsupported: this browser can't
 */
export type PushSupport = "ok" | "install-first" | "unsupported";

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true;

export const pushSupport = (): PushSupport => {
  if (typeof window === "undefined" || typeof navigator === "undefined") return "unsupported";
  const can = "serviceWorker" in navigator && !!(window as any).PushManager && typeof Notification !== "undefined";
  if (can) return "ok";
  return isApple() && !installed() ? "install-first" : "unsupported";
};

// ── "is it on here?" (shared with the pages) ──

const ears = new Set<() => void>();
const tell = () => ears.forEach((fn) => fn());
const readOn = () => {
  try {
    return localStorage.getItem(PUSH_ON_KEY) === "1";
  } catch {
    return false;
  }
};
let onHere = typeof window !== "undefined" ? readOn() : false;
const setOnHere = (on: boolean) => {
  onHere = on;
  try {
    if (on) localStorage.setItem(PUSH_ON_KEY, "1");
    else localStorage.removeItem(PUSH_ON_KEY);
  } catch {
    // storage blocked
  }
  tell();
};

/** Notifications are on for this browser: the open page's own pop-ups step aside (no doubles). */
export const pushOnHere = () => onHere;

export const usePushOnHere = () =>
  useSyncExternalStore(
    (fn) => {
      ears.add(fn);
      return () => {
        ears.delete(fn);
      };
    },
    () => onHere,
  );

// ── turning it on and off ──

const keyBytes = (b64: string) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

/** How long to wait for the browser's push service when turning on. */
const SUBSCRIBE_TIMEOUT_MS = 30_000;

let registering: Promise<ServiceWorkerRegistration> | null = null;
/** The service worker (registered once). */
export const serviceWorker = (): Promise<ServiceWorkerRegistration> =>
  (registering ||= navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready));

/** Must be called straight from a tap / click (browsers only ask then). */
export async function turnOnPush(): Promise<void> {
  if (pushSupport() !== "ok") throw new Error("This browser can't show notifications when SameBook is closed");
  // Ask first, before anything else is awaited (Safari only asks from a tap).
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked for SameBook. Allow them in this browser's site settings, then try again."
        : "Notifications weren't allowed",
    );
  }
  const status = await pushApi.status();
  if (!status.enabled || !status.key) throw new Error("Phone notifications aren't set up on the server yet");
  const key = keyBytes(status.key);
  const reg = await serviceWorker();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => undefined);
    sub = null;
  }
  // The browser asks its push service (Google, Apple, Mozilla); it can stall.
  sub ||= await Promise.race([
    reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch((e: any) => {
      // Private / incognito windows never get push.
      if (e?.name === "NotAllowedError" || /permission denied/i.test(String(e?.message))) {
        throw new Error("Notifications aren't allowed in this window. In a private (incognito) window they never are: open SameBook in a normal window.");
      }
      throw e;
    }),
    new Promise<never>((_, fail) =>
      window.setTimeout(() => fail(new Error("This browser's notification service didn't answer. Check the internet connection and try again.")), SUBSCRIBE_TIMEOUT_MS),
    ),
  ]);
  await pushApi.on(sub.toJSON());
  setOnHere(true);
}

export async function turnOffPush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await pushApi.off({ endpoint: sub.endpoint }).catch(() => undefined);
      await sub.unsubscribe().catch(() => undefined);
    }
  } finally {
    setOnHere(false);
  }
}

/**
 * When SameBook opens: if this browser has notifications on, tell the server
 * again (it may be someone else signed in now, or the browser renewed its
 * address); if they were switched off in the browser, notice that.
 */
export async function refreshPush(): Promise<void> {
  if (pushSupport() !== "ok") return setOnHere(false);
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub || Notification.permission !== "granted") return setOnHere(false);
    reg?.update().catch(() => undefined); // pick up a newer sw.js
    await pushApi.on(sub.toJSON());
    setOnHere(true);
  } catch {
    // offline or the server said no: try again next time
  }
}

/** Tapping a notification while SameBook is open: the service worker asks the page to go there. */
export const onNotificationTap = (go: (path: string) => void) => {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return () => undefined;
  const fn = (e: MessageEvent) => {
    if (e.data?.t !== "samebook-open" || typeof e.data.url !== "string") return;
    const u = new URL(e.data.url, window.location.origin);
    if (u.origin === window.location.origin) go(u.pathname + u.search);
  };
  navigator.serviceWorker.addEventListener("message", fn);
  return () => navigator.serviceWorker.removeEventListener("message", fn);
};
