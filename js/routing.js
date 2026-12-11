// Calcul des tronçons routiers, un tronçon par paire d'étapes.
// - Sans clé : OSRM public (vraies routes, profil auto, aucune restriction VR)
// - Avec clé OpenRouteService : profil poids lourd avec hauteur, longueur, largeur et poids
// Les tronçons calculés sont gardés en cache sur l'appareil (polyligne encodée, compacte),
// donc seuls les tronçons touchés par une modification sont recalculés.

import { loadCache, saveCache } from './kv.js';
import { hav, decodePolyline, decodePolyline3, encodePolyline } from './geo.js';

const CACHE_KEY = 'capouest.routes.v1';
const CACHE_MAX = 400;
const ROAD_FACTOR = 1.2;

export const PROVIDER_LABEL = {
  ors: 'OpenRouteService · poids lourd',
  'ors-car': 'OpenRouteService · auto (zone fermée aux poids lourds, VR permis)',
  osrm: 'OSRM · profil auto (sans restrictions VR)',
  estimate: 'estimation à vol d\'oiseau × 1,2',
  ferry: 'traversier',
};

let cache = {};
// Chargé depuis IndexedDB (kv.js) : attendre « ready » avant d'utiliser le cache
export const ready = loadCache(CACHE_KEY).then(c => { cache = { ...c, ...cache }; });

function persist() {
  const keys = Object.keys(cache);
  for (let i = 0; i < keys.length - CACHE_MAX; i++) delete cache[keys[i]];
  saveCache(CACHE_KEY, cache);
}

// v2.50 : relais CapRoute (Cloudflare Worker, relais/worker.js) : un compte connecté a le calcul poids lourd
// sans clé personnelle ; la clé de CapRoute reste secrète dans le relais. Jeton Supabase fourni par main.js.
export const RELAY_URL = 'https://route.caprouterv.com/';
let relayToken = async () => '';
export const setRelayToken = fn => { relayToken = fn; };
export const providerOf = opts => opts.orsKey || opts.relay ? 'ors' : 'osrm';
// 🛣️ « Route directe » (extra.direct de l'étape d'arrivée, v1.55) : ce tronçon est calculé avec OSRM même si une clé ORS
// est saisie, quand le profil poids lourds d'ORS fait un détour absurde (ex. pont tournant de Reedsport sur la 101, 14′ 6″).
// Les ponts et passages bas restent vérifiés sur le tracé (clearances.js).
export const legOpts = (b, opts) => b?.extra?.direct && (opts.orsKey || opts.relay) ? { ...opts, orsKey: '', relay: false } : opts;

const r5 = p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
function keyFor(a, b, opts) {
  const p = providerOf(opts);
  const v = p === 'ors' ? '|' + Object.values(opts.vehicle).join(',') : '';
  // v2.40 : « |hz » = calcul avec propane (tunnels interdits évités) ; les anciens tronçons ORS sont recalculés
  return `${p}|${r5(a)}|${r5(b)}${v}|hz3${p === 'ors' && opts.avoidTolls ? '|nt' : ''}`;
}

// v2.00 : 💲 tronçons à péage d'un trajet : [{ km, c: [[lat, lng], …] }] (points allégés)
function tollSeg(coords) {
  let km = 0;
  for (let i = 1; i < coords.length; i++) km += hav({ lat: coords[i - 1][0], lng: coords[i - 1][1] }, { lat: coords[i][0], lng: coords[i][1] });
  const step = Math.max(1, Math.ceil(coords.length / 60));
  const c = coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map(([la, ln]) => [+la.toFixed(5), +ln.toFixed(5)]);
  return { km: +km.toFixed(1), c };
}

