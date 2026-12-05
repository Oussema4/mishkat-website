/*
 * Service worker of the driver app (/driver). It caches nothing (orders and customer details must never be
 * stored on the phone): every request goes to the network as usual. It shows a clear message instead of
 * the browser's error page when the phone has no internet, and the order notifications sent by the shop
 * (src/server/push.ts): a tap opens the list.
 */
const OFFLINE_PAGE = `<!doctype html><html lang="ar-TN" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ما فماش انترنت</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0b;color:#f5f1e8;
font-family:system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:20px;padding:12px 28px;
border:0;border-radius:999px;background:#d4a843;color:#0b0b0b;font-size:16px;font-weight:700}</style></head>
<body><div><h1 style="font-size:22px">ما فماش انترنت</h1><p>ثبّت في الكونكسيون متاعك وعاود جرّب.</p>
<button onclick="location.reload()">عاود جرّب</button></div></body></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () => new Response(OFFLINE_PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }),
    ),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "موزّع مشكاة", {
      body: data.body || "",
      icon: "/images/app/driver-192.png",
      badge: "/images/app/driver-192.png",
      tag: data.tag,
      renotify: Boolean(data.tag),
      lang: "ar",
      dir: "rtl",
      data: { url: data.url || "/driver" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/driver", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // The app already open: bring it forward on a fresh list.
      for (const w of windows) {
        if (w.url.startsWith(self.location.origin + "/driver")) return w.navigate(url).then((c) => (c || w).focus());
      }
      return self.clients.openWindow(url);
    }),
  );
});
