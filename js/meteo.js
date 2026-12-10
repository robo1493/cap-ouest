// 🕑🌡️ Heure et météo de l'endroit où l'on est (bande dans l'en-tête) + détails dans 🧰 Outils (#meteoBox).
// Position : GPS si déjà permis (ou au toucher), sinon l'étape prévue aujourd'hui (fonction fallback).
// Météo (v2.57) : sources gouvernementales gratuites, permises en usage commercial :
//   États-Unis : National Weather Service (api.weather.gov, grille de prévision, ~7 jours, fuseau fourni) ;
//   Canada : Environnement Canada (api.weather.gc.ca, prévision de la ville la plus proche, eccc-villes.json, ~6 jours).
// Les deux réponses sont ramenées au même format (codes météo WMO) que l'ancienne source Open-Meteo. Vents en km/h.
// Alertes qui CLIGNOTENT (demande de l'utilisateur) : rafales ≥ 50 km/h (maintenant ou d'ici 12 h), gel d'ici 18 h,
// et, pour le prochain jour de route (≤ 2 jours), neige, verglas possible ou vent fort au départ, à mi-chemin ou à l'arrivée.
// Sans Internet : on garde la dernière réponse et on dit quand elle a été prise.

const KEY = 'capOuest.meteo';
const REFRESH = 30 * 60 * 1000;
export const GUST_ALERT = 50; // km/h : un fifth wheel de 55 pi devient difficile à tenir
const ZONES = {
  'America/Toronto': "heure de l'Est", 'America/New_York': "heure de l'Est", 'America/Detroit': "heure de l'Est",
  'America/Indiana/Indianapolis': "heure de l'Est", 'America/Kentucky/Louisville': "heure de l'Est",
  'America/Halifax': "heure de l'Atlantique", 'America/Moncton': "heure de l'Atlantique",
  'America/Chicago': 'heure du Centre', 'America/Winnipeg': 'heure du Centre', 'America/Regina': 'heure de la Saskatchewan',
  'America/Indiana/Knox': 'heure du Centre', 'America/North_Dakota/Center': 'heure du Centre',
  'America/Denver': 'heure des Rocheuses', 'America/Edmonton': 'heure des Rocheuses', 'America/Boise': 'heure des Rocheuses',
  'America/Phoenix': "heure de l'Arizona", 'America/Los_Angeles': 'heure du Pacifique', 'America/Vancouver': 'heure du Pacifique',
  'America/Dawson_Creek': 'heure des Rocheuses', 'America/Creston': 'heure des Rocheuses', 'America/St_Johns': 'heure de Terre-Neuve',
  'America/Goose_Bay': "heure de l'Atlantique", 'America/Whitehorse': 'heure du Yukon', 'America/Iqaluit': "heure de l'Est",
  'America/Anchorage': "heure de l'Alaska", 'America/Juneau': "heure de l'Alaska",
};
// Codes météo WMO → pictogramme et mot
const SKY = [[0, '☀️', 'ciel dégagé'], [2, '⛅', 'peu nuageux'], [3, '☁️', 'nuageux'], [48, '🌫️', 'brouillard'], [57, '🌦️', 'bruine'],
  [65, '🌧️', 'pluie'], [67, '🧊', 'pluie verglaçante'], [77, '🌨️', 'neige'], [82, '🌧️', 'averses'], [86, '🌨️', 'averses de neige'], [99, '⛈️', 'orage']];
const sky = c => SKY.find(([max]) => c <= max) || ['', '❔', ''];
const toF = c => Math.round(c * 9 / 5 + 32);
const toMph = k => Math.round(k / 1.609);
const r0 = Math.round;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayName = d => d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });

let el, box, fallback, legOf, extra = () => [], data = null, timer = null, busy = false;

function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* stockage indisponible */ } }