// v2.49 : ⛰ pentes raides d'après l'altitude des points ORS (modèle de terrain, estimation)
// v2.56 : réglage revu sur de vraies routes (A20, Beauce, Appalaches = 0 ; Vail Pass, Coquihalla, Kootenay Pass = trouvées) :
// profil aux 100 m lissé (médiane sur 500 m : enlève les creux sous les ponts), pente sur 1 km ;
// une côte commence à ≥ GRADE_MIN et continue tant que la pente reste ≥ 4 % dans le même sens ;
// gardée si ≥ 1,5 km, moyenne ≥ 5 % et dénivelé ≥ 100 m.
// → [{ km (début, depuis le départ du tronçon), len, pct (moyenne, + montée / − descente), max, drop (m), c }]
export const GRADE_MIN = 0.06;
export const GRADE_V = 3;   // v2.79 : 3 = traversiers (waytype) séparés des péages   // version du calcul : les tronçons en cache d'une autre version sont recalculés
const G_KEEP = 0.04, G_AVG = 0.05, G_LEN = 1.5, G_DROP = 100;
export function gradeSegs(c3) {
  if (c3.length < 3) return [];
  const d = [0];
  for (let i = 1; i < c3.length; i++) d.push(d[i - 1] + hav({ lat: c3[i - 1][0], lng: c3[i - 1][1] }, { lat: c3[i][0], lng: c3[i][1] }));
  const S = 0.1, W = 10, n = Math.floor(d[d.length - 1] / S) + 1, raw = [], idx = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const x = k * S;
    while (j < d.length - 2 && d[j + 1] < x) j++;
    const t = d[j + 1] > d[j] ? Math.min(1, Math.max(0, (x - d[j]) / (d[j + 1] - d[j]))) : 0;
    raw.push(c3[j][2] + t * (c3[j + 1][2] - c3[j][2])); idx.push(j);
  }
  const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const e = raw.map((_, k) => med(raw.slice(Math.max(0, k - 2), k + 3)));
  const g = e.map((v, k) => k + W < n ? (e[k + W] - v) / (W * S * 1000) : 0);
  const out = [];
  for (let k = 0; k < n; ) {
    if (Math.abs(g[k]) < GRADE_MIN) { k++; continue; }
    const sg = Math.sign(g[k]);
    let a = k, m = k, max = 0;
    while (a > 0 && g[a - 1] * sg >= G_KEEP) a--;
    while (m < n && g[m] * sg >= G_KEEP) { max = Math.max(max, Math.abs(g[m])); m++; }
    const end = Math.min(n - 1, m - 1 + W), len = (end - a) * S, drop = e[end] - e[a], pct = drop / (len * 1000);
    if (len >= G_LEN && Math.abs(pct) >= G_AVG && Math.abs(drop) >= G_DROP) {
      const pts = c3.slice(idx[a], idx[end] + 2), step = Math.max(1, Math.ceil(pts.length / 40));
      out.push({ km: +(a * S).toFixed(1), len: +len.toFixed(1), pct: +(pct * 100).toFixed(1), max: +(max * 100 * sg).toFixed(1), drop: Math.round(drop),
        c: pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([la, ln]) => [+la.toFixed(5), +ln.toFixed(5)]) });
    }
    k = end + 1;
  }
  return out;
}

// Le tracé part bien de a et arrive bien à b (à 5 km près : rattachement à la route la plus proche)
const ENDS_KM = 5;
const endsOk = (coords, a, b) => coords.length > 1
  && hav({ lat: coords[0][0], lng: coords[0][1] }, a) < ENDS_KM
  && hav({ lat: coords[coords.length - 1][0], lng: coords[coords.length - 1][1] }, b) < ENDS_KM;

export function estimate(a, b) {
  return { coords: [[a.lat, a.lng], [b.lat, b.lng]], km: hav(a, b) * ROAD_FACTOR, h: null, provider: 'estimate' };
}

// Tronçon en traversier : ligne droite, sans distance routière (ni carburant)
export const ferryLeg = (a, b) => ({ coords: [[a.lat, a.lng], [b.lat, b.lng]], km: 0, h: 1.6, provider: 'ferry' });

