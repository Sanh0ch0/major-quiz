// 앱 화면은 새 버전 우선, 문제 파일(?v= 붙은 암호화 데이터)은 한 번 받으면 기기에 저장해 두고 재사용
const SHELL = "mq-shell-v25", DATA = "mq-data-v2";
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then(c => c.addAll(["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/icon-512.png", "icons/icon-maskable-512.png"]).catch(() => {}))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== DATA).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.origin === location.origin && u.pathname.includes("/data/") && u.searchParams.has("v")) {
    e.respondWith(caches.open(DATA).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (u.origin === location.origin || u.host.endsWith("fonts.gstatic.com") || u.host.endsWith("fonts.googleapis.com") || u.host === "cdn.jsdelivr.net") {
    const same = u.origin === location.origin;
    e.respondWith(fetch(same ? new Request(e.request.url, { cache: "no-cache", credentials: "same-origin" }) : e.request).then(r => {
      if (r.ok) { const cp = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request).then(h => h || Response.error())));
  }
});
// 푸시 알림: GitHub Actions(.github/workflows/push.yml)가 보낸 메시지를 표시하고, 누르면 앱을 열어요
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "🍊 Tangerine", {
    body: d.body || "오늘 할 것을 시작해 볼까요?", icon: "icons/icon-192.png?v=6", badge: "icons/icon-192.png?v=6",
    tag: d.tag || "mq", renotify: true, data: { url: d.url || "./" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    for (const w of ws) { if (w.url.startsWith(self.registration.scope)) return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
