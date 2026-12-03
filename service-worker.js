/* Schreibbot PWA shell cache. The app still needs an internet connection for Supabase,
   external model/CDN downloads, and online multiplayer. */
const CACHE_NAME = 'schreibbot-shell-v165';
const SHELL_FILES = [
  './', './index.html', './manifest.webmanifest', './register-sw.js',
  './dub-together.js?v=145', './dub-together.css?v=140', './arcade-audio.js?v=165', './car-game.js?v=165', './tower-game.js?v=165',
  './car-tower-games.css?v=165', './handwriting-recognition.js', './handwriting-import.js',
  './worksheet-converter.js', './goodnotes-template.js', './icon-192.png',
  './icon-512.png', './apple-touch-icon.png', './tower-battlefield.webp?v=165', './favicon-32.png', './hill-rider-environment.webp', './hill-rider-dirt-texture.webp'
];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL_FILES.map(async file => {
      try { await cache.add(new Request(file, { cache: 'reload' })); }
      catch (error) { console.warn('PWA-Datei konnte nicht vorgeladen werden:', file, error); }
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('schreibbot-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put('./index.html', response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return (await caches.match('./index.html')) || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: false });
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch { return Response.error(); }
  })());
});