// Traversier avec quais connus (extra.ferryFrom / extra.ferryTo = { name, lat, lng }) :
// route jusqu'au quai de départ, traversée, puis route du quai d'arrivée jusqu'à l'étape.
const FERRY_H = 1.6;
export const FERRY_PORTS = {
  tsa: { name: 'Tsawwassen', lat: 49.00794, lng: -123.12909 },
  swa: { name: 'Swartz Bay (Victoria)', lat: 48.68654, lng: -123.41052 },
  hsb: { name: 'Horseshoe Bay', lat: 49.36856, lng: -123.2759 },
  dep: { name: 'Departure Bay (Nanaimo)', lat: 49.1913, lng: -123.95379 },
  duk: { name: 'Duke Point (Nanaimo)', lat: 49.15666, lng: -123.89101 },
};
export const FERRY_ROUTES = [['tsa', 'swa'], ['swa', 'tsa'], ['hsb', 'dep'], ['dep', 'hsb'], ['tsa', 'duk'], ['duk', 'tsa']];
const AUTO_MAX_KM = 250;   // quai choisi automatiquement seulement s'il est à moins de 250 km (vol d'oiseau) des étapes
// Quais [départ, arrivée] du tronçon a → b : ceux choisis dans la fiche, sinon la traversée connue
// qui fait le moins de route ; null = traversier en ligne droite (aucune traversée connue près d'ici)
export function ferryTerminals(b, a) {
  if (!b.extra?.ferry) return null;
  const f = b.extra.ferryFrom, t = b.extra.ferryTo;
  if (Number.isFinite(f?.lat) && Number.isFinite(t?.lat)) return [f, t];
  if (!a) return null;
  let best = null, bestKm = Infinity;
  for (const [x, y] of FERRY_ROUTES) {
    const px = FERRY_PORTS[x], py = FERRY_PORTS[y], d1 = hav(a, px), d2 = hav(py, b);
    if (d1 < AUTO_MAX_KM && d2 < AUTO_MAX_KM && d1 + d2 < bestKm) { bestKm = d1 + d2; best = [px, py]; }
  }
  return best;
}
function composeFerry(r1, f, t, r2) {
  const cross = { coords: [[f.lat, f.lng], [t.lat, t.lng]], provider: 'ferry' };
  return {
    coords: [...r1.coords, ...cross.coords, ...r2.coords],
    km: r1.km + r2.km,
    h: r1.h == null || r2.h == null ? null : r1.h + FERRY_H + r2.h,
    provider: r1.provider === r2.provider ? r1.provider : r1.provider === 'estimate' ? r1.provider : r2.provider,
    ferry: true, ferryFrom: f.name, ferryTo: t.name,
    parts: [r1, cross, r2],
    tolls: r1.tolls && r2.tolls ? [...r1.tolls, ...r2.tolls] : (r1.tolls === undefined || r2.tolls === undefined ? undefined : null),
    grades: r1.grades && r2.grades ? [...r1.grades, ...r2.grades] : (r1.grades === undefined || r2.grades === undefined ? undefined : null),
    ferries: [...(r1.ferries || []), ...(r2.ferries || [])],
    ...(r1.pending || r2.pending ? { pending: true } : {}),
  };
}

// Synchrone : le tronçon en cache, sinon une estimation marquée « pending »
export function cachedOrEstimate(a, b, opts) {
  opts = legOpts(b, opts);
  const ft = ferryTerminals(b, a);
  if (ft) return composeFerry(roadCachedOrEstimate(a, ft[0], opts), ft[0], ft[1], roadCachedOrEstimate(ft[1], b, opts));
  if (b.extra?.ferry) return ferryLeg(a, b);
  return roadCachedOrEstimate(a, b, opts);
}

// v3.04 : tracés déjà décodés gardés : le même tableau de points est rendu à chaque recalcul, donc la carte,
// les stations et les campings voient que ces tronçons n'ont pas changé (avant : tout était refait)
const decoded = new Map();
function coordsOf(k, poly) {
  const d = decoded.get(k);
  if (d && d.poly === poly) return d.coords;
  const coords = decodePolyline(poly);
  decoded.set(k, { poly, coords });
  return coords;
}

function roadCachedOrEstimate(a, b, opts) {
  const k = keyFor(a, b, opts), c = cache[k];
  if (c) {
    const coords = coordsOf(k, c.poly);
    if (endsOk(coords, a, b)) return { coords, km: c.km, h: c.h, provider: c.provider, tolls: (c.gv === GRADE_V || !/^ors/.test(c.provider) ? c.tolls : undefined) ?? (/^ors/.test(c.provider) ? undefined : null), ferries: c.ferries || [], grades: (c.gv === GRADE_V ? c.grades : undefined) ?? (/^ors/.test(c.provider) ? undefined : null) };
    delete cache[k];   // tracé qui ne va pas jusqu'aux étapes : à recalculer
  }
  return { ...estimate(a, b), pending: true };
}

