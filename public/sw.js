// SameBook's service worker: shows phone notifications (Web Push) when
// SameBook is closed, and opens the right chat or meeting when one is tapped.
// It doesn't cache anything (the app always loads fresh).

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { title: "SameBook", body: e.data ? e.data.text() : "" };
  }
  const call = d.kind === "call" || d.kind === "group-call";
  e.waitUntil(
    self.registration.showNotification(d.title || "SameBook", {
      body: d.body || "",
      tag: d.tag || undefined,
      // A newer message in the same chat replaces the old one, and still buzzes.
      renotify: !!d.tag,
      requireInteraction: !!d.sticky,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      vibrate: call ? [400, 200, 400, 200, 400] : [120],
      data: { url: d.url || "/app" },
      timestamp: Date.now(),
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/app", self.location.origin).href;
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (app) {
        // SameBook is already open: bring it forward and go there without reloading.
        await app.focus();
        app.postMessage({ t: "samebook-open", url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
