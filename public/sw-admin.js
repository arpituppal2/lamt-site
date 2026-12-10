const ADMIN_CACHE = "lamt-admin-v2";
const ADMIN_SHELL = ["/admin", "/manifest-admin.webmanifest", "/icon-192.png", "/favicon-32.png", "/admin-icon-192.png", "/admin-icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(ADMIN_CACHE).then((cache) => cache.addAll(ADMIN_SHELL).catch(() => {})),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("lamt-admin-") && k !== ADMIN_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache authenticated admin API endpoints or live session responses.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/session") ||
    url.pathname.startsWith("/login") ||
    url.pathname.startsWith("/logout") ||
    url.pathname.startsWith("/chats") ||
    url.pathname.startsWith("/subscribers") ||
    url.pathname.startsWith("/users") ||
    url.pathname.startsWith("/schedule") ||
    url.pathname.startsWith("/announcements") ||
    url.pathname.startsWith("/settings") ||
    url.pathname.startsWith("/site-config") ||
    url.pathname.startsWith("/push")
  ) {
    event.respondWith(fetch(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/admin")),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request)),
  );
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "LAMT Ops Alert",
    body: "New staff notification.",
    url: "/admin?tab=livechat",
    tag: "lamt-ops",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/favicon-32.png",
      tag: payload.tag || "lamt-ops",
      renotify: true,
      data: { url: payload.url || "/admin" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/admin";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/admin") && "focus" in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});