// OSRM public : ni péages (pas de classes « toll ») ni exclusion → tolls: null (inconnu)
async function osrm(a, b, via = []) {
  const url = `https://router.project-osrm.org/route/v1/driving/${[a, ...via, b].map(p => `${p.lng},${p.lat}`).join(';')}?overview=full&geometries=polyline`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`OSRM HTTP ${r.status}`);
  const j = await r.json();
  if (j.code !== 'Ok') throw new Error(`OSRM ${j.code}`);
  const rt = j.routes[0];
  // v2.42 : même sans clé ORS, contourner les tunnels interdits au propane
  if (!via.length) {
    const hit = PROPANE_ZONES.find(z => !inBox(a, z.box) && !inBox(b, z.box) && crosses(decodePolyline(rt.geometry), z.box));
    if (hit) return osrm(a, b, [hit.via]);
  }
  return { poly: rt.geometry, km: rt.distance / 1000, h: rt.duration / 3600, tolls: null };
}

// v2.42 : tunnels interdits au propane (VR) : zone [sud, nord, ouest, est] + point de passage pour contourner.
// (v2.41 envoyait des « avoid_polygons », mais ORS refuse alors les tronçons longs → repli OSRM par le tunnel.)
// Si le tracé ORS traverse une zone, il est recalculé en passant par le point de contournement (A-30, Rive-Sud).
const A30 = { lat: 45.35, lng: -73.73 };
const PROPANE_ZONES = [
  { box: [45.5826, 45.5853, -73.5040, -73.4950], via: A30 },   // Pont-tunnel Louis-Hippolyte-La Fontaine (A-25)
  { box: [45.4950, 45.5150, -73.5680, -73.5520], via: A30 },   // Tunnels Ville-Marie et Viger (A-720 / R-136)
];
const inBox = (p, [s, n, w, e]) => p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;
// Le tracé n'a souvent aucun point DANS le tunnel (segment droit d'un bout à l'autre) : tester les segments
function crosses(coords, box) {
  const [s, n, w, e] = box;
  for (let i = 1; i < coords.length; i++) {
    const [la1, lo1] = coords[i - 1], [la2, lo2] = coords[i];
    if (Math.max(la1, la2) < s || Math.min(la1, la2) > n || Math.max(lo1, lo2) < w || Math.min(lo1, lo2) > e) continue;
    for (let t = 0; t <= 1; t += 0.02) if (inBox({ lat: la1 + (la2 - la1) * t, lng: lo1 + (lo2 - lo1) * t }, box)) return true;
  }
  return false;
}

