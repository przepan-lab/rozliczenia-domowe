'use strict';

const prefix = 'rozliczenia-domowe-shell-';
const cacheName = prefix + '29';
const pages = ['index.html','dom.html','czarnocin.html','ursus.html','pozyczki.html'];
const resources = [
  ...pages, 'reports.js','reports.css','jspdf.umd.min.js','report-font.js', 'manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png',
  'style.css','dashboard.css','deadlines.css','home-bills.css','install.js',
  'common.js','insights.js','recurring.js','model.js','history.js','months.js',
  'balances.js','dashboard.js','app.js','fund.js','ursus.js','pozyczki.js',
  'subkonto.js','deadlines.js','drive.js','archive.js'
];
const scope = self.registration.scope;
const allowed = new Set(resources.map(path => new URL(path,scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...allowed].map(url => new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

// Only public application files belong here. Keep month parameters in the browser URL.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  url.search = '';
  const key = url.href === scope ? new URL('index.html',scope).href : url.href;
  if (!allowed.has(key)) return;
  event.respondWith(loadResource(request,key));
});

async function loadResource(request,key) {
  let response;
  try {
    response = await fetch(request,{cache:'no-cache'});
  } catch (error) {
    const cached = await caches.match(key,{cacheName});
    if (cached) return cached;
    throw error;
  }
  if (response.ok && !response.redirected && response.status === 200) {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(key,response.clone());
    } catch {
      // A full cache must not prevent online use.
    }
  } else if (response.status >= 500) {
    return await caches.match(key,{cacheName}) || response;
  }
  return response;
}