async function gpsAllowed() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch { return false; }
}
function gps() {
  return new Promise((ok, ko) => navigator.geolocation
    ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, src: 'gps' }), ko,
      { enableHighAccuracy: false, timeout: 20000, maximumAge: 15 * 60 * 1000 })
    : ko(new Error('GPS non disponible')));
}

// ---------- Sources météo ----------
const getJ = async u => { const r = await fetch(u); if (!r.ok) { const e = new Error('météo ' + r.status); e.status = r.status; throw e; } return r.json(); };
// Valeur numérique (Environnement Canada met parfois « calm » ou du texte) ; « calme » = 0
const val = x => {
  let y = x?.value; if (y && typeof y === 'object') y = y.en;
  if (y == null || y === '') return null;
  if (typeof y === 'number') return y;
  if (/calm/i.test(y)) return 0;
  const n = parseFloat(y); return isFinite(n) ? n : null;
};
const en = x => (x && typeof x === 'object' ? x.en : x) || '';
// Décalage (minutes) d'un fuseau à un instant donné, et début / fin d'une journée locale
function offMin(tz, t) {
  try {
    const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(t).find(p => p.type === 'timeZoneName').value;
    const m = /GMT([+-])(\d\d):?(\d\d)?/.exec(s);
    return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + (+m[3] || 0)) : 0;
  } catch { return -new Date(t).getTimezoneOffset(); }
}
const dayRange = (iso, tz) => { const s = Date.parse(iso + 'T00:00Z') - offMin(tz, Date.parse(iso + 'T12:00Z')) * 60e3; return [s, s + 864e5]; };
const isoIn = (t, tz) => { try { return new Date(t).toLocaleDateString('en-CA', { timeZone: tz }); } catch { return isoDay(new Date(t)); } };
const tzAbbr = tz => { try { return new Intl.DateTimeFormat('fr-CA', { timeZone: tz, timeZoneName: 'short' }).formatToParts(Date.now()).find(p => p.type === 'timeZoneName').value; } catch { return ''; } };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const maxOf = a => a.length ? Math.max(...a) : null, minOf = a => a.length ? Math.min(...a) : null;

// Texte anglais (Environnement Canada) → code WMO
const TXT = [[/thunder/i, 95], [/freezing|ice pellets|sleet/i, 67], [/snow|flurr|blizzard/i, 73], [/shower/i, 80], [/rain/i, 63],
  [/drizzle/i, 53], [/fog|mist|haze|smoke/i, 45], [/mainly sunny|mainly clear|partly|few clouds|mix of sun|increasing|clearing/i, 2],
  [/cloud|overcast/i, 3], [/sunny|clear/i, 0]];
const txtCode = t => (TXT.find(([re]) => re.test(t || '')) || [, null])[1];
// Phénomènes NWS → code WMO (le premier trouvé dans cet ordre l'emporte)
const NWS_W = [['thunderstorms', 95], ['freezing_rain', 67], ['freezing_drizzle', 67], ['ice_pellets', 67], ['sleet', 67],
  ['snow_showers', 85], ['blowing_snow', 77], ['snow', 73], ['rain_showers', 80], ['rain', 63], ['drizzle', 53],
  ['fog', 45], ['freezing_fog', 45], ['haze', 45], ['smoke', 45]];
const nwsRank = c => { const i = NWS_W.findIndex(([, x]) => x === c); return i < 0 ? 99 : i; };