async function ors(a, b, opts, profile = 'driving-hgv', via = []) {
  const v = opts.vehicle;
  const body = { coordinates: [a, ...via, b].map(p => [p.lng, p.lat]), extra_info: ['tollways', 'waytype'], elevation: true };   // v2.79 : waytype 9 = traversier
  if (profile === 'driving-hgv') {
    body.options = {
      vehicle_type: 'hgv',
    };
    // v1.98 : seules les dimensions inscrites (> 0) sont envoyées
    const rs = Object.fromEntries([['height', v.heightM], ['length', v.lengthM], ['width', v.widthM], ['weight', v.weightT]].filter(([, x]) => x > 0));
    // v2.40 : un VR transporte du propane → éviter les routes interdites aux matières dangereuses
    // (OpenStreetMap hazmat=no : tunnels Louis-Hippolyte-La Fontaine, Ville-Marie, Viger, plusieurs tunnels US…)
    rs.hazmat = true;
    body.options.profile_params = { restrictions: rs };
  }
  if (opts.avoidTolls) body.options = { ...(body.options || {}), avoid_features: ['tollways'] };
  const viaRelay = !opts.orsKey && opts.relay;
  const r = await fetch(viaRelay ? RELAY_URL + profile : `https://api.heigit.org/openrouteservice/v2/directions/${profile}/json`, {
    method: 'POST',
    headers: { 'Authorization': viaRelay ? 'Bearer ' + (await relayToken()) : opts.orsKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    let msg = `ORS HTTP ${r.status}`;
    try { msg += ' · ' + ((await r.json()).error?.message || ''); } catch {}
    const err = new Error(msg);
    err.unroutable = /routable point/i.test(msg);
    throw err;
  }
  const rt = (await r.json()).routes[0];
  // v2.00 : extras.tollways.values = [[début, fin, 1 si péage], …] (indices des points du tracé)
  // v2.49 : géométrie avec altitude → pentes ; on garde une polyligne 2D dans le cache (comme avant)
  let c3 = decodePolyline3(rt.geometry);
  const ok3 = c3.length > 1 && hav({ lat: c3[0][0], lng: c3[0][1] }, [a, ...via][0]) < 20;
  if (!ok3) c3 = decodePolyline(rt.geometry).map(([la, ln]) => [la, ln, 0]);
  const coords = c3.map(([la, ln]) => [la, ln]), poly = ok3 ? encodePolyline(coords) : rt.geometry;
  // v2.42 : tracé qui passe dans un tunnel interdit au propane → recalcul par le point de contournement
  if (profile === 'driving-hgv' && !via.length) {
    const hit = PROPANE_ZONES.find(z => !inBox(a, z.box) && !inBox(b, z.box) && crosses(coords, z.box));
    if (hit) return ors(a, b, opts, profile, [hit.via]);
  }
  // v2.79 : OpenStreetMap marque souvent les traversiers « toll=yes » (ex. Marine Atlantic, North Sydney → Port aux Basques) :
  // les bouts de type traversier (waytype 9) sont retirés des péages et rendus à part (leg.ferries)
  const fr = (rt.extras?.waytype?.values || []).filter(v => v[2] === 9);
  const onFerry = (i0, i1) => fr.reduce((n, [f0, f1]) => n + Math.max(0, Math.min(i1, f1) - Math.max(i0, f0)), 0);   // segments communs
  const tolls = (rt.extras?.tollways?.values || []).filter(v => v[2] === 1)
    .filter(([i0, i1]) => onFerry(i0, i1) * 2 < Math.max(1, i1 - i0))   // surtout sur l'eau → traversier, pas péage
    .map(([i0, i1]) => tollSeg(coords.slice(i0, i1 + 1))).filter(t => t.km >= 0.3);
  const ferries = fr.map(([i0, i1]) => tollSeg(coords.slice(i0, i1 + 1))).filter(t => t.km >= 1);
  return { poly, km: rt.summary.distance / 1000, h: rt.summary.duration / 3600, tolls, ferries, grades: ok3 ? gradeSegs(c3) : null };
}

// ORS (API publique) ne cherche une route qu'à 350 m autour d'un point. Si une étape est plus loin
// (au milieu d'un parc, par exemple), on la rattache d'abord à la route la plus proche avec OSRM.
export async function nearestRoad(p) {
  const r = await fetch(`https://router.project-osrm.org/nearest/v1/driving/${p.lng},${p.lat}?number=1`);
  const j = await r.json();
  if (j.code !== 'Ok') return p;
  const [lng, lat] = j.waypoints[0].location;
  return { lat, lng };
}

// Si le point reste hors du réseau poids lourd (ex. routes de Yellowstone, interdites aux camions
// commerciaux mais permises aux VR), on calcule ce tronçon avec le profil auto et on le signale.
async function orsWithSnap(a, b, opts) {
  try {
    return await ors(a, b, opts);
  } catch (e) {
    if (!e.unroutable) throw e;
  }
  const [sa, sb] = [await nearestRoad(a), await nearestRoad(b)];
  try {
    return await ors(sa, sb, opts);
  } catch (e) {
    if (!e.unroutable) throw e;
  }
  try {
    return { ...(await ors(sa, sb, opts, 'driving-car')), provider: 'ors-car' };
  } catch (e) {
    if (!e.unroutable) throw e;
  }
  // Étape loin de toute route connue d'ORS (ex. en plein désert) : OSRM rattache le point à la route la plus proche
  return { ...(await osrm(a, b)), provider: 'osrm' };
}

// Calcule les tronçons absents du cache, un à la fois (le serveur OSRM public demande ~1 requête/s).
// onLeg(i, leg) est appelé pour chaque tronçon i (de steps[i] à steps[i+1]).
// v1.85 : dernier refus d'ORS (clé invalide, quota…) ; main.js l'affiche puis le remet à ''
export let lastOrsError = '';
export const clearOrsError = () => { lastOrsError = ''; };

// isStale() permet d'abandonner si l'itinéraire a changé entre-temps.
export async function fetchMissing(steps, opts, { onLeg, onError, isStale }) {
  const p = providerOf(opts);
  const pause = () => new Promise(r => setTimeout(r, p === 'osrm' ? 1000 : 1600));
  // Calcule et met en cache un tronçon routier a → b ; false s'il était déjà en cache
  async function road(a, b, o) {
    const k = keyFor(a, b, o), p = providerOf(o);
    // v1.85 : un tracé de secours (OSRM après un refus d'ORS) est recalculé avec ORS après une heure
    // v2.00 : un tracé gardé avant les péages (sans « tolls ») est recalculé une fois
    // v2.49 : un tracé ORS sans « grades » (pentes) est recalculé une fois ; v2.56 : aussi si le calcul des pentes a changé (gv)
    if (cache[k] && (('tolls' in cache[k] && cache[k].gv === GRADE_V) || !/^ors/.test(cache[k].provider)) && !(cache[k].fb && Date.now() - cache[k].fb > 3600e3)) return false;
    let res, fb = 0;
    if (p === 'ors') {
      try { res = await orsWithSnap(a, b, o); }
      catch (e) {
        // v1.85 : clé refusée, quota dépassé, serveur ORS en panne… → tracé OSRM plutôt que des pointillés
        if (e.unroutable) throw e;
        lastOrsError = e.message || String(e);
        res = { ...(await osrm(a, b)), provider: 'osrm' }; fb = Date.now();
      }
    } else res = await osrm(a, b);
    // Tracé ORS qui n'arrive pas à l'étape : refaire avec OSRM
    if (!endsOk(decodePolyline(res.poly), a, b) && p === 'ors') res = { ...(await osrm(a, b)), provider: 'osrm' };
    if (!endsOk(decodePolyline(res.poly), a, b)) throw new Error('Tracé qui n’arrive pas à l’étape');
    cache[k] = { poly: res.poly, km: res.km, h: res.h, provider: res.provider || p, tolls: res.tolls ?? null, ferries: res.ferries || [], grades: res.grades ?? null, gv: GRADE_V, ...(fb ? { fb } : {}) };
    persist();
    return true;
  }
  for (let i = 1; i < steps.length; i++) {
    if (isStale()) return;
    const a = steps[i - 1], b = steps[i], ft = ferryTerminals(b, a);
    if (b.extra?.ferry && !ft) continue;   // traversier sans quais : pas de calcul routier
    const pairs = ft ? [[a, ft[0]], [ft[1], b]] : [[a, b]];
    try {
      let fetched = false;
      for (const [x, y] of pairs) {
        if (await road(x, y, legOpts(b, opts))) { fetched = true; if (isStale()) return; await pause(); }
      }
      if (fetched) onLeg(i - 1, cachedOrEstimate(a, b, opts));
    } catch (e) {
      onError?.(i - 1, e);
      // OSRM public : ~1 requête/s ; ORS gratuit : 40 calculs/min (le repli « rattacher à la route » en coûte plus)
      await pause();
    }
  }
}

// Chemin ponctuel (ex. retour au trajet après un détour), sans cache
export async function routeOnce(a, b, opts) {
  const p = providerOf(opts);
  const res = p === 'ors' ? await orsWithSnap(a, b, opts) : await osrm(a, b);
  return { coords: decodePolyline(res.poly), km: res.km, h: res.h, provider: res.provider || p };
}

// Vérifie une clé ORS sur un court trajet (Lévis → Québec)
export async function testOrs(orsKey, vehicle, relay = false) {
  const res = await ors({ lat: 46.80, lng: -71.18 }, { lat: 46.81, lng: -71.21 }, { orsKey, vehicle, relay });
  return res.km;
}

export function clearRouteCache() {
  cache = {};
  persist();
}
