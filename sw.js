// Service worker : garde l'application (fichiers et Leaflet) pour l'ouvrir sans réseau.
// Augmenter VERSION à chaque publication pour forcer la mise à jour.
const VERSION = 'cap-ouest-v3.05';
const SHELL = [
  './',
  'index.html',
  'guide.html',
  'conditions.html',
  'confidentialite.html',
  'premiers-pas.html',
  'css/app.css',
  'js/main.js',
  'js/data.js',
  'js/geo.js',
  'js/routing.js',
  'js/stations.js',
  'js/overpass.js',
  'js/pois.js',
  'js/history.js',
  'js/places.js',
  'js/days.js',
  'js/catchup.js',
  'js/ioverlander.js',
  'js/chains.js',
  'chaines.json',
  'js/camps.js',
  'js/favs.js',
  'js/lieux.js',
  'js/voix.js',
  'eccc-villes.json',
  'carburant-prix.json',
  'campings.json',
  'fsa-ca.json',
  'js/coe.js',
  'js/resv.js', 'js/notes.js', 'js/nights.js',
  'coe.json',
  'js/bcrec.js',
  'js/meteo.js',
  'js/outils.js',
  'bcrec.json',
  'js/clearances.js',
  'js/trail.js',
  'js/night.js',
  'js/fuel.js',
  'js/kv.js',
  'js/store.js',
  'js/sync.js',
  'js/config.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdn.jsdelivr.net/npm/leaflet-rotate@0.2.8/dist/leaflet-rotate.js',
];

self.addEventListener('install', e => {
  // v2.43 : { cache: 'reload' } : prendre les fichiers sur le serveur, pas une copie récente du navigateur
  // (sinon une nouvelle version peut garder un ancien fichier JS pendant ~10 min après la publication)
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Fichiers de l'application : réseau d'abord (pour avoir la dernière version), cache si hors ligne.
// Tuiles de carte et calculs de trajet : jamais mis en cache ici.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const isShell = url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com' || url.hostname === 'cdn.jsdelivr.net';
  if (e.request.method !== 'GET' || !isShell) return;
  // Fichiers de l'application : toujours revalidés auprès du serveur, pour ne jamais mélanger
  // une ancienne et une nouvelle version des modules (le cache HTTP de GitHub Pages dure 10 min)
  const req = url.origin === location.origin ? new Request(e.request, { cache: 'no-cache' }) : e.request;
  e.respondWith(
    fetch(req)
      .then(res => {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
