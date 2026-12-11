// v3.03 : 🔊 guidage vocal du mode conduite (version 1).
// - Instructions virage par virage pour aller de la position actuelle à la prochaine étape :
//   ORS poids lourd en français (clé perso ou relais CapRoute), sinon OSRM (phrases faites ici).
// - Annonces : ~2 km / 500 m avant (autoroute) ou 800 m / 150 m (ville), puis au virage.
// - Hors du trajet de guidage (> 120 m pendant 3 positions) : nouveau calcul automatique (au plus 1 / minute).
// - Alertes VR (pont bas, pente raide, station facile) : main.js appelle say(clé, texte), une seule fois par clé.
// Voix du téléphone (speechSynthesis) : rien à installer ; iPhone exige un premier toucher (unlock()).

import { RELAY_URL } from './routing.js';
import { hav, decodePolyline } from './geo.js';

const KEY = 'capouest.voice';
export const voiceOn = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
export const voiceOk = () => 'speechSynthesis' in window;

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find(v => /^fr[-_]CA/i.test(v.lang)) || vs.find(v => /^fr/i.test(v.lang)) || null;
}
if (voiceOk()) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }

export function speak(text) {
  if (!voiceOk() || !voiceOn() || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice?.lang || 'fr-CA';
  if (voice) u.voice = voice;
  u.rate = 1;
  speechSynthesis.speak(u);
}
// Appelé dans un toucher (bouton ◎ ou 🔊) : débloque la voix sur iPhone / iPad
export function unlock(text) { if (voiceOk() && voiceOn()) { speechSynthesis.cancel(); speak(text || ' '); } }
export function setVoice(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
  if (!on && voiceOk()) speechSynthesis.cancel();
  else unlock('Guidage vocal activé.');
}

// Alertes : une seule fois par clé (remis à zéro à l'arrêt du mode conduite)
const said = new Set();
export function say(key, text) { if (said.has(key)) return; said.add(key); speak(text); }

// ---------- distances dites ----------
const num = x => String(x).replace('.', ',');
export function spokenDist(m) {
  if (m >= 950) { const km = m >= 9500 ? Math.round(m / 1000) : Math.round(m / 500) / 2; return `${num(km)} kilomètre${km >= 2 ? 's' : ''}`; }
  const r = m >= 300 ? Math.round(m / 100) * 100 : Math.max(50, Math.round(m / 50) * 50);
  return `${r} mètres`;
}
export const spokenFeet = h => { const inch = Math.round(h / 0.0254), ft = Math.floor(inch / 12), i = inch % 12; return `${ft} pieds${i ? ' ' + i : ''}`; };

// ---------- calcul du guidage ----------
// Tunnels interdits au propane (même liste que routing.js) : on force le passage par l'A-30
const A30 = { lat: 45.35, lng: -73.73 };
const PROPANE_ZONES = [[45.5826, 45.5853, -73.5040, -73.4950], [45.4950, 45.5150, -73.5680, -73.5520]];
const inBox = (la, ln, [s, n, w, e]) => la >= s && la <= n && ln >= w && ln <= e;
function crossesZone(coords) {
  return PROPANE_ZONES.some(z => coords.some((p, i) => {
    if (!i) return false;
    const [la1, lo1] = coords[i - 1], [la2, lo2] = p;
    if (Math.max(la1, la2) < z[0] || Math.min(la1, la2) > z[1] || Math.max(lo1, lo2) < z[2] || Math.min(lo1, lo2) > z[3]) return false;
    for (let t = 0; t <= 1; t += 0.05) if (inBox(la1 + (la2 - la1) * t, lo1 + (lo2 - lo1) * t, z)) return true;
    return false;
  }));
}

async function orsGuide(a, b, opts, getToken, via = []) {
  const v = opts.vehicle || {};
  const pts = [a, ...via, b];
  const body = { coordinates: pts.map(p => [p.lng, p.lat]), instructions: true, language: 'fr', units: 'm',
    radiuses: pts.map((_, i) => i === pts.length - 1 ? -1 : 1500) };
  const rs = Object.fromEntries([['height', v.heightM], ['length', v.lengthM], ['width', v.widthM], ['weight', v.weightT]].filter(([, x]) => x > 0));
  rs.hazmat = true;
  body.options = { vehicle_type: 'hgv', profile_params: { restrictions: rs } };
  if (opts.avoidTolls) body.options.avoid_features = ['tollways'];
  const relay = !opts.orsKey && opts.relay;
  const r = await fetch(relay ? RELAY_URL + 'driving-hgv' : 'https://api.heigit.org/openrouteservice/v2/directions/driving-hgv/json', {
    method: 'POST',
    headers: { Authorization: relay ? 'Bearer ' + (await getToken()) : opts.orsKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error('ORS ' + r.status);
  const rt = (await r.json()).routes[0];
  const coords = decodePolyline(rt.geometry);
  if (!via.length && crossesZone(coords)) return orsGuide(a, b, opts, getToken, [A30]);
  const steps = rt.segments.flatMap(s => s.steps).map(s => ({ i: s.way_points[0], text: s.instruction, type: s.type === 10 ? 'arrive' : s.type === 11 ? 'depart' : 'turn' }));
  return { coords, steps, src: 'ors' };
}

// OSRM (sans compte) : phrases en français à partir des manœuvres
const DIR = { left: 'à gauche', right: 'à droite', 'slight left': 'légèrement à gauche', 'slight right': 'légèrement à droite',
  'sharp left': 'franchement à gauche', 'sharp right': 'franchement à droite', uturn: 'demi-tour', straight: 'tout droit' };
function frOsrm(st) {
  const m = st.maneuver, dir = DIR[m.modifier] || '', road = st.ref || st.name, sur = road ? ` sur ${road}` : '';
  const side = /left/.test(m.modifier || '') ? 'à gauche' : 'à droite';
  switch (m.type) {
    case 'depart': return `Partez${sur}`;
    case 'arrive': return 'Vous êtes arrivé à votre étape';
    case 'merge': return `Insérez-vous${sur}`;
    case 'on ramp': return `Prenez la bretelle ${side}${road ? ' vers ' + road : ''}`;
    case 'off ramp': return `Prenez la sortie ${side}${st.destinations ? ' vers ' + st.destinations.split(',')[0] : ''}`;
    case 'fork': return `Gardez ${side}${sur}`;
    case 'roundabout': case 'rotary': return `Au rond-point, prenez la ${m.exit === 1 ? '1re' : (m.exit || '') + 'e'} sortie${sur}`;
    case 'end of road': return `Au bout de la route, tournez ${dir}${sur}`;
    case 'continue': case 'new name': return m.modifier === 'uturn' ? 'Faites demi-tour' : `Continuez${dir && dir !== 'tout droit' ? ' ' + dir : ''}${sur}`;
    default: return m.modifier === 'uturn' ? 'Faites demi-tour' : `Tournez ${dir}${sur}`;
  }
}
async function osrmGuide(a, b, via = []) {
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${[a, ...via, b].map(p => `${p.lng},${p.lat}`).join(';')}?overview=full&geometries=polyline&steps=true`);
  const j = await r.json();
  if (j.code !== 'Ok') throw new Error('OSRM ' + j.code);
  const rt = j.routes[0], coords = decodePolyline(rt.geometry);
  if (!via.length && crossesZone(coords)) return osrmGuide(a, b, [A30]);   // tunnel interdit au propane
  // Indice du point du tracé le plus proche de chaque manœuvre
  let k = 0;
  const steps = rt.legs.flatMap(l => l.steps).filter((st, k, all) => !(st.maneuver.type === 'arrive' && k < all.length - 1) && !(st.maneuver.type === 'depart' && k > 0)).map(st => {
    const [ln, la] = st.maneuver.location;
    let best = k, bd = Infinity;
    for (let i = k; i < coords.length; i++) { const d = Math.abs(coords[i][0] - la) + Math.abs(coords[i][1] - ln); if (d < bd) { bd = d; best = i; } if (d < 1e-6) break; }
    k = best;
    return { i: best, text: frOsrm(st), type: st.maneuver.type === 'arrive' ? 'arrive' : st.maneuver.type === 'depart' ? 'depart' : 'turn' };
  });
  return { coords, steps, src: 'osrm' };
}

// ---------- suivi ----------
let g = null, busy = false, lastCalc = 0, offCount = 0, target = null;
export const guide = () => g;
const arrived = new Set();
export function stopGuide() { g = null; target = null; offCount = 0; said.clear(); arrived.clear(); if (voiceOk()) speechSynthesis.cancel(); }

function prepare(r) {
  const cum = [0];
  for (let i = 1; i < r.coords.length; i++) cum.push(cum[i - 1] + hav({ lat: r.coords[i - 1][0], lng: r.coords[i - 1][1] }, { lat: r.coords[i][0], lng: r.coords[i][1] }) * 1000);
  return { ...r, cum, idx: 0, done: new Set(), near: new Set(), far: new Set(), cont: new Set() };
}

// Position projetée sur le tracé de guidage : { along (m), off (m) } ; on cherche près du dernier point
function locate(pos) {
  const c = g.coords, r = Math.PI / 180, kx = 111320 * Math.cos(pos.lat * r), ky = 110540;
  let best = { off: Infinity, along: 0, i: g.idx };
  const scan = (from, to) => {
    for (let i = Math.max(1, from); i < Math.min(c.length, to); i++) {
      const ax = (c[i - 1][1] - pos.lng) * kx, ay = (c[i - 1][0] - pos.lat) * ky, bx = (c[i][1] - pos.lng) * kx, by = (c[i][0] - pos.lat) * ky;
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
      const off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < best.off) best = { off, along: g.cum[i - 1] + t * (g.cum[i] - g.cum[i - 1]), i: i - 1 };
    }
  };
  scan(g.idx - 20, g.idx + 400);
  if (best.off > 200) scan(0, c.length);
  g.idx = best.i;
  return best;
}

// Appelé à chaque position du mode conduite. dest = prochaine étape { id, lat, lng, name } (null = traversier : rien)
// opts = options du trajet (routeOpts de main.js), getToken = jeton du relais ; onRoute(coords) = tracé à dessiner
export async function update(pos, speedKmh, dest, opts, getToken, onRoute) {
  if (!voiceOn() || !dest) return;
  // On garde l'étape visée jusqu'à y être arrivé (près d'une étape, main.js hésite entre les deux tronçons),
  // sauf si on est loin du guidage (autre choix du conducteur)
  if (target && hav(pos, target) < 0.3) { if (!arrived.has(target.id)) { arrived.add(target.id); say('arr' + target.id, 'Vous arrivez à votre étape.'); } if (g) g.arrived = true; }
  if (!target) target = dest;
  else if (dest.id !== target.id && (arrived.has(target.id) || (g && locate(pos).off > 1000))) { target = dest; g = null; lastCalc = 0; }
  dest = target;
  if (g?.arrived || arrived.has(target.id)) return;
  if (!g) {
    if (busy || Date.now() - lastCalc < 60000) return;
    await calc(pos, dest, opts, getToken, onRoute, `En route vers ${dest.name.split(',')[0]}.`);
    return;
  }
  const p = locate(pos);
  // Hors du trajet de guidage : nouveau calcul (au plus une fois par minute)
  if (p.off > 120) {
    if (++offCount >= 3 && !busy && Date.now() - lastCalc > 60000) {
      offCount = 0;
      say('off' + lastCalc, 'Nouveau calcul de l’itinéraire.');
      await calc(pos, dest, opts, getToken, onRoute);
    }
    return;
  }
  offCount = 0;
  const v = speedKmh ?? 50, far = v > 70 ? 2000 : v > 40 ? 800 : 300, near = v > 70 ? 500 : v > 40 ? 250 : 120;
  const nextI = g.steps.findIndex((s, k) => k > 0 && !g.done.has(k) && g.cum[s.i] > p.along - 30);
  if (nextI < 0) return;
  const s = g.steps[nextI], dist = g.cum[s.i] - p.along;
  // Manœuvre passée : la suivante, et « continuez pendant N km » si elle est loin
  if (dist < 25) {
    g.done.add(nextI);
    if (s.type === 'arrive') { g.arrived = true; arrived.add(target.id); return; }
    const n = g.steps[nextI + 1];
    if (n && s.type !== 'arrive' && !g.cont.has(nextI)) {
      g.cont.add(nextI);
      const d2 = g.cum[n.i] - g.cum[s.i];
      if (d2 > 8000) setTimeout(() => speak(`Continuez pendant ${spokenDist(d2)}.`), 2500);
    }
    return;
  }
  if (dist <= near && !g.near.has(nextI)) {
    g.near.add(nextI);
    speak(s.type === 'arrive' ? (dist > 150 ? `Votre étape est dans ${spokenDist(dist)}.` : 'Vous arrivez à votre étape.')
      : dist > 150 ? `Dans ${spokenDist(dist)}, ${lc(s.text)}.` : `${s.text}.`);
  } else if (dist <= far && dist > near * 1.6 && !g.far.has(nextI)) {
    g.far.add(nextI);
    speak(s.type === 'arrive' ? `Votre étape est dans ${spokenDist(dist)}.` : `Dans ${spokenDist(dist)}, ${lc(s.text)}.`);
  }
}
const lc = t => t ? t[0].toLowerCase() + t.slice(1) : '';

async function calc(pos, dest, opts, getToken, onRoute, hello) {
  busy = true; lastCalc = Date.now();
  try {
    let r;
    if (opts.orsKey || opts.relay) { try { r = await orsGuide(pos, dest, opts, getToken); } catch (e) { console.warn('Guidage ORS', e); } }
    if (!r) r = await osrmGuide(pos, dest);
    g = prepare(r);
    onRoute?.(g.coords, g.src);
    if (hello) speak(hello);
    const first = g.steps[1];
    if (first && first.type !== 'arrive' && g.cum[first.i] < 3000) { speak(`Dans ${spokenDist(g.cum[first.i])}, ${lc(first.text)}.`); g.far.add(1); if (g.cum[first.i] < 500) g.near.add(1); }
  } catch (e) {
    console.warn('Guidage vocal', e);
  } finally { busy = false; }
}