// ----- États-Unis : National Weather Service -----
const PTS = 'capOuest.nwsPts';
let pts = {}; try { pts = JSON.parse(localStorage.getItem(PTS)) || {}; } catch { pts = {}; }
async function nwsPoint(lat, lng) {
  const k = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (k in pts) return pts[k];
  let v = 0;
  try {
    const p = (await getJ(`https://api.weather.gov/points/${lat.toFixed(4)},${lng.toFixed(4)}`)).properties;
    v = { u: p.forecastGridData, tz: p.timeZone };
  } catch (e) { if (e.status !== 404) throw e; } // 404 = hors des États-Unis
  const keys = Object.keys(pts); if (keys.length > 400) keys.slice(0, 100).forEach(x => delete pts[x]);
  pts[k] = v; try { localStorage.setItem(PTS, JSON.stringify(pts)); } catch {}
  return v;
}
const dur = s => { const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(s || '') || []; return ((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600e3 + (+m[3] || 0) * 60e3; };
// Série NWS → valeurs heure par heure ; spread = quantité répartie (neige, pluie)
function hourly(v, spread) {
  const out = new Map();
  for (const { validTime, value } of v?.values || []) {
    const [a, d] = validTime.split('/'), t0 = Date.parse(a), n = Math.max(1, Math.round(dur(d) / 3600e3));
    for (let i = 0; i < n; i++) out.set(t0 + i * 3600e3, spread && value != null ? value / n : value);
  }
  return out;
}
function nwsSeries(g) {
  const temp = hourly(g.temperature), gust = hourly(g.windGust), wind = hourly(g.windSpeed), sky = hourly(g.skyCover);
  const snow = hourly(g.snowfallAmount, true), qpf = hourly(g.quantitativePrecipitation, true), wx = hourly(g.weather);
  const codeAt = t => {
    let best = null;
    for (const w of wx.get(t) || []) {
      if (!w?.weather || w.coverage === 'slight_chance') continue;
      const hit = NWS_W.find(([n]) => n === w.weather);
      if (hit && (best == null || nwsRank(hit[1]) < nwsRank(best))) best = hit[1];
    }
    if (best != null) return best;
    const c = sky.get(t); return c == null ? null : c < 25 ? 0 : c < 70 ? 2 : 3;
  };
  return { temp, gust, wind, sky, snow, qpf, codeAt };
}
function nwsDay(S, iso, tz) {
  const [a, b] = dayRange(iso, tz), hrs = [];
  for (let t = a; t < b; t += 3600e3) hrs.push(t);
  const pick = m => hrs.map(t => m.get(t)).filter(x => x != null);
  const temps = pick(S.temp);
  if (!temps.length) throw new Error('hors de la portée des prévisions');
  const codes = hrs.map(S.codeAt).filter(c => c != null && c > 3);
  const code = codes.length ? codes.sort((x, y) => nwsRank(x) - nwsRank(y))[0] : (c => c == null ? 2 : c < 25 ? 0 : c < 70 ? 2 : 3)(mean(pick(S.sky)));
  const gusts = pick(S.gust), winds = pick(S.wind);
  return { code, min: minOf(temps), max: maxOf(temps), gust: maxOf(gusts.length ? gusts : winds) ?? 0,
    snow: Math.round(pick(S.snow).reduce((x, y) => x + y, 0)) / 10, rain: Math.round(pick(S.qpf).reduce((x, y) => x + y, 0)) };
}
async function nwsGet(pt) { return nwsSeries((await getJ(pt.u)).properties); }

// ----- Canada : Environnement Canada (ville la plus proche) -----
let villes = null;
async function ecCity(lat, lng) {
  if (!villes) villes = await getJ('./eccc-villes.json');
  const c = Math.cos(lat * Math.PI / 180);
  let best = null, bd = Infinity;
  for (const v of villes) { const d = (v[1] - lat) ** 2 + ((v[2] - lng) * c) ** 2; if (d < bd) { bd = d; best = v; } }
  if (!best || Math.sqrt(bd) * 111 > 150) throw new Error('aucune prévision météo pour cet endroit');
  return best;
}
// Fuseau approximatif d'après la province (Environnement Canada ne le donne pas)
function caTz(id, lat, lng) {
  const pr = id.split('-')[0];
  if (pr === 'bc') return lat > 55 && lng > -122.5 ? 'America/Dawson_Creek' : lng > -118 && lat < 51.8 ? 'America/Edmonton' : 'America/Vancouver';
  if (pr === 'on') return lng < -90 ? 'America/Winnipeg' : 'America/Toronto';
  if (pr === 'qc') return lng > -63 ? 'America/Halifax' : 'America/Toronto';
  if (pr === 'nl') return lat > 52 && lng < -57 ? 'America/Goose_Bay' : 'America/St_Johns';
  return { mb: 'America/Winnipeg', sk: 'America/Regina', ab: 'America/Edmonton', nb: 'America/Moncton', ns: 'America/Halifax',
    pe: 'America/Halifax', yt: 'America/Whitehorse', nt: 'America/Edmonton', nu: 'America/Iqaluit' }[pr] || 'America/Toronto';
}
const ecGet = async id => (await getJ(`https://api.weather.gc.ca/collections/citypageweather-realtime/items/${id}?f=json`)).properties;
const ecTemp = (f, cls) => (f?.temperatures?.temperature || []).filter(x => en(x.class) === cls).map(val).find(x => x != null) ?? null;
const ecGust = f => maxOf([...(f?.winds?.periods || []).map(w => val(w.gust) ?? val(w.speed)).filter(x => x != null),
  ...[...String(en(f?.textSummary)).matchAll(/(?:gusting to |wind \w+ )(\d+)/gi)].map(m => +m[1])]) ?? 0;
function ecDay(p, iso) {
  const F = p.forecastGroup?.forecasts || [];
  const wd = new Date(iso + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' });
  const i = F.findIndex(f => en(f.period?.value) === wd);
  const iN = F.findIndex(f => en(f.period?.value) === wd + ' night');
  if (i < 0 && iN < 0) throw new Error('hors de la portée des prévisions');
  const day = i >= 0 ? F[i] : null, night = iN >= 0 ? F[iN] : null, before = i > 0 ? F[i - 1] : null;
  const acc = (f, n) => (f && en(f.precipitation?.accumulation?.name) === n ? val(f.precipitation.accumulation.amount) || 0 : 0);
  const hrs = (p.hourlyForecastGroup?.hourlyForecasts || []).filter(h => en(h.timestamp).startsWith(iso));
  const max = ecTemp(day, 'high') ?? maxOf(hrs.map(h => val(h.temperature)).filter(x => x != null));
  const min = ecTemp(before, 'low') ?? ecTemp(night, 'low') ?? minOf(hrs.map(h => val(h.temperature)).filter(x => x != null));
  const f = day || night;
  return { code: txtCode(en(f.abbreviatedForecast?.textSummary)) ?? 2, min, max, gust: maxOf([ecGust(day), ecGust(night)].filter(x => x != null)) ?? 0,
    snow: acc(day, 'snow') + acc(night, 'snow'), rain: acc(day, 'rain') + acc(night, 'rain') };
}

// Prévision d'un endroit pour une journée (iso), quelle que soit la source
async function dayAt(lat, lng, iso) {
  const pt = await nwsPoint(lat, lng);
  if (pt) return nwsDay(await nwsGet(pt), iso, pt.tz);
  const [id] = await ecCity(lat, lng);
  return ecDay(await ecGet(id), iso);
}

// Prévision d'un jour de route : départ, mi-chemin (en ligne droite, approx.) et arrivée
export async function legForecast(leg) {
  const mid = { name: 'mi-chemin (approx.)', lat: (leg.from.lat + leg.to.lat) / 2, lng: (leg.from.lng + leg.to.lng) / 2 };
  const pts3 = [{ name: leg.from.name, lat: leg.from.lat, lng: leg.from.lng }, mid, { name: leg.to.name, lat: leg.to.lat, lng: leg.to.lng }];
  const day = isoDay(leg.date);
  const res = await Promise.all(pts3.map(p => dayAt(p.lat, p.lng, day)));
  const spots = pts3.map((p, i) => {
    const s = { name: p.name, ...res[i] };
    s.alerts = [];
    if (s.snow > 0) s.alerts.push(`🌨️ neige ${s.snow} cm`);
    else if ((s.code >= 71 && s.code <= 77) || s.code === 85 || s.code === 86) s.alerts.push('🌨️ neige prévue');
    if (s.code === 66 || s.code === 67) s.alerts.push('🧊 pluie verglaçante');
    else if (s.min != null && s.min <= 0 && s.rain > 0 && !(s.snow > 0)) s.alerts.push('🧊 verglas possible');
    if (s.gust >= GUST_ALERT) s.alerts.push(`🌬️ rafales ${r0(s.gust)} km/h`);
    return s;
  });
  return { date: day, to: leg.to.name, spots, alerts: spots.flatMap(s => s.alerts.map(a => `${a} (${s.name.split(',')[0]})`)) };
}

// Conditions actuelles + heures à venir, ramenées au même format
export async function nowAt(pos) {
  const now = Date.now();
  const pt = await nwsPoint(pos.lat, pos.lng);
  if (pt) {
    const S = await nwsGet(pt), h0 = Math.floor(now / 3600e3) * 3600e3, tz = pt.tz;
    const hours = [];
    for (let t = h0; t <= h0 + 24 * 3600e3; t += 3600e3) if (S.temp.get(t) != null) hours.push({ t, temp: S.temp.get(t), gust: S.gust.get(t) ?? S.wind.get(t) ?? 0 });
    if (!hours.length) throw new Error('météo vide');
    const today = nwsDay(S, isoIn(now, tz), tz);
    return { tz, temp: hours[0].temp, code: S.codeAt(h0) ?? today.code, wind: S.wind.get(h0) ?? 0, gustNow: S.gust.get(h0) ?? S.wind.get(h0) ?? 0,
      min: today.min, max: today.max, hours };
  }
  const [id, clat, clng] = await ecCity(pos.lat, pos.lng);
  const p = await ecGet(id);
  const tz = pos.src === 'gps' ? Intl.DateTimeFormat().resolvedOptions().timeZone : caTz(id, clat, clng);
  const H = (p.hourlyForecastGroup?.hourlyForecasts || []).map(h => ({ t: Date.parse(en(h.timestamp)), temp: val(h.temperature),
    gust: val(h.wind?.gust) ?? val(h.wind?.speed) ?? 0, wind: val(h.wind?.speed) ?? 0, cond: en(h.condition) })).filter(h => h.temp != null);
  const cc = p.currentConditions || {};
  const h1 = H[0] || {};
  const temp = val(cc.temperature) ?? h1.temp;
  if (temp == null) throw new Error('météo vide');
  let today = null; try { today = ecDay(p, isoIn(now, tz)); } catch { /* fin de journée */ }
  const todayH = H.filter(h => isoIn(h.t, tz) === isoIn(now, tz)).map(h => h.temp);
  return { tz, temp, code: txtCode(en(cc.condition)) ?? txtCode(h1.cond) ?? 2, wind: val(cc.wind?.speed) ?? h1.wind ?? 0,
    gustNow: val(cc.wind?.gust) ?? val(cc.wind?.speed) ?? h1.gust ?? 0,
    min: minOf([temp, ...todayH, today?.min].filter(x => x != null)), max: maxOf([temp, ...todayH, today?.max].filter(x => x != null)),
    hours: H.map(({ t, temp: tp, gust }) => ({ t, temp: tp, gust })) };
}

async function refresh(askGps = false) {
  if (busy) return; busy = true;
  try {
    let pos = null;
    if (askGps || await gpsAllowed()) { try { pos = await gps(); } catch { pos = null; } }
    if (!pos) { const s = fallback(); if (s) pos = { lat: s.lat, lng: s.lng, src: 'step', name: s.name }; }
    if (!pos) return;
    const j = await nowAt(pos);
    const now = Date.now();
    const hours = j.hours.filter(h => h.t >= now - 3600e3);
    const in18 = hours.filter(h => h.t <= now + 18 * 3600e3), in12 = hours.filter(h => h.t <= now + 12 * 3600e3);
    const peak = in12.reduce((a, h) => (!a || h.gust > a.gust ? h : a), null);
    data = {
      at: now, src: pos.src, name: pos.name || '', tz: j.tz, abbr: tzAbbr(j.tz),
      temp: j.temp, code: j.code, wind: j.wind, gustNow: j.gustNow, min: j.min, max: j.max,
      low18: in18.length ? Math.min(...in18.map(h => h.temp)) : null,
      gust12: peak ? peak.gust : null, gust12At: peak ? peak.t : null, leg: null,
    };
    // Prochain jour de route, s'il est dans la portée des prévisions (environ 6 jours)
    const leg = legOf?.();
    if (leg) {
      const days = Math.round((new Date(leg.date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
      if (days >= 0 && days <= 6) { try { data.leg = { ...(await legForecast(leg)), days }; } catch { /* plus tard */ } }
    }
    save(data);
  } catch { /* hors ligne : on garde la dernière valeur */ } finally { busy = false; render(); }
}

const timeIn = (t, tz) => {
  try { return new Date(t).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit', timeZone: tz }).replace(':', ' h '); }
  catch { return new Date(t).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h '); }
};
const windAlert = d => d && Math.max(d.gustNow || 0, d.gust12 || 0) >= GUST_ALERT;
const when = n => n === 0 ? "aujourd'hui" : n === 1 ? 'demain' : `dans ${n} jours`;

function render() {
  if (!el) return;
  const tz = data?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = data ? (ZONES[data.tz] || data.abbr || data.tz) : '';
  el.textContent = '';
  const add = (cls, txt) => { const s = document.createElement('span'); s.className = cls; s.textContent = txt; el.append(s); return s; };
  add('mClock', `🕑 ${timeIn(Date.now(), tz)}`);
  if (zone) add('mZone', ` (${zone})`);
  if (!data) { el.append(' · 🌡️ …'); renderBox(); return; }
  const [, icon] = sky(data.code);
  add('mTemp', ` · ${icon} ${r0(data.temp)} °C (${toF(data.temp)} °F)`);
  add('mMinMax', ` · min ${r0(data.min)} / max ${r0(data.max)}`);
  if (windAlert(data)) {
    const now = (data.gustNow || 0) >= GUST_ALERT;
    add('mAlert', now ? ` ⚠️ 🌬️ rafales ${r0(data.gustNow)} km/h` : ` ⚠️ 🌬️ rafales ${r0(data.gust12)} km/h vers ${timeIn(data.gust12At, tz)}`);
  }
  if (data.low18 != null && data.low18 <= 0) add('mAlert', ` ⚠️ gel ${r0(data.low18)} °C : tuyaux`);
  const L = data.leg;
  const n = L ? Math.round((new Date(L.date + 'T00:00') - new Date().setHours(0, 0, 0, 0)) / 864e5) : -1;
  if (L && n >= 0 && n <= 2) {
    if (L.alerts.length) add('mAlert', ` ⚠️ 🚐 route ${when(n)} : ${L.alerts[0]}${L.alerts.length > 1 ? ' …' : ''}`);
    else add('mTemp', ` · 🚐 route ${when(n)} : ✔ rien à signaler`);
  }
  for (const a of extra()) add('mAlert', ` ⚠️ ${a}`);
  const age = r0((Date.now() - data.at) / 60000);
  if (age > 90) add('mOld', ` · prise il y a ${age < 1440 ? r0(age / 60) + ' h' : r0(age / 1440) + ' j'}`);
  el.classList.toggle('alert', !!el.querySelector('.mAlert'));
  renderBox();
}

// Détails dans 🧰 Outils
function renderBox() {
  if (!box) return;
  if (!data) { box.innerHTML = '<p class="src">Météo en chargement… (il faut Internet la première fois)</p>'; return; }
  const [, icon, word] = sky(data.code);
  const tz = data.tz;
  const rows = [
    `${icon} ${esc(word)} · <b>${r0(data.temp)} °C</b> (${toF(data.temp)} °F) · aujourd'hui min ${r0(data.min)} °C / max ${r0(data.max)} °C`,
    `🌬️ Vent ${r0(data.wind)} km/h (${toMph(data.wind)} mph), rafales <b>${r0(data.gustNow)} km/h</b> (${toMph(data.gustNow)} mph)`
      + (data.gust12 != null ? ` · plus fortes d'ici 12 h : <b>${r0(data.gust12)} km/h</b> vers ${timeIn(data.gust12At, tz)}` : ''),
    data.low18 != null ? `🌙 Plus bas d'ici 18 h : <b>${r0(data.low18)} °C</b> (${toF(data.low18)} °F)${data.low18 <= 0 ? ' : <b class="warn">gel, protéger les tuyaux et le boyau d’eau</b>' : ''}` : '',
    `📍 ${data.src === 'gps' ? 'Position GPS' : `Étape prévue aujourd'hui : ${esc(data.name)} (touchez « Actualiser avec le GPS » pour votre vraie position)`} · mise à jour à ${timeIn(data.at, tz)}`,
  ].filter(Boolean);
  let h = `<div class="mRows">${rows.map(x => `<div>${x}</div>`).join('')}</div>`;
  if (windAlert(data)) h += `<div class="mBig blink">🌬️ VENT FORT : rafales de ${r0(Math.max(data.gustNow, data.gust12 || 0))} km/h. Avec un fifth wheel de 55 pi : rouler moins vite, attendre si possible, rentrer l’auvent.</div>`;
  const L = data.leg;
  if (L) {
    h += `<h3 style="margin:10px 0 4px">🚐 Prochain jour de route : ${esc(dayName(new Date(L.date + 'T12:00')))} → ${esc(L.to)}</h3>`;
    h += '<table class="tbl"><tr><th>Endroit</th><th>Ciel</th><th>Min / max</th><th>Rafales</th><th>Neige / pluie</th></tr>'
      + L.spots.map(s => `<tr${s.alerts.length ? ' class="warnRow"' : ''}><td>${esc(s.name)}</td><td>${sky(s.code)[1]} ${esc(sky(s.code)[2])}</td>`
        + `<td>${r0(s.min)} / ${r0(s.max)} °C</td><td>${r0(s.gust)} km/h</td><td>${s.snow ? s.snow + ' cm' : '–'} / ${s.rain ? s.rain + ' mm' : '–'}</td></tr>`).join('')
      + '</table>';
    h += L.alerts.length ? `<div class="mBig blink">⚠️ ${L.alerts.map(esc).join(' · ')}</div>` : '<p class="src">✔ Rien à signaler pour ce jour de route.</p>';
    h += '<p class="src">Mi-chemin = point au milieu en ligne droite : pour un col de montagne, vérifier aussi les conditions routières (511 de l’État ou de la province).</p>';
  } else h += '<p class="src">🚐 Prochain jour de route : prévision affichée quand il est à moins de 7 jours.</p>';
  h += '<p class="src">Prévisions : National Weather Service (États-Unis) et Environnement Canada (ville la plus proche).</p>';
  box.innerHTML = h;
}

export function initMeteo(node, stepToday, nextLeg, detailsNode, extraAlerts) {
  el = node; box = detailsNode; fallback = stepToday; legOf = nextLeg; if (extraAlerts) extra = extraAlerts; data = load();
  render();
  refresh();
  setInterval(render, 30 * 1000);
  clearInterval(timer); timer = setInterval(() => refresh(), REFRESH);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!data || Date.now() - data.at > REFRESH)) refresh();
  });
}
export const meteoRefresh = () => refresh(true);
export const meteoRender = () => render();
