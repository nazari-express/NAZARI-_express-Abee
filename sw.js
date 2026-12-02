/* Nazari Express — service worker.
   Un service worker par site (l'application client et l'application équipe ont chacune le leur).
   L'application s'ouvre vite, même avec un réseau lent ou coupé.
   Les appels à la base de données (autre domaine) ne passent JAMAIS par ce cache.
   Il ne sert que ses propres fichiers (liste ci-dessous) : une page ou un fichier d'un autre site, même sous la même adresse,
   va toujours au réseau.
   BUILD est recalculé automatiquement : toute modification d'un fichier change cette ligne,
   donc le navigateur installe la nouvelle version tout seul. */
'use strict';

const BUILD = '9dfe5050c6';
const PREFIX = 'nz-static-';
const CACHE = PREFIX + BUILD;
const TITLE = 'Nazari Express';
const CORE = ["app.css", "boot.js", "chat.js", "core.js", "index.html", "kit.js", "manifest.webmanifest", "map.js", "places.js", "push.js", "shared.js", "simple.css", "simple.js", "sites.js", "taxi.css", "taxi.js", "track.js", "ui.js", "views-a.js"];      // indispensables : si l'un manque, l'installation échoue (l'ancienne version reste en place)
const EXTRA = ["badge-96.png", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "icon.svg", "logo-nazari.webp"];    // images : au mieux
const SCOPE = self.registration.scope;
const HOME = new URL('./', SCOPE).pathname;
const SHELL = 'index.html';
const OWN = new Set(CORE.concat(EXTRA).map((u) => new URL(u, SCOPE).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(CORE.map(async (u) => {
      const res = await fetch(new Request(u, { cache: 'reload' }));
      if (!res.ok) throw new Error(u + ' : ' + res.status);
      await cache.put(u, res);
    }));
    await Promise.all(EXTRA.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'reload' }));
        if (res.ok) await cache.put(u, res);
      } catch (e) { /* ignore */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* ---------- alertes sur le téléphone (Web Push) : l'application peut être fermée ---------- */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) {
    try { d = { body: event.data.text() }; } catch (e2) { d = {}; }
  }
  const title = String(d.title || TITLE).slice(0, 80);
  const tag = typeof d.tag === 'string' && d.tag ? d.tag.slice(0, 60) : undefined;
  event.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || '').slice(0, 240),
    icon: 'icon-192.png',
    badge: 'badge-96.png',
    lang: 'fr',
    tag,
    renotify: !!tag,
    data: { url: typeof d.url === 'string' ? d.url : '#/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '#/';
  const hash = /^#\/[\w\-./]*$/.test(raw) ? raw : '#/';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // une fenêtre de CE site (sa page d'accueil), jamais celle d'un autre site
    const mine = list.find((c) => { const p = new URL(c.url).pathname; return c.url.startsWith(SCOPE) && (p === HOME || p === HOME + SHELL); });
    if (mine) {
      try { await mine.focus(); } catch (e) { /* ignore */ }
      mine.postMessage({ type: 'nz-open', url: hash });
      return;
    }
    await self.clients.openWindow(SCOPE + hash);
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // base de données, WhatsApp… : jamais interceptés

  if (req.mode === 'navigate') {
    // seulement la page d'accueil de CE site (les autres adresses vont au réseau)
    if (url.pathname !== HOME && url.pathname !== HOME + SHELL) return;
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(SHELL)) || fetch(req);
    })());
    return;
  }

  if (!OWN.has(url.pathname)) return;                // pas un fichier de ce site : réseau
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (e) {
      return Response.error();
    }
  })());
});
