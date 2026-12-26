const VERSION = "passalis-v31";
const SHELL = ["/", "/style.css", "/app.js", "/vendor/qrcode.js", "/vendor/jsqr.js", "/lib/opfs.js", "/lib/opfs-worker.js", "/lib/drops.js", "/lib/native.js", "/lib/secretqr.js", "/lib/smsg.js", "/lib/saves.js", "/lib/vault.js", "/lib/code.js", "/v.js", "/m", "/m.js", "/s", "/s.js", "/msg.css", "/logo.svg", "/favicon.svg", "/manifest.webmanifest", "/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== "passalis-share").map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // Fichiers partagés depuis le menu Partager (Android)
  if (e.request.method === "POST" && url.pathname === "/share-target") {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const cache = await caches.open("passalis-share");
        let i = 0;
        const text = [form.get("title"), form.get("text"), form.get("url")].filter((x) => typeof x === "string" && x).join("\n");
        if (text) await cache.put(`/shared/${Date.now()}-t`, new Response(text, { headers: { "x-kind": "text" } }));
        for (const f of form.getAll("files")) {
          if (!(f instanceof File) || !f.size) continue;
          await cache.put(`/shared/${Date.now()}-${i++}`, new Response(f, { headers: { "content-type": f.type || "application/octet-stream", "x-name": encodeURIComponent(f.name) } }));
        }
      } catch {}
      return Response.redirect("/?shared=1", 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/") || url.pathname.endsWith(".apk") || url.pathname.startsWith("/d/")) return;
  // Réseau d'abord (toujours à jour), cache en secours hors ligne
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match("/")))
  );
});

// Clic sur une notification : ramener l'appli au premier plan
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow("/"))));
});
