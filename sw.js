// sw.js — Service Worker for Nexeria V3
const CACHE_NAME = 'nexeria-v4';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/style.css',
  '/js/app.js',
  '/js/db.js',
  '/js/supabaseClient.js',
  '/js/sync.js',
  '/js/shareCard.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/favicon-32.png',
  '/icons/logo-full.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        ASSETS_TO_CACHE.map((url) => cache.add(url).catch(() => console.log(`Failed to cache ${url}`)))
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((names) => Promise.all(names.map((name) => name !== CACHE_NAME && caches.delete(name))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((response) => {
        if (!response || response.status !== 200) return response;
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        return response;
      })
      .catch(() => caches.match(e.request).then((cached) => cached || new Response('Offline', { status: 503 })))
  );
});

self.addEventListener('push', (e) => {
  const data = e.data ? e.data.json() : {};
  const options = {
    body: data.body || 'Time to revise! Keep your memory strong.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: 'revision-vault',
  };
  e.waitUntil(self.registration.showNotification('Nexeria', options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll().then((c) => (c.length > 0 ? c[0].focus() : clients.openWindow('/'))));
});
