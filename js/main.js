/* global L */
import { YELLOWSTONE_BY, PHASE2, FUEL, TYPE_LABEL, DEFAULT_VEHICLE } from './data.js';
import { trip, settings, saveTrip, saveSettings, resetTrip, newStep, exportTrip, importTrip, undoTrip, canUndo, onUndoChange, profile, setProfile, listTrips, openTrip, addTrip, renameTrip, deleteTrip, deleteActiveTrip, promoteTrip } from './store.js';
import { FERRY_PORTS, FERRY_ROUTES, cachedOrEstimate, fetchMissing, routeOnce, providerOf, testOrs, clearRouteCache, PROVIDER_LABEL, nearestRoad, clearOrsError } from './routing.js';
import * as routing from './routing.js';
import { hav, pointsAlong, lineKm, fmt, fmtH } from './geo.js';
import { LEVEL, stationsAlong, fetchMissingStations, stationProgress, clearStationCache, setGas } from './stations.js';
import { initSync, getToken, currentUser, onStatus, onRemoteChange, signIn, verifyCode, signInPassword, setPassword, signOut, deleteAccount, syncNow, holdSync } from './sync.js';
import { CATS, poisAlong, fetchMissingPois, poiProgress, clearPoiCache, wikiLink, stopRadiusKm, leaveRigAt } from './pois.js';
import { cityHistory } from './history.js';
import { PLACE_CATS, DIFF, getPlaces, onPlacesChange, importPlaces } from './places.js';
import { project } from './overpass.js';
import { regionOf, dayLog, usPeriods, usRollingMax, latestUsExit, qcAbsence, US_LIMIT, QC_LIMIT } from './days.js';
import { proposals, simulate } from './catchup.js';
import { BY_K, GROUPS, getIo, onIoChange, importIoCsv, clearIo, ioNear, ioBigCount } from './ioverlander.js';
import { CHAINS, loadChains, chainsNear, chainsAll } from './chains.js';
import { CAMP_KINDS, CAMP_FLAGS, loadCamps, campsNear, campsAll as campsList } from './camps.js';
import { loadCoe, coeNear, coeAll } from './coe.js';
import { loadBcr, bcrNear, bcrAll } from './bcrec.js';
import { initMeteo, meteoRefresh, meteoRender } from './meteo.js';
import { initOutils, tankAlerts } from './outils.js';
import { RESV_EQUIP, RESV_AMPS, resvSites, resvText, resvWindow } from './resv.js';
import { getNotes, getNote, addNote, editNote, delNote, isDone, setDone, onNotesChange } from './notes.js';
import { clearancesAlong, fetchMissingClearances, clearanceProgress, clearClearanceCache, feet } from './clearances.js';
import { addPoint, trailKm, trailSegments, onTrailChange, clearTrail } from './trail.js';
import { isNight as sunDown } from './night.js';
import { getFills, addFill, delFill, fuelStats, onFuelChange } from './fuel.js';
import { getFavs, addFav, editFav, delFav, favAt, onFavsChange } from './favs.js';
import { LIEU_KINDS, LIEU_SVC, getLieux, onLieuxChange, loadLieux, saveLieu, delLieu, isMine, getPseudo } from './lieux.js';
import { NIGHT_KINDS, NIGHT_SVC, getNights, getNight, setNight, delNight, onNightsChange } from './nights.js';
import { ready as routesReady } from './routing.js';
import * as voix from './voix.js';   // v3.03 : guidage vocal (import global : un ancien voix.js en cache ne bloque pas l'appli)
import { ready as stationsReady } from './stations.js';
import { ready as poisReady } from './pois.js';
import { ready as clearancesReady } from './clearances.js';
import { ready as historyReady } from './history.js';

// Les caches (trajets, stations, découvertes, passages bas, histoire) sont dans IndexedDB : les charger d'abord
await Promise.all([routesReady, stationsReady, poisReady, clearancesReady, historyReady]);

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isNight = s => s.type === 'b' || s.type === 'c';
// v1.89 : l'arrivée ★ peut être supprimée s'il reste un arrêt avant elle (cet arrêt devient l'arrivée)
const canDel = s => isNight(s) || (s.type === 'dest' && trip.steps.length > 2);

// ---------- Dates : départ + somme des nuits des étapes précédentes ----------
const parseIso = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const toIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const dayDiff = (a, b) => Math.round((b - a) / 864e5);
const arrival = i => addDays(parseIso(trip.startIso), trip.steps.slice(0, i).reduce((t, s) => t + s.nights, 0));
const shortDate = d => d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });

// v2.50 : poids lourd par sa propre clé, sinon par le relais CapRoute si le compte est connecté
const hgvOn = () => !!(settings.orsKey || currentUser());
const routeOpts = () => ({ orsKey: settings.orsKey, relay: !settings.orsKey && !!currentUser(), vehicle: settings.vehicle, avoidTolls: settings.avoidTolls });
routing.setRelayToken(getToken);

// Consommation et prix : réels (journal des pleins) si l'option est cochée et qu'il y a assez de mesures,
// sinon la valeur saisie dans Carburant ; distance avant le seuil de plein (50 % du réservoir)
let fstats = fuelStats();
const useReal = () => settings.fuelAuto !== false;
// v2.63 : diesel ou essence (fiche Équipement) : prix et consommation par défaut, stations, textes
const fiche = () => { try { return equip || {}; } catch { try { return JSON.parse(localStorage.getItem('capouest.equip.v1') || '{}') || {}; } catch { return {}; } } };
const isGas = () => fiche().fuelType === 'essence';
const fuelWord = () => isGas() ? 'essence' : 'diesel';
// v2.82 : prix du carburant par région (carburant-prix.json : EIA pour les États-Unis, $ US/gal par État ;
// Ressources naturelles Canada, $ CA/L par province ; moyennes hebdomadaires, taxes incluses)
let fuelPrices = null;
try { fuelPrices = JSON.parse(localStorage.getItem('capouest.fuelPrices') || 'null'); } catch {}
fetch('carburant-prix.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(d => {
  if (!d?.us || !d?.ca) return;
  fuelPrices = d;
  try { localStorage.setItem('capouest.fuelPrices', JSON.stringify(d)); } catch {}
  setTimeout(() => { try { renderKpis(); renderFuelLog(); } catch {} }, 0);
}).catch(() => {});
const regCode = name => /,\s*([A-Z]{2})\s*$/.exec(name || '')?.[1] || null;
// Prix en $ CA/L pour un code d'État ou de province ; null si inconnu
const priceAt = code => {
  const k = isGas() ? 'essence' : 'diesel';
  const us = fuelPrices?.us?.[k]?.[code];
  if (us) return us / 3.785 * (settings.usdCad || 1.38);
  return fuelPrices?.ca?.[k]?.[code] || null;
};
// Coût prévu : chaque tronçon moitié au prix de la région de départ, moitié à celui de l'arrivée
// (une étape sans « , XX » garde la région de la précédente) ; sans prix connu : prix par défaut
function fuelPlan() {
  const per = lPer100() / 100, regs = new Map();
  let cost = 0, litres = 0, reg = regCode(trip.steps[0]?.name);
  legs.forEach((l, i) => {
    const r0 = reg, r1 = regCode(trip.steps[i + 1]?.name) || reg;
    reg = r1;
    [r0, r1].forEach(r => {
      const km = (l.km || 0) / 2, known = r ? priceAt(r) : null, p = known || priceL();
      cost += km * per * p; litres += km * per;
      const key = known ? r : '—';
      const x = regs.get(key) || { km: 0, p }; x.km += km; regs.set(key, x);
    });
  });
  return { cost, litres, avg: litres ? cost / litres : priceL(), regs, on: !!fuelPrices };
}
const REG_NAMES = { QC: 'Québec', ON: 'Ontario', MB: 'Manitoba', SK: 'Saskatchewan', AB: 'Alberta', BC: 'Colombie-Britannique',
  NB: 'Nouveau-Brunswick', NS: 'Nouvelle-Écosse', PE: 'Î.-P.-É.', NL: 'Terre-Neuve-et-Labrador', YT: 'Yukon', NT: 'T. N.-O.' };
const US_NAMES = Object.fromEntries('AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA Californie|CO Colorado|CT Connecticut|DE Delaware|DC Washington D.C.|FL Floride|GA Géorgie|HI Hawaï|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiane|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM Nouveau-Mexique|NY New York|NC Caroline du Nord|ND Dakota du Nord|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvanie|RI Rhode Island|SC Caroline du Sud|SD Dakota du Sud|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginie|WA Washington|WV Virginie-Occidentale|WI Wisconsin|WY Wyoming'.split('|').map(x => [x.slice(0, 2), x.slice(3)]));
// Réservoir : case de la fiche (camion ou autocaravane), « 189 L » ou « 50 gal » ; sinon 189 L
const tankFromFiche = () => {
  const f = fiche(), mh = /^[ABC]$/.test(f.rigType || '');
  const s = String((mh ? f.mhTank : f.truckTank) || '').replace(',', '.'), m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  const v = +m[1] * (/gal/i.test(s) ? 3.785 : 1);
  return v >= 30 && v <= 1500 ? Math.round(v) : 0;
};
const tankL = () => tankFromFiche() || FUEL.tankL;
const lPer100 = () => useReal() && fstats.lPer100 ? Math.round(fstats.lPer100 * 10) / 10 : settings.lPer100 || (isGas() ? FUEL.lPer100Gas : FUEL.lPer100);
const priceL = () => useReal() && fstats.priceL ? fstats.priceL : isGas() ? FUEL.priceGas : FUEL.priceCad;
// Distance maximale par jour (réglable) ; un tronçon peut être accepté plus long (route facile)
const maxKm = () => settings.maxKmDay || 400;
const tooLong = (leg, s) => leg.provider !== 'ferry' && leg.km > maxKm() && !s.extra?.longOk;
const fuelKm = () => tankL() * FUEL.threshold / (lPer100() / 100);

// ---------- Carte ----------
// rotate : extension leaflet-rotate (carte orientée « route devant » en mode conduite), sans gestes de rotation
const map = L.map('map', { zoomControl: false, worldCopyJump: true, zoomSnap: 0.25, rotate: true, rotateControl: false, touchRotate: false, shiftKeyRotate: false });
// Les icônes grossissent avec le zoom de la carte (×1 à zoom 6, jusqu'à ×2,2 de près)
const scaleIcons = () => map.getContainer().style.setProperty('--k', Math.min(2.2, Math.max(1, 1 + (map.getZoom() - 6) * 0.2)).toFixed(2));
map.on('zoom zoomend', scaleIcons);
// OSM et CARTO refusent les tuiles sans « Referer » (fichier ouvert en local) : on passe par Esri
const baseMaps = {
  plan: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' }),
  sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' }),
};
baseMaps[settings.baseMap] ? baseMaps[settings.baseMap].addTo(map) : baseMaps.plan.addTo(map);

// Terres publiques des États-Unis (service public du Bureau of Land Management) : où le camping
// libre (« dispersed camping ») est généralement permis. Tuiles disponibles jusqu'au zoom 14.
const publicLands = L.tileLayer('https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/{z}/{y}/{x}',
  { maxNativeZoom: 14, maxZoom: 19, opacity: 0.55, attribution: '© BLM' });

const layers = {
  lines: L.layerGroup().addTo(map),
  stations: L.layerGroup().addTo(map),
  pois: L.layerGroup().addTo(map),
  guides: L.layerGroup().addTo(map),
  fuel: L.layerGroup().addTo(map),
  ends: L.layerGroup().addTo(map),
  b: L.layerGroup().addTo(map),
  c: L.layerGroup().addTo(map),
  preview: L.layerGroup().addTo(map),
  detour: L.layerGroup().addTo(map),
  voice: L.layerGroup().addTo(map),   // v3.03 : tracé du guidage vocal après un nouveau calcul
  clear: L.layerGroup().addTo(map),
  trail: L.layerGroup().addTo(map),
  tolls: L.layerGroup().addTo(map),   // v2.00 : 💲 routes à péage
  grades: L.layerGroup().addTo(map),  // v2.49 : ⛰ pentes raides
  lieux: L.layerGroup().addTo(map),   // v2.54 : 📍 Lieux CapRoute (communauté)
};
const markers = new Map();   // id d'étape → marqueur Leaflet
let legs = [];               // legs[i] : tronçon de steps[i] à steps[i+1]
let fuelPts = [];
let stations = [];
let pois = [];
let clearances = [];

function markerIcon(s, n) {
  const cls = s.type === 'dest' ? 'mk dest' : 'mk ' + s.type;
  const label = s.type === 'start' ? '⌂' : s.type === 'dest' ? '★' : s.nights === 0 ? '📍' : n;
  const size = s.type === 'dest' ? 32 : 26;
  return L.divIcon({ className: '', html: `<div class="${cls}">${label}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

// Itinéraire dans Google Maps (application si installée) : vers l'adresse saisie, sinon vers le point de l'étape
const goUrl = s => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(s.extra?.addr?.trim() || `${s.lat},${s.lng}`);

// Position GPS saisie à la main : « 48.4284, -123.3656 », « 48.4284 N 123.3656 O »,
// degrés-minutes-secondes « 48°25'42"N 123°21'56"W » ou lien Google Maps (…@48.42,-123.36…)
const gpsText = s => `${(+s.lat).toFixed(5)}, ${(+s.lng).toFixed(5)}`;
function parseGps(str) {
  const t = String(str || '').trim();
  const at = t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|destination|ll)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i);
  let lat, lng;
  if (at) { lat = +at[1]; lng = +at[2]; }
  else if (/[^\d\s.,;°'′″"+\-NSEWO]/i.test(t)) return null;   // v2.67 : seulement des chiffres et symboles GPS (« J5T 3K9 » ou « 45 rue X, app 3 » ne sont pas des positions)
  else {
    // Chaque coordonnée : nombre signé, puis minutes / secondes facultatives, puis lettre N S E W O facultative
    const re = /([-+]?\d+(?:[.,]\d+)?)\s*°?\s*(?:(\d+(?:[.,]\d+)?)\s*['′]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:["″]|''))?\s*([NSEWO])?/gi;
    const parts = [...t.matchAll(re)].filter(m => m[0].trim());
    if (parts.length < 2) return null;
    const val = m => {
      const num = x => x ? +x.replace(',', '.') : 0;
      let v = Math.abs(num(m[1])) + num(m[2]) / 60 + num(m[3]) / 3600;
      if (m[1].startsWith('-') || /[SWO]/i.test(m[4] || '')) v = -v;
      return v;
    };
    lat = val(parts[0]); lng = val(parts[1]);
    // « 123.36 O, 48.42 N » : longitude écrite en premier
    if (/[EWO]/i.test(parts[0][4] || '') && /[NS]/i.test(parts[1][4] || '')) [lat, lng] = [lng, lat];
  }
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
const GPS_HELP = 'Exemples : 48.4284, -123.3656 · 48°25\'42"N 123°21\'56"W · lien Google Maps';

// Choix de rechange d'une étape (extra.alts) : autres campings ou boondocks si l'endroit prévu est
// complet ou ne convient pas au rig. { name, lat?, lng?, addr?, note? }
const altGo = a => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(a.addr || (a.lat != null ? `${a.lat},${a.lng}` : a.name));
function altsHtml(s, i) {
  const alts = s.extra?.alts || [];
  return `<details class="alts"${alts.length ? ' open' : ''}><summary>🔁 Choix de rechange${alts.length ? ` (${alts.length})` : ''}</summary>
    ${alts.map((a, k) => `<div class="alt"><b>${k + 1}.</b><div>${esc(a.name)}
      <small>${a.lat != null ? `${fmt(hav(s, a))} km de l’étape` : ''}${a.addr ? ` · ${esc(a.addr)}` : ''}${a.note ? ` · ${esc(a.note)}` : ''}</small></div>
      <a class="btn sm" href="${altGo(a)}" target="_blank" rel="noopener" title="Itinéraire dans Google Maps">🧭</a>
      <button class="btn sm" onclick="act('altUse', ${i}, ${k})" title="En faire l’endroit prévu (l’actuel passe en rechange)">⇄</button>
      <button class="btn sm" onclick="if (confirm('Retirer ce choix de rechange ?')) act('altDel', ${i}, ${k})" title="Retirer">✕</button></div>`).join('')}
    <div class="alt-add"><input id="altName" placeholder="Nom (camping, BLM…)">
      <input id="altWhere" placeholder="GPS ou adresse (facultatif)" title="${esc(GPS_HELP)}">
      <button class="btn sm" onclick="act('altAdd', ${i}, [document.getElementById('altName').value, document.getElementById('altWhere').value])">Ajouter</button></div>
  </details>`;
}

// « Placer après » : déplacer l'étape n'importe où dans le voyage (une nouvelle étape près de Montréal
// peut tomber sur le retour de mars plutôt qu'au départ de juin)
function placeAfterHtml(i, onchange = `act('moveAfter', ${i}, +this.value)`) {
  const steps = trip.steps, last = steps.length - 1;
  const opts = steps.map((x, j) => j === i || j === last ? ''
    : `<option value="${j}"${j === i - 1 ? ' selected' : ''}>${j ? j + '. ' : '⌂ '}${esc(x.name.split(',')[0])} (${arrival(j).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' })})</option>`).join('');
  return `<label class="after">Placer après <select onchange="${onchange}">${opts}</select></label>`;
}

// ---------- ⛴ Traversées connues : la route passe par les quais (route + traversée + route) ----------
function ferryHtml(i) {
  const s = trip.steps[i], e = s.extra || {};
  const cur = !e.ferry ? '' : e.ferryFrom && e.ferryTo
    ? FERRY_ROUTES.map(r => r.join('-')).find(k => { const [a, b] = k.split('-'); return FERRY_PORTS[a].name === e.ferryFrom.name && FERRY_PORTS[b].name === e.ferryTo.name; }) || 'auto'
    : 'auto';
  const opt = (v, t) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
  return `<label style="display:block">⛴ Pour arriver ici : <select style="width:auto" onchange="act('ferryRoute', ${i}, this.value)">
    ${opt('', 'route seulement')}
    ${opt('auto', 'traversier (quais choisis automatiquement)')}
    ${FERRY_ROUTES.map(([a, b]) => opt(a + '-' + b, `traversier ${FERRY_PORTS[a].name} → ${FERRY_PORTS[b].name}`)).join('')}
</select></label>`;
}

function popupHtml(i) {
  const s = trip.steps[i], prev = trip.steps[i - 1], leg = legs[i - 1];
  const km = !prev || !leg ? 'Point de départ'
    : leg.provider === 'ferry' ? `⛴ Traversier depuis ${esc(prev.name.split(',')[0])}`
    : leg.ferry ? `${fmt(leg.km)} km de route + ⛴ ${esc(leg.ferryFrom)} → ${esc(leg.ferryTo)}${leg.h ? ' · ' + fmtH(leg.h) : ''} depuis ${esc(prev.name.split(',')[0])}`
    : `${fmt(leg.km)} km${leg.h ? ' · ' + fmtH(leg.h) : ''} depuis ${esc(prev.name.split(',')[0])}`;
  const canType = isNight(s);
  return `<div class="pop">
    <span class="chip ${s.type}">${TYPE_LABEL[s.type]}</span>
    <input value="${esc(s.name)}" onchange="act('rename', ${i}, this.value)">
    <div>${km}</div>
    ${i ? ferryHtml(i) : ''}
    ${i && (hgvOn() || s.extra?.direct) && !s.extra?.ferry ? `<label style="display:block" title="Pour ce tronçon : calcul de base (OSRM) au lieu du profil poids lourds, qui fait parfois des détours absurdes. Les ponts bas restent vérifiés.">
      <input type="checkbox"${s.extra?.direct ? ' checked' : ''} onchange="act('direct', ${i}, this.checked)"> 🛣️ Route directe pour arriver ici (sans détour « poids lourds »)</label>` : ''}
    ${milestoneHtml(i)}${s.extra?.note ? `<div class="src">ℹ ${esc(s.extra.note)}</div>` : ''}${s.type !== 'start' ? ioSummary(s) : ''}
    ${leg && leg.provider !== 'ferry' && leg.km > maxKm() ? `<label style="display:block"><input type="checkbox" ${s.extra?.longOk ? 'checked' : ''} onchange="act('longOk', ${i}, this.checked)">
      Tronçon long accepté (${fmt(leg.km)} km, route facile)</label>` : ''}
    <div>${s.type === 'start' ? 'Départ' : 'Arrivée'} : <input type="date" style="width:auto" value="${toIso(arrival(i))}" onchange="act('date', ${i}, this.value)"></div>
    ${canType ? placeAfterHtml(i) : ''}
    ${canType ? `<div>${s.nights === 0 ? '📍 <b>Arrêt de visite</b> (sans nuit) · ' : ''}Nuits ici : <b>${s.nights}</b>
      <button class="btn sm" onclick="act('nights', ${i}, -1)">−</button>
      <button class="btn sm" onclick="act('nights', ${i}, 1)">+</button></div>` : ''}
    ${s.type !== 'start' ? `<div class="resv"><label><input type="checkbox" ${s.extra?.reserved ? 'checked' : ''} onchange="act('reserve', ${i}, this.checked)">
      📌 Réservation (date et nuits fixes)</label>
      ${s.extra?.reserved ? `<input placeholder="Camping, n° de réservation…" value="${esc(s.extra.resName || '')}" onchange="act('resName', ${i}, this.value)">` : ''}</div>` : ''}
    ${isNight(s) ? resvHtml(i) : ''}
    ${s.type !== 'start' ? altsHtml(s, i) : ''}
    ${isNight(s) || s.extra?.ferry ? `<div class="money">💲
      ${isNight(s) ? `<label>Prévu/nuit <input type="number" inputmode="numeric" min="0" step="1" placeholder="${s.type === 'c' ? settings.campRate : 0}" value="${s.extra?.price ?? ''}" onchange="act('money', ${i}, ['price', this.value])"></label>
      <label>Payé <input type="number" inputmode="decimal" min="0" step="0.01" value="${s.extra?.paid ?? ''}" onchange="act('money', ${i}, ['paid', this.value])"></label>` : ''}
      ${s.extra?.ferry ? `<label>⛴ Prévu <input type="number" inputmode="numeric" min="0" step="1" placeholder="${settings.ferryRate}" value="${s.extra?.ferryCost ?? ''}" onchange="act('money', ${i}, ['ferryCost', this.value])"></label>
      <label>⛴ Payé <input type="number" inputmode="decimal" min="0" step="0.01" value="${s.extra?.ferryPaid ?? ''}" onchange="act('money', ${i}, ['ferryPaid', this.value])"></label>` : ''}</div>` : ''}
    ${s.type !== 'start' ? stepNotesHtml(s, i) : ''}
    ${s.type !== 'start' ? `<details class="journal"${s.extra?.journal ? ' open' : ''}><summary>📔 Journal${s.extra?.journal ? ' ✔' : ''}</summary>
      <textarea rows="3" placeholder="Souvenirs, coups de cœur, à éviter, conseils pour la prochaine fois…" onchange="act('journal', ${i}, this.value)">${esc(s.extra?.journal || '')}</textarea></details>` : ''}
    ${s.type !== 'start' ? `<div class="addr"><input placeholder="Adresse (camping, rue, ville…)" value="${esc(s.extra?.addr || '')}" onchange="act('addr', ${i}, this.value)">
      <a class="btn sm" href="${goUrl(s)}" target="_blank" rel="noopener" title="Itinéraire dans Google Maps">🧭 Y aller</a></div>` : ''}
    <label class="gps">GPS <input value="${gpsText(s)}" title="${esc(GPS_HELP)}" onchange="act('gps', ${i}, this.value)"></label>
    ${s.type !== 'start' ? `<label style="display:block;margin-top:4px"><input type="checkbox" ${leaveRigAt(s) ? 'checked' : ''} onchange="act('leaveRig', ${i}, this.checked)">
      La fifth wheel peut rester sur place <span class="src">(découvertes à ${stopRadiusKm(s)} km)</span></label>` : ''}
    <div class="row">
      ${canType ? `<button class="btn sm" onclick="act('type', ${i})">→ ${s.type === 'b' ? 'Camping' : 'Boondock'}</button>` : ''}
      <button class="btn sm" onclick="act('nuit', ${i})">Nuitée →</button>
      ${s.type !== 'start' ? `<button class="btn sm" onclick="openDiscover(${i})">🧭 Découvrir →</button>` : ''}
      ${canType ? `<button class="btn sm" onclick="act('del', ${i})">Supprimer</button>` : ''}
      ${s.type === 'dest' && canDel(s) ? `<button class="btn sm" onclick="ctxDel('${s.id}')">🗑 Supprimer l’arrivée</button>` : ''}
    </div>
  </div>`;
}

// v2.15 : voyage vierge (départ et destination encore « à changer ») : aucun tracé ni recherche le long du trajet
const BLANK_AT = [[45.50, -73.57], [33.66, -114.21]];   // positions de blankSteps() (store.js)
function isBlankTrip() {
  return trip.steps.length === 2 && trip.steps.every((s, i) => /\(à changer\)\s*$/.test(s.name || '')
    && Math.abs(s.lat - BLANK_AT[i][0]) < 1e-4 && Math.abs(s.lng - BLANK_AT[i][1]) < 1e-4);
}
let markersBlank = null;   // v2.18 : état « vidé » au dernier dessin des étapes
function renderMarkers() {
  ['ends', 'b', 'c'].forEach(k => layers[k].clearLayers());
  markers.clear();
  // v2.18 : voyage vidé : aucun point sur la carte (les étapes se choisissent dans la liste)
  const blank = markersBlank = isBlankTrip();
  let n = 0;
  trip.steps.forEach((s, i) => {
    if (isNight(s) && s.nights > 0) n++;
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s, n), draggable: !settings.lockSteps, title: s.name });
    m.bindPopup(() => popupHtml(trip.steps.indexOf(s)), { minWidth: 230 });
    m.on('drag', e => previewDrag(trip.steps.indexOf(s), e.target.getLatLng()));
    m.on('dragend', async e => {
      // v1.76 : posée sur la route la plus proche, comme une nouvelle étape
      const { p } = await snapToRoad(e.target.getLatLng());
      s.lat = p.lat; s.lng = p.lng;
      layers.preview.clearLayers();
      saveTrip(); recompute(); renderMarkers();
      undoToast(`Étape « ${s.name.split(',')[0]} » déplacée`);
    });
    // v1.76 / v2.86 : clic droit (ou appui long) sur une étape → Ouvrir / Déplacer / Placer après / Supprimer
    m.on('contextmenu', e => {
      L.DomEvent.stop(e);
      map.closePopup();
      const pt = e.originalEvent?.touches?.[0] || e.originalEvent || {};
      showStepCtx(s, pt.clientX ?? e.containerPoint.x, pt.clientY ?? e.containerPoint.y);
    });
    if (!blank) m.addTo(isNight(s) ? layers[s.type] : layers.ends);
    markers.set(s.id, m);
  });
}

// Pendant un glissement : lignes droites pointillées vers les étapes voisines
function previewDrag(i, ll) {
  layers.preview.clearLayers();
  const pts = [trip.steps[i - 1], { lat: ll.lat, lng: ll.lng }, trip.steps[i + 1]].filter(Boolean).map(p => [p.lat, p.lng]);
  L.polyline(pts, { color: '#b4733d', weight: 3, dashArray: '6 6' }).addTo(layers.preview);
}

// Tracé redessiné seulement s'il a changé (changer des nuits ou le type d'une étape n'y touche pas)
let drawnKey = [];
function renderLines() {
  const blank = isBlankTrip();
  if (blank !== markersBlank) renderMarkers();   // v2.18 : montrer ou cacher départ et destination
  const key = blank ? ['blank'] : legs.flatMap(l => [l.coords, l.provider]);
  const same = key.length === drawnKey.length && key.every((k, i) => k === drawnKey[i]);
  drawnKey = key;
  if (!same) layers.lines.clearLayers();
  layers.fuel.clearLayers();
  if (!same && !blank) legs.flatMap(leg => leg.parts || [leg]).forEach(leg => {
    const style = leg.provider === 'ferry' ? { color: '#3d6fb4', weight: 3, opacity: .9, dashArray: '2 8' }
      : leg.provider === 'estimate' ? { color: '#777', weight: 3, opacity: .8, dashArray: '6 8', className: 'rtEst' }
      : leg.provider === 'ors-car' ? { color: '#b4733d', weight: 4, opacity: .9, className: 'rtCar' }
      : { color: '#222', weight: 4, opacity: .8, className: 'rtMain' };   // v2.77 : couleurs de nuit dans app.css (.stage.night)
    L.polyline(leg.coords, style).addTo(layers.lines);
  });
  if (!same) { renderTolls(); renderGrades(); }

  // Pleins prévus : décomptés depuis le dernier plein complet réel s'il est près du trajet
  const real = lastFullOnRoute();
  fuelPts = blank ? [] : pointsAlong(legs, fuelKm(), real ? real.km : 0);
  // v2.17 : voyage vidé : on retire aussi ce qui avait été trouvé le long de l'ancien trajet (stations, passages bas, attraits)
  if (blank) { stations = []; pois = []; clearances = []; }
  fuelPts.forEach((p, k) => {
    const a = trip.steps[p.leg], b = trip.steps[p.leg + 1];
    L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: '<div class="fu"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .bindPopup(`<div class="pop"><b>■ Plein #${k + 1}</b><div>km ~${fmt(p.km)} · réservoir à 50 %</div>
        ${real ? `<div class="src">Compté depuis votre plein du ${esc(real.fill.at.slice(0, 10))}${real.fill.place ? ' (' + esc(real.fill.place) + ')' : ''}</div>` : ''}
        <div class="src">Entre ${esc(a.name.split(',')[0])} et ${esc(b.name.split(',')[0])}. Chercher une station facile dans un rayon de 30 km.</div>
        <div class="row"><button class="btn sm" onclick="openView('fuel')">Détails carburant →</button></div></div>`)
      .addTo(layers.fuel);
  });

  renderList();
  renderTripTitle();
  renderCalendar();
  queueKpis();
  renderFuelTable();
  if (blank || !legs.some(l => l.pending)) renderStations();   // v3.04 : stations recalculées une fois le trajet complet
  renderClearances();
  renderPois();
  renderStatus();
  if (blank) {
    $('routeStatus').textContent = 'Choisissez votre départ et votre destination'; $('routeStatus').className = 'chip';
    [layers.lines, layers.stations, layers.pois, layers.fuel, layers.clear, layers.tolls, layers.grades, chainLayer, campLayer, coeLayer, bcrLayer].forEach(l => { try { l.clearLayers(); } catch {} });
    return;
  }
  loadStations();
  loadClearances();
  loadPois();
  // v3.04 : campings, chaînes, Corps et BC Rec refiltrés seulement si le tracé a changé (pas pour un nombre de nuits)
  // et une fois le trajet complet (pendant le calcul, chaque tronçon reçu relançait tout : très lent sur tablette)
  if (!same && !legs.some(l => l.pending)) { queueChains(); queueCamps(); queueCoe(); queueBcr(); }
}

// v2.00 : 💲 routes à péage (ORS extras.tollways ou classes « toll » d'OSRM), surlignées en or
const TOLL_NOTE = 'Le prix dépend du nombre d’essieux : avec votre VR, comptez souvent 2 à 3 fois le prix d’une auto. Certains péages n’ont pas de guichet : la plaque est photographiée (ou lue par un transpondeur comme E-ZPass), puis vous payez en ligne ou recevez une facture par la poste. Données OpenStreetMap : il peut en manquer.';
// v2.79 : « Lévis, QC » → Lévis ; « Hamilton Avenue, Saint-Jean, NL » → Saint-Jean (la rue n'aide pas à se situer)
const townOf = n => { const p = String(n || '').split(',').map(x => x.trim()); return (p.length > 2 ? p[p.length - 2] : p[0]).replace(/\s*\(.*\)$/, ''); };
const ferryIcon = L.divIcon({ className: '', html: '<div class="toll">⛴</div>', iconSize: [22, 22], iconAnchor: [11, 11] });
const tollIcon = L.divIcon({ className: '', html: '<div class="toll">💲</div>', iconSize: [22, 22], iconAnchor: [11, 11] });
function renderTolls() {
  layers.tolls.clearLayers();
  legs.forEach((leg, i) => (leg.tolls || []).forEach(t => {
    const a = trip.steps[i], b = trip.steps[i + 1];
    const pop = `<div class="pop"><b>💲 Route à péage</b> · ~${fmt(t.km)} km
      <div class="src">Sur votre trajet ${esc(townOf(a.name))} → ${esc(townOf(b.name))}</div>
      <div>Coût estimé pour votre VR : ≈ ${fmt(t.km * settings.tollRate)} $ (entre ${fmt(t.km * settings.tollRate * TOLL_LOW)} et ${fmt(t.km * settings.tollRate * TOLL_HIGH)} $)</div>
      <div class="src">${TOLL_NOTE}</div>
      <div class="src">Pour l’éviter : ⚙ Paramètres › 🚛 Route poids lourd › cochez « Éviter les routes à péage ».</div></div>`;
    L.polyline(t.c, { color: '#e0a800', weight: 8, opacity: .55 }).bindPopup(pop, { minWidth: 220 }).addTo(layers.tolls);
    L.marker(t.c[0], { icon: tollIcon, title: `Péage ~${fmt(t.km)} km`, zIndexOffset: 1200 }).bindPopup(pop, { minWidth: 220 }).addTo(layers.tolls);
  }));
  // v2.79 : ⛴ traversiers que le trajet calculé emprunte (pas des péages)
  legs.forEach((leg, i) => (leg.ferries || []).forEach(f => {
    const a = trip.steps[i], b = trip.steps[i + 1];
    const pop = `<div class="pop"><b>⛴ Traversier</b> · ~${fmt(f.km)} km sur l’eau
      <div class="src">Sur votre trajet ${esc(townOf(a.name))} → ${esc(townOf(b.name))}</div>
      <div>Le trajet calculé prend ce traversier. Ce n’est pas une route à péage : c’est une traversée en bateau, à payer à part.</div>
      <div class="src">Réservez votre place avec le VR : le prix dépend de la longueur totale (camion + VR) et de la hauteur. Les grandes traversées affichent souvent complet l’été.</div></div>`;
    L.polyline(f.c, { color: '#3d6fb4', weight: 4, opacity: .9, dashArray: '2 8' }).bindPopup(pop, { minWidth: 220 }).addTo(layers.tolls);
    L.marker(f.c[0], { icon: ferryIcon, title: `Traversier ~${fmt(f.km)} km`, zIndexOffset: 1200 }).bindPopup(pop, { minWidth: 220 }).addTo(layers.tolls);
  }));
}
// v2.49 : ⛰ pentes raides (v2.56 : côte ≥ 1,5 km, moyenne ≥ 5 %, au moins 1 km à ≥ 6 %, dénivelé ≥ 100 m), calculées avec l'altitude du trajet ORS
const GRADE_NOTE = 'Estimation d’après un modèle de terrain (pas les panneaux) : un pont ou un tunnel peut fausser la pente. Fiez-vous à la signalisation ; en descente, rapport inférieur et frein moteur.';
const gradeIcon = g => L.divIcon({ className: '', html: `<div class="grade${Math.abs(g.pct) >= 8 ? ' hi' : ''}">${g.pct < 0 ? '⬇' : '⬆'}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] });
function renderGrades() {
  layers.grades.clearLayers();
  legs.forEach((leg, i) => (leg.grades || []).forEach(g => {
    const a = trip.steps[i], b = trip.steps[i + 1], hi = Math.abs(g.pct) >= 8;
    const pop = `<div class="pop"><b>⛰ ${g.pct < 0 ? 'Descente' : 'Montée'} ~${fmt(Math.abs(g.pct))} %</b> sur ~${fmt(g.len)} km
      <div>Dénivelé : ${g.drop > 0 ? '+' : ''}${fmt(g.drop)} m · pente max. sur 1 km : ~${fmt(Math.abs(g.max))} %</div>
      <div class="src">Entre ${esc(a.name.split(',')[0])} et ${esc(b.name.split(',')[0])}, à ~${fmt(g.km)} km du départ du tronçon</div>
      <div class="src">${GRADE_NOTE}</div></div>`;
    L.polyline(g.c, { color: hi ? '#c62828' : '#e67e00', weight: 8, opacity: .6 }).bindPopup(pop, { minWidth: 220 }).addTo(layers.grades);
    L.marker(g.c[0], { icon: gradeIcon(g), title: `${g.pct < 0 ? 'Descente' : 'Montée'} ~${fmt(Math.abs(g.pct))} %`, zIndexOffset: 1150 }).bindPopup(pop, { minWidth: 220 }).addTo(layers.grades);
  }));
}
function gradeSummary() {
  const road = legs.filter(l => l.provider !== 'ferry' && l.provider !== 'estimate' && !l.pending);
  const waiting = road.filter(l => l.grades === undefined).length, blind = road.filter(l => l.grades == null).length - waiting;
  if (waiting) return { text: `⛰ Pentes… ${road.length - waiting}/${road.length}`, cls: '' };
  if (road.length && blind === road.length) return { text: '⛰ Pentes : avec la clé route poids lourd seulement', cls: '' };
  const segs = road.flatMap(l => l.grades || []), down = segs.filter(g => g.pct < 0).length, hi = segs.filter(g => Math.abs(g.pct) >= 8).length;
  const more = blind ? ` · ${blind} tronçon(s) non vérifié(s)` : '';
  return segs.length ? { text: `⛰ ${segs.length} pente${segs.length > 1 ? 's' : ''} raide${segs.length > 1 ? 's' : ''} (${down} descente${down > 1 ? 's' : ''}${hi ? ` · ${hi} ≥ 8 %` : ''})${more}`, cls: hi ? 'x' : 'b' }
    : { text: '⛰ Aucune pente raide' + more, cls: blind ? '' : 'c' };
}

// v2.02 : coût estimé = km × settings.tollRate ($ CA/km) ; fourchette ×0,55 à ×1,65 (ponts et tunnels à prix fixe sous-évalués)
const TOLL_LOW = 0.55, TOLL_HIGH = 1.65;
function tollKm() {
  const segs = legs.flatMap(l => l.tolls || []);
  return { n: segs.length, km: segs.reduce((s, t) => s + t.km, 0), known: legs.some(l => Array.isArray(l.tolls)) };
}
const tollCost = km => { const c = km * settings.tollRate; return c ? ` · ≈ ${fmt(c)} $ (${fmt(c * TOLL_LOW)}–${fmt(c * TOLL_HIGH)} $)` : ''; };
function tollSummary() {
  const road = legs.filter(l => l.provider !== 'ferry' && l.provider !== 'estimate' && !l.pending);
  const waiting = road.filter(l => l.tolls === undefined).length, blind = road.filter(l => l.tolls === null).length;
  if (waiting) return { text: `💲 Péages… ${road.length - waiting}/${road.length}`, cls: '' };
  if (road.length && blind === road.length) return { text: '💲 Péages : avec la clé ORS seulement', cls: '' };
  const segs = road.flatMap(l => l.tolls || []), km = segs.reduce((s, t) => s + t.km, 0);
  const more = blind ? ` · ${blind} tronçon(s) non vérifié(s)` : '';
  if (settings.avoidTolls) return segs.length
    ? { text: `💲 Péages évités · ${segs.length} route${segs.length > 1 ? 's' : ''} à péage inévitable${segs.length > 1 ? 's' : ''} · ${fmt(km)} km${tollCost(km)}${more}`, cls: 'b' }
    : { text: '💲 Péages évités' + more, cls: 'c' };
  return segs.length ? { text: `💲 ${segs.length} route${segs.length > 1 ? 's' : ''} à péage · ${fmt(km)} km${tollCost(km)}${more}`, cls: 'b' } : { text: '💲 Aucune route à péage' + more, cls: blind ? '' : 'c' };
}

let linesQueued = false;
function queueRenderLines() {
  if (linesQueued) return;
  linesQueued = true;
  // setTimeout plutôt que requestAnimationFrame : ce dernier est suspendu quand la page est cachée
  // v3.04 : 300 ms : les tronçons qui arrivent ensemble sont dessinés en une seule fois
  setTimeout(() => { linesQueued = false; renderLines(); }, 300);
}

// ---------- Calcul des tronçons ----------
let routeGen = 0, routeErrors = 0, orsWarned = false;
function recompute() {
  const gen = ++routeGen;
  routeErrors = 0;
  const opts = routeOpts();
  legs = trip.steps.slice(1).map((b, i) => cachedOrEstimate(trip.steps[i], b, opts));
  renderLines();
  if (isBlankTrip()) return;   // v2.15 : rien à calculer tant que départ et destination sont « à changer »
  fetchMissing(trip.steps, opts, {
    onLeg: (i, leg) => { legs[i] = leg; queueRenderLines(); },
    onError: (i, e) => { routeErrors++; legs[i].pending = false; console.warn('Tronçon', i, e); queueRenderLines(); },
    isStale: () => gen !== routeGen,
  }).then(() => {
    // Tronçons refusés (limite de débit, réseau) : nouvel essai une minute plus tard
    if (routeErrors && gen === routeGen) setTimeout(() => { if (gen === routeGen) recompute(); }, 65000);
    // v1.85 : ORS a refusé (clé, quota…) : tracé OSRM de secours, on le dit une fois par ouverture
    if (routing.lastOrsError && !orsWarned) {
      orsWarned = true;
      const why = /fetch|network/i.test(routing.lastOrsError) ? (settings.orsKey ? 'clé invalide ou pas de réseau' : 'pas de réseau') : routing.lastOrsError.slice(0, 80);
      undoToast(settings.orsKey ? `Clé ORS refusée (${why}) : route tracée sans le gabarit VR. Vérifiez la clé dans ⚙ Paramètres.`
        : `Calcul poids lourd CapRoute indisponible (${why}) : route tracée sans le gabarit VR pour l’instant.`, false);
    }
    clearOrsError();
  });
}

function renderStatus() {
  const total = legs.length;
  const pending = legs.filter(l => l.pending).length;
  const p = providerOf(routeOpts());
  const el = $('routeStatus');
  if (pending) {
    el.textContent = `Calcul du trajet… ${total - pending}/${total} tronçons`;
    el.className = 'chip';
  } else if (routeErrors) {
    el.textContent = `${routeErrors} tronçon(s) non calculé(s) · estimation`;
    el.className = 'chip x';
  } else {
    el.textContent = p === 'ors' ? 'Trajet poids lourd (ORS)' : 'Trajet auto (OSRM) · sans restrictions VR';
    el.className = 'chip ' + (p === 'ors' ? 'c' : 'b');
  }
  $('provName').textContent = PROVIDER_LABEL[p];
  const next = fuelPts[0];
  $('hudFuel').textContent = next ? `${fuelPts.length} pleins · 1er à ~${fmt(next.km)} km` : 'Aucun plein requis';
  const sp = stationProgress(legs);
  const easy = stations.filter(s => s.level === 1).length;
  $('hudSt').textContent = sp.done < sp.total
    ? `⛽ Stations… ${sp.done}/${sp.total} tronçons${stationErrors ? ` · ${stationErrors} en erreur` : ''}`
    : `⛽ ${stations.filter(s => s.level).length} stations ${fuelWord()} · ${easy} faciles`;
  const real = clearances.filter(c => c.level !== 'green');   // v2.07 : les ✔ verts ne comptent pas
  const cp = clearanceProgress(legs), danger = real.filter(c => c.danger).length;
  $('hudClear').textContent = !settings.vehicle.heightM ? '⚠ Passages bas : inscrire la hauteur (Équipement)'
    : cp.done < cp.total
    ? `⚠ Passages bas… ${cp.done}/${cp.total}${clearErrors ? ` · ${clearErrors} en erreur` : ''}`
    : `⚠ ${real.length} passage(s) bas${danger ? ` · ${danger} trop bas` : ''}`;
  $('hudClear').className = 'chip' + (danger ? ' x' : '');
  const ts = tollSummary();
  $('hudToll').textContent = ts.text; $('hudToll').className = 'chip ' + ts.cls;
  const gs = gradeSummary();
  $('hudGrade').textContent = gs.text; $('hudGrade').className = 'chip ' + gs.cls;
  const pp = poiProgress(legs);
  $('hudPoi').textContent = pp.done < pp.total
    ? `🧭 Découvertes… ${pp.done}/${pp.total} tronçons${poiErrors ? ` · ${poiErrors} en erreur` : ''}`
    : `🧭 ${pois.filter(p => p.mode !== 'check').length} découvertes`;
}

// ---------- Découvertes : sentiers, points de vue, musées, histoire (OpenStreetMap) ----------
// En pause : le serveur Overpass public n'arrive pas à répondre à ces requêtes (délais, 502).
// Les lieux déjà en cache restent affichés ; à réactiver quand la recherche sera découpée autrement.
const POI_OSM_ENABLED = false;
$('hudPoi').hidden = !POI_OSM_ENABLED;
let poiBusy = false, poiErrors = 0;
async function loadPois() {
  if (!POI_OSM_ENABLED) return;
  if (poiBusy || legs.some(l => l.pending)) return;   // attendre le trajet complet
  const pp = poiProgress(legs);
  if (pp.done === pp.total) return;
  poiBusy = true;
  poiErrors = 0;
  const snapshot = legs.slice();
  await fetchMissingPois(snapshot, trip.steps, {
    onLeg: () => { renderPois(); renderStatus(); },
    onError: (i, e) => { poiErrors++; console.warn('Découvertes, tronçon', i, e); renderStatus(); },
    isStale: () => legs.length !== snapshot.length || legs.some((l, i) => l !== snapshot[i]),
  });
  poiBusy = false;
  setTimeout(loadPois, poiErrors ? 60000 : 0);
}

const POI_MODE = {
  stop: 'Autour de l\'étape',
  route: 'En route · accessible au rig',
  check: 'En route · accès rig à vérifier',
};
const poiShown = p => (p.mode !== 'check' || $('poiCheck').checked)
  && document.querySelector(`[data-poi=${p.c}]`)?.checked;

const poiIcon = p => {
  const size = p.notable ? 24 : 20;
  return L.divIcon({ className: '', html: `<div class="poi${p.notable ? ' star' : ''}${p.mode === 'check' ? ' check' : ''}">${CATS[p.c].icon}</div>`,
    iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
};

function poiAccess(p) {
  if (p.mode === 'stop') {
    const s = trip.steps[p.stop];
    return `À ${p.dStop.toFixed(1).replace('.', ',')} km de ${esc(s.name.split(',')[0])}${leaveRigAt(s) ? ' · fifth wheel laissée sur place' : ' · avec le rig ou en camion seul'}`;
  }
  const off = `à ${p.off.toFixed(1).replace('.', ',')} km du trajet (km ~${fmt(p.km)})`;
  if (p.rigParking) return `${off} · stationnement grand véhicule à proximité`;
  if (p.mode === 'route') return `${off} · halte en bordure de route`;
  return `${off} · accès avec le rig non confirmé`;
}

function poiPopup(p) {
  const wiki = wikiLink(p);
  return `<div class="pop">
    <span class="chip">${CATS[p.c].icon} ${CATS[p.c].label}</span>${p.notable ? ' <span class="chip" title="Article Wikipédia / Wikidata">⭐ reconnu</span>' : ''}
    <div><b>${esc(p.n)}</b></div>
    <div class="src">${POI_MODE[p.mode]}<br>${poiAccess(p)}</div>
    ${p.d ? `<div class="src">${esc(p.d)}</div>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewPoi('${p.id}')">Vue satellite</button>
      ${wiki ? `<a class="btn sm" target="_blank" rel="noopener" href="${wiki}">Wikipédia ↗</a>` : ''}
      ${p.web ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(p.web)}">Site ↗</a>` : ''}
    </div>
  </div>`;
}

function renderPois() {
  pois = poisAlong(legs, trip.steps);
  layers.pois.clearLayers();
  pois.filter(poiShown).forEach(p => {
    L.marker([p.lat, p.lng], { icon: poiIcon(p), title: p.n, zIndexOffset: p.notable ? 300 : 100 })
      .bindPopup(() => poiPopup(p), { minWidth: 230 })
      .addTo(layers.pois);
  });
  if ($('decouv').classList.contains('on')) renderDiscoverLists();
}
document.querySelectorAll('[data-poi]').forEach(cb => cb.onchange = renderPois);
$('publicLands').onchange = e => {
  e.target.checked ? publicLands.addTo(map) : map.removeLayer(publicLands);
  $('publicLegend').hidden = !e.target.checked;
};
$('poiCheck').onchange = renderPois;

window.viewPoi = id => {
  const p = pois.find(x => x.id === id);
  if (!p) return;
  openView('map');
  if (!viewBefore) viewBefore = { base: settings.baseMap, center: map.getCenter(), zoom: map.getZoom() };
  tempSat();
  showBack();
  map.flyTo([p.lat, p.lng], 16, { duration: .8 });
  setTimeout(() => layers.pois.eachLayer(m => { if (m.getLatLng().equals([p.lat, p.lng])) m.openPopup(); }), 900);
};

// ---------- iOverlander (export personnel, synchronisé en privé) ----------
// Des milliers de points : dessinés sur un canevas, et seulement à partir du zoom 8
const IO_MIN_ZOOM = 8;
const ioRenderer = L.canvas({ padding: 0.5 });
const ioLayer = L.layerGroup();
const ioGroupOn = g => document.querySelector(`[data-io=${g}]`)?.checked;
// Pastille ronde de la couleur de la catégorie, avec son icône (⛺ 🏕 💧 🚽…), dessinée sur le canevas
// (des milliers de points : pas d'éléments HTML). Taille selon le zoom ; anneau orange = gros équipement.
const ioRadius = () => { const z = map.getZoom(); return z >= 13 ? 13 : z >= 11 ? 11 : z >= 10 ? 9 : 7; };
// Une icône emoji se dessine lentement (fillText) : chaque icône est dessinée une fois par taille dans
// une petite image réutilisée, et seulement pour les points à l'écran (sinon la carte gelait des secondes).
const ioSprites = new Map();
function ioSprite(icon, r) {
  const key = icon + r;
  if (!ioSprites.has(key)) {
    const px = Math.round(r * 1.15), size = px * 2, dpr = window.devicePixelRatio || 1;
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(size * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.font = `${px}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(icon, size / 2, size / 2 + 1);
    ioSprites.set(key, { c, size });
  }
  return ioSprites.get(key);
}
const IoMarker = L.CircleMarker.extend({
  _updatePath() {
    this._renderer._updateCircle(this);
    const ctx = this._renderer._ctx, p = this._point, r = this._radius;
    if (!ctx || !this.options.icon || r < 8 || this._empty()) return;
    const { c, size } = ioSprite(this.options.icon, r);
    ctx.drawImage(c, p.x - size / 2, p.y - size / 2, size, size);
  },
});
// « Gros équipement seulement » : les nuits non marquées big rig friendly sont cachées (services et avertissements restent)
const ioShown = x => !settings.ioBigOnly || BY_K[x[3]]?.g !== 'night' || x[4] === 1;

function ioPopup(x) {
  const c = BY_K[x[3]], p = { lat: x[0], lng: x[1] };
  let near = -1, d = Infinity;
  trip.steps.forEach((s, i) => { const k = hav(s, p); if (k < d) { d = k; near = i; } });
  return `<div class="pop">
    <span class="chip" style="border-color:${c.color};color:${c.color}">${c.icon} ${c.label}</span>
    <div><b>${esc(x[2] || 'Sans nom')}</b></div>
    ${x[4] === 1 ? '<div>🚛 Gros équipement (big rig friendly)</div>' : ''}
    <div class="src">À ${fmt(d)} km de ${esc(trip.steps[near].name.split(',')[0])} · source : iOverlander</div>
    ${c.g === 'night' ? favBtn({ name: x[2] || c.label, lat: x[0], lng: x[1], note: c.label + (x[4] === 1 ? ' · 🚛 gros équipement' : '') + ' · iOverlander' }) : ''}
    ${c.g === 'night' && trip.steps[near].type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(x[2] || c.label))}, '${x[0]}, ${x[1]}'])">🔁 Choix de rechange pour ${esc(trip.steps[near].name.split(',')[0])}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${x[0]}, ${x[1]}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/@${x[0]},${x[1]},300m/data=!3m1!1e3">Google Maps ↗</a>
    </div>
    <div class="row">
      ${x[2] ? `<button class="btn sm" data-copy="${esc(x[2])}" onclick="copyTxt(this)">📋 Copier le nom</button>` : ''}
      <button class="btn sm" data-copy="${x[0]}, ${x[1]}" onclick="copyTxt(this)">📋 Copier le GPS</button>
    </div>
    <div class="src">À coller dans la recherche de l’application iOverlander pour lire les commentaires.</div>
  </div>`;
}

function renderIo() {
  ioLayer.clearLayers();
  const list = getIo();
  $('ioCount').textContent = list.length ? `(${fmt(list.length)})` : '(aucun : importer dans ⚙)';
  $('ioInfo').textContent = list.length ? `${fmt(list.length)} lieux sur cet appareil` : '';
  $('ioBigOnly').checked = !!settings.ioBigOnly;
  $('ioBigNote').textContent = settings.ioBigOnly ? `${fmt(ioBigCount())} lieux marqués 🚛` : '';
  // v3.04 : un même lieu inscrit deux fois dans iOverlander (même type, même nom, à ~100 m) n'est dessiné qu'une fois
  const dup = new Set();
  list.forEach(x => {
    const c = BY_K[x[3]];
    if (!c || !ioGroupOn(c.g) || !ioShown(x)) return;
    const dk = `${x[3]}|${(x[2] || '').trim().toLowerCase()}|${x[0].toFixed(3)}|${x[1].toFixed(3)}`;
    if (dup.has(dk)) return;
    dup.add(dk);
    const big = x[4] === 1;
    new IoMarker([x[0], x[1]], { renderer: ioRenderer, radius: ioRadius(), icon: c.icon, color: big ? '#ff8f00' : '#fff', weight: big ? 3 : 1.5, fillColor: c.color, fillOpacity: .9 })
      .bindPopup(() => ioPopup(x), { minWidth: 220 })
      .addTo(ioLayer);
  });
  toggleIo();
  if ($('decouv').classList.contains('on')) renderDiscoverLists();
}
const toggleIo = () => {
  const show = map.getZoom() >= IO_MIN_ZOOM;
  if (show && !map.hasLayer(ioLayer)) ioLayer.addTo(map);
  if (!show && map.hasLayer(ioLayer)) map.removeLayer(ioLayer);
};
map.on('zoomend', () => {
  toggleIo();
  const r = ioRadius();
  ioLayer.eachLayer(m => m.getRadius() !== r && m.setRadius(r));
});
document.querySelectorAll('[data-io]').forEach(cb => cb.onchange = renderIo);
$('ioBigOnly').onchange = e => { settings.ioBigOnly = e.target.checked; saveSettings(); renderIo(); };
onIoChange(renderIo);

// ---------- Nuits possibles : Walmart, relais routiers, grandes chaînes (OpenStreetMap) ----------
const CHAIN_MIN_ZOOM = 7;
const chainLayer = L.layerGroup();
const chainOn = k => document.querySelector(`[data-chain=${k}]`)?.checked;

function chainPopup(x) {
  const c = CHAINS[x[2]], p = { lat: x[0], lng: x[1] };
  let near = -1, d = Infinity;
  trip.steps.forEach((s, i) => { const k = hav(s, p); if (k < d) { d = k; near = i; } });
  const name = x[3] || c.label;
  return `<div class="pop">
    <span class="chip" style="border-color:${c.color};color:${c.color}">${c.icon} ${c.label}</span>
    <div><b>${esc(name)}</b></div>
    <div class="src">⚠ ${c.tip}</div>
    ${x[2] === 'p' ? `<div>⛽ ${x[4] ? `<b>${x[4]} voie${x[4] > 1 ? 's' : ''} VR</b>` : '<b>Voies VR</b>'}${x[5]?.includes('d') ? ' · 🚽 vidange' : ''}${x[5]?.includes('p') ? ' · 🔥 propane' : ''}${x[6] ? ` · 🅿 ${x[6]} places VR` : ''}</div>${x[7] ? `<div class="src">${esc(x[7])}</div>` : ''}` : ''}
    <div class="src">À ${fmt(d)} km de ${esc(trip.steps[near].name.split(',')[0])} · source : ${c.src || 'OpenStreetMap'}</div>
    ${trip.steps[near].type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(name))}, '${x[0]}, ${x[1]}'])">🔁 Choix de rechange pour ${esc(trip.steps[near].name.split(',')[0])}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${x[0]}, ${x[1]}, 18)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${x[0]},${x[1]}">Google Maps ↗</a>
    </div>
  </div>`;
}

function renderChains() {
  chainLayer.clearLayers();
  if (isBlankTrip()) return;   // v2.17 : voyage vidé
  const list = chainsNear(legs, trip.steps);
  if (!list) { $('chainCount').textContent = ''; return; }
  const counts = {};
  list.forEach(x => {
    const c = CHAINS[x[2]];
    if (!c) return;
    counts[x[2]] = (counts[x[2]] || 0) + 1;
    if (!chainOn(x[2])) return;
    // Pilot / Flying J avec voies VR : vrai marqueur (au-dessus des pastilles diesel), gros et bordé de noir
    const m = x[2] === 'p'
      ? L.marker([x[0], x[1]], { zIndexOffset: 900, icon: L.divIcon({ className: '', html: `<div class="pilot-pin">${c.icon}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }) })
      : new IoMarker([x[0], x[1]], { renderer: ioRenderer, radius: Math.max(ioRadius(), 9), icon: c.icon, color: '#fff', weight: 2, fillColor: c.color, fillOpacity: .95 });
    m.bindPopup(() => chainPopup(x), { minWidth: 230 }).addTo(chainLayer);
  });
  document.querySelectorAll('[data-chain]').forEach(cb => {
    const n = cb.parentElement.querySelector('.src');
    if (n) n.textContent = counts[cb.dataset.chain] ? `(${counts[cb.dataset.chain]})` : '';
  });
  $('chainCount').textContent = `(${fmt(list.length)} près du trajet)`;
  toggleChains();
}
const toggleChains = () => {
  const show = map.getZoom() >= CHAIN_MIN_ZOOM;
  if (show && !map.hasLayer(chainLayer)) chainLayer.addTo(map);
  if (!show && map.hasLayer(chainLayer)) map.removeLayer(chainLayer);
};
// Le trajet change souvent pendant son calcul : on attend qu'il se calme avant de refiltrer
let chainTimer = 0;
const queueChains = () => { clearTimeout(chainTimer); chainTimer = setTimeout(renderChains, 1500); };
map.on('zoomend', () => {
  toggleChains();
  const r = Math.max(ioRadius(), 9);
  chainLayer.eachLayer(m => m.getRadius && m.getRadius() !== r && m.setRadius(r));
});
document.querySelectorAll('[data-chain]').forEach(cb => cb.onchange = renderChains);
loadChains().then(queueChains).catch(e => console.warn('Chaînes : fichier introuvable', e));

// ---------- Campings et parcs VR, privés et publics (OpenStreetMap) ----------
const CAMP_MIN_ZOOM = 8;
const campLayer = L.layerGroup();
const campOn = k => document.querySelector(`[data-camp=${k}]`)?.checked;
const campWho = () => document.querySelector('[name=campWho]:checked')?.value || 'all';

// Campings sans nom dans OpenStreetMap : nom « Parc VR sans nom », adresse approximative (gardée dans campings.json
// pour ceux près du trajet, sinon demandée une fois à OpenStreetMap à l'ouverture de la fiche)
const campName = x => x[3] || `${CAMP_KINDS[x[2]]?.label || 'Camping'} sans nom${x[8] ? ' – ' + x[8] : ''}`;
let nnSeq = 0;
function nnCheck(x) {
  const id = 'nn' + (++nnSeq);
  if (x[8] == null) setTimeout(async () => {
    try {
      const u = 'https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat: x[0], lon: x[1], format: 'jsonv2', zoom: 17, 'accept-language': 'fr' });
      const r = await fetch(u).then(r => r.json()), a = r.address || {};
      x[8] = [a.road, a.city || a.town || a.village || a.hamlet || a.county, (a['ISO3166-2-lvl4'] || '').split('-')[1]].filter(Boolean).join(', ');
    } catch { x[8] = ''; }
    const el = $(id);
    if (el) el.textContent = x[8] ? '📍 Près de : ' + x[8] : '📍 Adresse introuvable';
  }, 50);
  return `<div class="src" id="${id}">📍 ${x[8] ? 'Près de : ' + esc(x[8]) : x[8] === '' ? 'Adresse introuvable' : 'Recherche de l’adresse…'}</div>
    <div class="src">⚠ Sans nom dans OpenStreetMap : souvent un petit terrain privé, un stationnement de VR ou un parc de maisons mobiles. Vérifiez (vue satellite, Google Maps, téléphone) avant d’y aller.</div>`;
}
function campPopup(x) {
  const c = CAMP_KINDS[x[2]], p = { lat: x[0], lng: x[1] }, flags = x[6] || '';
  let near = -1, d = Infinity;
  trip.steps.forEach((s, i) => { const k = hav(s, p); if (k < d) { d = k; near = i; } });
  const name = campName(x), nn = x[3] ? '' : nnCheck(x);
  const who = flags.includes('p') ? 'Public' : flags.includes('x') ? 'Privé' : '';
  const serv = [...flags].map(f => CAMP_FLAGS[f]).filter(Boolean).join(' · ');
  return `<div class="pop">
    <span class="chip" style="border-color:${c.color};color:${c.color}">${c.icon} ${c.label}${who ? ' · ' + who : ''}</span>
    <div><b>${esc(name)}</b></div>
    ${nn}
    ${x._also?.length ? `<div class="src">Aussi dans ce parc : ${x._also.map(esc).join(' · ')}</div>` : ''}
    ${serv ? `<div>${serv}</div>` : ''}
    ${x[7] ? `<div>📏 Longueur max. : ${esc(x[7])}</div>` : ''}
    ${x[4] ? `<div>📞 <a href="tel:${esc(x[4].replace(/[^\d+]/g, ''))}">${esc(x[4])}</a></div>` : ''}
    ${x[5] ? `<div>🌐 <a href="${esc(x[5])}" target="_blank" rel="noopener">Site web ↗</a></div>` : ''}
    <div class="src">⚠ Vérifier la place pour 55 pi (camion + fifth wheel) et l'ouverture en saison.</div>
    ${favBtn({ name, lat: x[0], lng: x[1], note: [who, serv].filter(Boolean).join(' · '), web: x[5] || '', tel: x[4] || '' })}
    <div class="src">À ${fmt(d)} km de ${esc(trip.steps[near].name.split(',')[0])} · source : OpenStreetMap</div>
    ${trip.steps[near].type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(name))}, '${x[0]}, ${x[1]}'])">🔁 Choix de rechange pour ${esc(trip.steps[near].name.split(',')[0])}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${x[0]}, ${x[1]}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}%20${x[0]},${x[1]}">Google Maps ↗</a>
    </div>
  </div>`;
}

// v3.05 : un même parc inscrit en plusieurs boucles dans OpenStreetMap (ex. Darlington : Hilltop, Cliffside,
// Lakeside) : un seul point, les autres boucles nommées dans la fiche. Même nom, même nom avant « - » ou même
// page web, à moins de 2 km.
const campBase = x => (x[3] || '').split(/\s+[-–—:]\s+/)[0].trim().toLowerCase();
const campWeb = x => (x[5] || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase();
function campMerge(list) {
  if (!list) return list;
  const G = 0.03, grid = new Map(), out = [];
  list.forEach(x => {
    const i = Math.floor(x[0] / G), j = Math.floor(x[1] / G), b = campBase(x), w = campWeb(x);
    let twin = null;
    for (let di = -1; di <= 1 && !twin; di++) for (let dj = -1; dj <= 1 && !twin; dj++) {
      twin = (grid.get((i + di) * 100000 + j + dj) || []).find(o => o[2] === x[2] && hav({ lat: o[0], lng: o[1] }, { lat: x[0], lng: x[1] }) <= 2
        && ((x[3] && x[3] === o[3]) || (b && b === campBase(o) && b !== (x[3] || '').trim().toLowerCase()) || (w.includes('/') && w === campWeb(o))));
    }
    if (twin) { if (x[3] && x[3] !== twin[3] && !twin._also.includes(x[3])) twin._also.push(x[3]); return; }
    x._also = [];
    out.push(x);
    const k = i * 100000 + j;
    (grid.get(k) || grid.set(k, []).get(k)).push(x);
  });
  return out;
}

function renderCamps() {
  campLayer.clearLayers();
  if (isBlankTrip()) return;   // v2.17 : voyage vidé
  const list = campMerge(campsNear(legs, trip.steps));
  if (!list) { $('campCount').textContent = ''; return; }
  const who = campWho(), counts = {};
  list.forEach(x => {
    const c = CAMP_KINDS[x[2]], f = x[6] || '';
    if (!c) return;
    counts[x[2]] = (counts[x[2]] || 0) + 1;
    if (!campOn(x[2]) || (who === 'x' && !f.includes('x')) || (who === 'p' && !f.includes('p'))) return;
    new IoMarker([x[0], x[1]], { renderer: ioRenderer, radius: Math.max(ioRadius(), 9), icon: c.icon, color: f.includes('e') ? '#ffd54f' : '#fff', weight: 2, fillColor: c.color, fillOpacity: .95 })
      .bindPopup(() => campPopup(x), { minWidth: 230 })
      .addTo(campLayer);
  });
  document.querySelectorAll('[data-camp]').forEach(cb => {
    const n = cb.parentElement.querySelector('.src');
    if (n) n.textContent = counts[cb.dataset.camp] ? `(${counts[cb.dataset.camp]})` : '';
  });
  $('campCount').textContent = `(${fmt(list.length)} près du trajet)`;
  toggleCamps();
}
const toggleCamps = () => {
  const show = map.getZoom() >= CAMP_MIN_ZOOM;
  if (show && !map.hasLayer(campLayer)) campLayer.addTo(map);
  if (!show && map.hasLayer(campLayer)) map.removeLayer(campLayer);
};
let campTimer = 0;
const queueCamps = () => { clearTimeout(campTimer); campTimer = setTimeout(renderCamps, 1600); };
map.on('zoomend', () => {
  toggleCamps();
  const r = Math.max(ioRadius(), 9);
  campLayer.eachLayer(m => m.getRadius() !== r && m.setRadius(r));
});
document.querySelectorAll('[data-camp], [name=campWho]').forEach(cb => cb.onchange = renderCamps);
loadCamps().then(queueCamps).catch(e => console.warn('Campings : fichier introuvable', e));

// ---------- 🏛 Campings du Corps of Engineers (recreation.gov), à 40 km du trajet ----------
const COE_MIN_ZOOM = 6, COE_COLOR = '#1565c0';
const coeLayer = L.layerGroup();
const coePrice = x => x[6] == null ? '' : x[6] === x[7] || x[7] == null ? `${x[6]} $ US / nuit` : `${x[6]} à ${x[7]} $ US / nuit`;
function coePopup(x) {
  const { i: near, d } = nearestStep({ lat: x[0], lng: x[1] }), st = trip.steps[near], city = esc(st.name.split(',')[0]);
  const note = ['Corps of Engineers', x[3], coePrice(x), 'recreation.gov'].filter(Boolean).join(' · ');
  return `<div class="pop">
    <span class="chip" style="border-color:${COE_COLOR};color:${COE_COLOR}">🏛 Corps of Engineers · public</span>
    <div><b>${esc(x[2])}</b></div>
    <div>${esc(x[3])}${x[4] ? ', ' + esc(x[4]) : ''}</div>
    ${coePrice(x) ? `<div>💲 ${coePrice(x)}</div>` : ''}
    <div>📅 <a href="https://www.recreation.gov/camping/campgrounds/${esc(x[5])}" target="_blank" rel="noopener">Fiche et réservation (recreation.gov) ↗</a></div>
    ${resvPlaceHtml({ name: `${x[2]} (Corps of Engineers), ${x[3]}`, lat: x[0], lng: x[1] })}
    <div class="src">⚠ Plusieurs ferment l'hiver : vérifier la saison et la place pour 55 pi.</div>
    ${favBtn({ name: x[2] + ' (Corps of Engineers)', lat: x[0], lng: x[1], note, web: 'https://www.recreation.gov/camping/campgrounds/' + x[5] })}
    <div class="src">À ${fmt(d)} km de ${city}</div>
    ${st.type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(x[2]))}, '${x[0]}, ${x[1]}'])">🔁 Choix de rechange pour ${city}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${x[0]}, ${x[1]}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${x[0]},${x[1]}">Google Maps ↗</a>
    </div>
  </div>`;
}
function renderCoe() {
  coeLayer.clearLayers();
  if (isBlankTrip()) return;   // v2.17 : voyage vidé
  const list = coeNear(legs, trip.steps);
  if (!list) { $('coeCount').textContent = ''; return; }
  list.forEach(x => new IoMarker([x[0], x[1]], { renderer: ioRenderer, radius: Math.max(ioRadius(), 9), icon: '🏛', color: '#fff', weight: 2, fillColor: COE_COLOR, fillOpacity: .95 })
    .bindPopup(() => coePopup(x), { minWidth: 230 }).addTo(coeLayer));
  $('coeCount').textContent = `(${fmt(list.length)})`;
  toggleCoe();
}
const toggleCoe = () => {
  const show = $('coeShow').checked && map.getZoom() >= COE_MIN_ZOOM;
  if (show && !map.hasLayer(coeLayer)) coeLayer.addTo(map);
  if (!show && map.hasLayer(coeLayer)) map.removeLayer(coeLayer);
};
let coeTimer = 0;
const queueCoe = () => { clearTimeout(coeTimer); coeTimer = setTimeout(renderCoe, 1700); };
map.on('zoomend', () => {
  toggleCoe();
  const r = Math.max(ioRadius(), 9);
  coeLayer.eachLayer(m => m.getRadius() !== r && m.setRadius(r));
});
$('coeShow').onchange = toggleCoe;
loadCoe().then(queueCoe).catch(e => console.warn('Corps of Engineers : fichier introuvable', e));

// ---------- 🌲 Sites de loisirs de la C.-B. (Recreation Sites and Trails BC) ----------
const BCR_MIN_ZOOM = 7, BCR_COLOR = '#2e7d32';
const bcrLayer = L.layerGroup();
const BCR_ACC = { v: '🚐 Accessible en VR', 2: '🚙 Route 2 roues motrices (VR : à vérifier)', 4: '⛔ 4x4 seulement', t: '🥾 Sentier, bateau ou avion', '?': '❔ Accès non précisé (voir la fiche complète)' };
const BCR_FEE = { p: 'Payant (selon la description)', g: 'Gratuit', u: 'Gratuit probable (entretenu par les usagers)', '': 'Frais à vérifier' };
const bcrUrl = x => 'https://www.sitesandtrailsbc.ca/resource/' + encodeURIComponent(x[11]);
function bcrPopup(x) {
  const { i: near, d } = nearestStep({ lat: x[0], lng: x[1] }), st = trip.steps[near], city = esc(st.name.split(',')[0]);
  const note = ['Site BC Rec', x[3], `${x[4]} sites`, BCR_FEE[x[7]] || '', BCR_ACC[x[5]] || ''].filter(Boolean).join(' · ');
  return `<div class="pop">
    <span class="chip" style="border-color:${BCR_COLOR};color:${BCR_COLOR}">🌲 Site de loisirs C.-B. · public</span>
    <div><b>${esc(x[2])}</b></div>
    <div>${esc(x[3])}, C.-B. · ${x[4]} site${x[4] > 1 ? 's' : ''} de camping</div>
    <div>${BCR_ACC[x[5]] || ''}</div>
    <div>💲 ${BCR_FEE[x[7]] || BCR_FEE['']}${x[6] === 'm' ? ' · entretenu (souvent un gardien)' : x[6] === 'u' ? ' · entretenu par les usagers' : ''}</div>
    ${x[8] ? `<div style="color:#b71c1c">⚠ Avis : ${esc(x[8])}</div>` : ''}
    ${x[9] ? `<div>🧰 ${esc(x[9])}</div>` : ''}
    ${x[10] ? `<div>🎯 ${esc(x[10])}</div>` : ''}
    <div>📄 <a href="${bcrUrl(x)}" target="_blank" rel="noopener">Fiche complète (Sites and Trails BC, en anglais) ↗</a></div>
    <div class="src">⚠ Premier arrivé, premier servi en général. Chemins forestiers souvent étroits : vérifier l'accès et la place pour 55 pi.</div>
    ${favBtn({ name: x[2] + ' (site BC Rec)', lat: x[0], lng: x[1], note, web: bcrUrl(x) })}
    <div class="src">À ${fmt(d)} km de ${city}</div>
    ${st.type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(x[2]))}, '${x[0]}, ${x[1]}'])">🔁 Choix de rechange pour ${city}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${x[0]}, ${x[1]}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${x[0]},${x[1]}">Google Maps ↗</a>
    </div>
    <div class="src">Source : Recreation Sites and Trails BC, données ouvertes de la C.-B. (Open Government Licence – BC)</div>
  </div>`;
}
function renderBcr() {
  bcrLayer.clearLayers();
  if (isBlankTrip()) return;   // v2.17 : voyage vidé
  const list = bcrNear(legs, trip.steps);
  if (!list) { $('bcrCount').textContent = ''; return; }
  list.forEach(x => new IoMarker([x[0], x[1]], { renderer: ioRenderer, radius: Math.max(ioRadius(), 9), icon: '🌲', color: '#fff', weight: 2, fillColor: x[5] === 'v' ? BCR_COLOR : '#81c784', fillOpacity: .95 })
    .bindPopup(() => bcrPopup(x), { minWidth: 230 }).addTo(bcrLayer));
  $('bcrCount').textContent = `(${fmt(list.length)})`;
  toggleBcr();
}
const toggleBcr = () => {
  const show = $('bcrShow').checked && map.getZoom() >= BCR_MIN_ZOOM;
  if (show && !map.hasLayer(bcrLayer)) bcrLayer.addTo(map);
  if (!show && map.hasLayer(bcrLayer)) map.removeLayer(bcrLayer);
};
let bcrTimer = 0;
const queueBcr = () => { clearTimeout(bcrTimer); bcrTimer = setTimeout(renderBcr, 1900); };
map.on('zoomend', () => {
  toggleBcr();
  const r = Math.max(ioRadius(), 9);
  bcrLayer.eachLayer(m => m.getRadius() !== r && m.setRadius(r));
});
$('bcrShow').onchange = toggleBcr;
loadBcr().then(queueBcr).catch(e => console.warn('Sites BC Rec : fichier introuvable', e));

// ---------- 📅 Aide à la réservation (dates de l'itinéraire + paramètres du rig, lien vers le bon site) ----------
function resvInfo(i) {
  const s = trip.steps[i], a = arrival(i);
  return { s, arr: toIso(a), dep: toIso(addDays(a, s.nights)), nights: s.nights };
}
// v1.98 : résumé des paramètres du RV / VR (les champs vides sont omis)
function resvLine(p) {
  const eq = RESV_EQUIP[p.equip]?.[0] || '', amps = RESV_AMPS[p.amps]?.[0] || '';
  const parts = [[eq, p.trailerFt ? p.trailerFt + ' pi' : '', p.totalFt ? `(total ${p.totalFt} pi)` : ''].filter(Boolean).join(' '), amps,
    p.adults ? `${p.adults} adulte${p.adults > 1 ? 's' : ''}` : '', p.pets ? `${p.pets} animal${p.pets > 1 ? 'aux' : ''}` : ''].filter(Boolean);
  return parts.length ? esc(parts.join(' · ')) : 'Équipement › Pour les réservations à remplir';
}
// v2.46 : type de VR et longueurs tirés de la fiche Équipement (plus de doublon dans ⚙ Paramètres)
function resvP() {
  const t = equip?.rigType || '', mh = t === 'A' || t === 'B' || t === 'C';
  const own = Math.round(parseLen(mh ? equip.mhLength : equip?.rvLength) / FT);
  const tot = settings.vehicle.lengthM > 0 ? Math.round(settings.vehicle.lengthM / FT) : 0;
  return { ...settings.resv,
    equip: t === '5w' ? 'fifth' : t === 'B' ? 'van' : mh ? 'motor' : settings.resv.equip,
    trailerFt: own || settings.resv.trailerFt, totalFt: tot || own || settings.resv.totalFt };
}
function resvHtml(i) {
  const { s, arr, dep, nights } = resvInfo(i), p = resvP();
  const sites = resvSites(s, coeAll());
  const eq = RESV_EQUIP[p.equip]?.[0] || '', amps = RESV_AMPS[p.amps]?.[0] || '';
  return `<details class="resv-help"><summary>📅 Réserver cet endroit</summary>
    <div>Du <b>${shortDate(parseIso(arr))}</b> au <b>${shortDate(parseIso(dep))}</b> (${nights} nuit${nights > 1 ? 's' : ''})</div>
    <div class="src">${resvLine(p)} ·
      <a href="#" onclick="openResvSettings(); return false">modifier les paramètres</a></div>
    <button class="btn sm" onclick="resvCopy(${i}, this)">📋 Copier les infos de réservation</button>
    <div class="row">${sites.map(([t, u]) => `<a class="btn sm" target="_blank" rel="noopener" href="${esc(u)}">${esc(t)} ↗</a>`).join('')}</div>
    <div class="src">Collez les infos dans le site de réservation (dates, longueur, électricité…). Après la réservation, cochez « 📌 Réservation » ci-dessus et notez le numéro.</div>
  </details>`;
}
window.resvCopy = async (i, btn) => {
  const { s, arr, dep, nights } = resvInfo(i);
  const txt = resvText(s, arr, dep, nights, resvP());
  try { await navigator.clipboard.writeText(txt); btn.textContent = '✔ Copié'; }
  catch { prompt('Copiez ce texte :', txt); }
};
// Même aide pour un endroit hors itinéraire (camping du Corps, favori) : dates choisies dans la fiche,
// proposées d'après l'étape la plus proche.
const resvPlaces = [];
function resvPlaceHtml(pl) {
  const k = resvPlaces.push(pl) - 1, { i: near } = nearestStep(pl), st = trip.steps[near];
  const nights = isNight(st) ? st.nights : 1, p = resvP();
  const eq = RESV_EQUIP[p.equip]?.[0] || '', amps = RESV_AMPS[p.amps]?.[0] || '';
  const sites = resvSites(pl, coeAll());
  return `<details class="resv-help"><summary>📅 Réserver cet endroit</summary>
    <div>Arrivée <input type="date" id="resvA${k}" style="width:auto" value="${toIso(arrival(near))}">
      Nuits <input type="number" inputmode="numeric" id="resvN${k}" min="1" max="60" style="width:56px" value="${nights}"></div>
    <div class="src">Dates proposées d'après l'étape la plus proche (${esc(st.name.split(',')[0])}).</div>
    <div class="src">${resvLine(p)} ·
      <a href="#" onclick="openResvSettings(); return false">modifier les paramètres</a></div>
    <button class="btn sm" onclick="resvCopyPlace(${k}, this)">📋 Copier les infos de réservation</button>
    <div class="row">${sites.map(([t, u]) => `<a class="btn sm" target="_blank" rel="noopener" href="${esc(u)}">${esc(t)} ↗</a>`).join('')}</div>
  </details>`;
}
window.resvCopyPlace = async (k, btn) => {
  const pl = resvPlaces[k], a = $('resvA' + k)?.value, n = Math.max(1, parseInt($('resvN' + k)?.value) || 1);
  if (!pl || !a) return;
  const txt = resvText(pl, a, toIso(addDays(parseIso(a), n)), n, resvP());
  try { await navigator.clipboard.writeText(txt); btn.textContent = '✔ Copié'; }
  catch { prompt('Copiez ce texte :', txt); }
};
// Bouton « Copier » générique : le texte est dans data-copy
window.copyTxt = async btn => {
  const txt = btn.dataset.copy, label = btn.textContent;
  try { await navigator.clipboard.writeText(txt); btn.textContent = '✔ Copié'; setTimeout(() => { btn.textContent = label; }, 1500); }
  catch { prompt('Copiez ce texte :', txt); }
};
window.openResvSettings = () => { openView('equip'); setTimeout(() => $('resvBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100); };
// Équipement › 📅 Pour les réservations : chaque champ data-resv modifie settings.resv (v2.46 : déplacé de ⚙ Paramètres)
const fillResv = () => document.querySelectorAll('[data-resv]').forEach(el => {
  const v = settings.resv[el.dataset.resv];
  if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
});
fillResv();
document.querySelectorAll('[data-resv]').forEach(el => {
  el.onchange = () => {
    const k = el.dataset.resv;
    settings.resv[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Math.max(0, parseFloat(el.value) || 0)) : el.value;
    saveSettings(); rigTouched();
  };
});

// ---------- ⭐ Mes campings favoris (toujours visibles, synchronisés) ----------
const favLayer = L.layerGroup().addTo(map);
const favIcon = L.divIcon({ className: 'fav-ico', html: '⭐', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -12] });
// Étoile rouge : favori « à ne pas manquer » (f.color === 'red')
const favIconRed = L.divIcon({ className: 'fav-ico red', html: '★', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -12] });
// v2.22 : étoile « Nathalie » (blanche depuis v2.23) (f.color === 'nath'), plus grosse, au-dessus des autres
const favIconNath = L.divIcon({ className: 'fav-ico nath', html: '★', iconSize: [38, 38], iconAnchor: [19, 19], popupAnchor: [0, -14] });
const favStar = f => f.color === 'red' ? '<span class="star-red">★</span>' : f.color === 'nath' ? '<span class="star-nath">★</span>' : '⭐';
const FAV_COLORS = [['', '⭐ Étoile dorée'], ['red', '<span class="star-red">★</span> Étoile rouge'], ['nath', '<span class="star-nath">★</span> Nathalie']];
// Données des boutons ⭐ des fiches (trop longues pour un attribut onclick)
const favPending = new Map();
function favBtn(f) {
  const key = `${f.lat},${f.lng}`;
  favPending.set(key, f);
  const on = favAt(f.lat, f.lng);
  return `<button class="btn sm fav-btn${on ? ' on' : ''}" onclick="favToggle('${key}')">${on ? '⭐ Dans mes favoris (retirer)' : '☆ Ajouter à mes campings favoris'}</button>`;
}
window.favToggle = key => {
  const f = favPending.get(key), on = f && favAt(f.lat, f.lng);
  if (!f) return;
  if (on) delFav(on.id); else addFav(f);
  map.closePopup();
};
function favPopup(f) {
  const { i: near, d } = nearestStep(f), st = trip.steps[near], city = esc(st.name.split(',')[0]);
  return `<div class="pop">
    <span class="chip" style="border-color:#f9a825;color:#b07800">${favStar(f)} Mon favori${f.color === 'red' ? ' · à ne pas manquer' : f.color === 'nath' ? ' · choix de Nathalie' : ''}</span>
    <div><b>${esc(f.name)}</b></div>
    ${f.note ? `<div>${esc(f.note)}</div>` : ''}
    ${f.tel ? `<div>📞 <a href="tel:${esc(f.tel.replace(/[^\d+]/g, ''))}">${esc(f.tel)}</a></div>` : ''}
    ${f.web ? `<div>🌐 <a href="${esc(f.web)}" target="_blank" rel="noopener">Site web ↗</a></div>` : ''}
    ${resvPlaceHtml(f)}
    <div class="src">${f.lat.toFixed(5)}, ${f.lng.toFixed(5)} · à ${fmt(d)} km de ${city}</div>
    ${st.type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(f.name))}, '${f.lat}, ${f.lng}'])">🔁 Choix de rechange pour ${city}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="favNote('${f.id}')">✏ Note</button>
      <button class="btn sm" onclick="lieuFromFav('${f.id}')">📍 Partager avec la communauté</button>
      ${FAV_COLORS.filter(([c]) => c !== (f.color || '')).map(([c, l]) => `<button class="btn sm" onclick="favColor('${f.id}', '${c}')">${l}</button>`).join('')}
      <button class="btn sm" onclick="viewAt(${f.lat}, ${f.lng}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}">Y aller ↗</a>
      <button class="btn sm" onclick="if (confirm('Retirer ce camping de mes favoris ?')) favDel('${f.id}')">✕</button>
    </div>
  </div>`;
}
window.favNote = id => {
  const f = getFavs().find(x => x.id === id);
  if (!f) return;
  const note = prompt('Note pour ' + f.name, f.note || '');
  if (note !== null) editFav(id, { note: note.trim().slice(0, 600) });
};
window.favDel = id => { delFav(id); map.closePopup(); };
window.favColor = (id, c) => {
  const f = getFavs().find(x => x.id === id);
  if (f) editFav(id, { color: c ?? (f.color === 'red' ? '' : 'red') });
  map.closePopup();
};
// v2.88 : menu du clic droit d'une étoile
function favCtxHtml(f) {
  const st = trip.steps, last = st.length - 1, { i: near } = nearestStep(f), city = esc(st[near].name.split(',')[0]);
  const ll = L.latLng(f.lat, f.lng), d = (a, b) => L.latLng(a.lat, a.lng).distanceTo(b.lat != null ? L.latLng(b.lat, b.lng) : b);
  let best = 0, bestCost = Infinity;
  for (let j = 0; j < last; j++) { const c = d(st[j], ll) + d(st[j + 1], ll) - d(st[j], st[j + 1]); if (c < bestCost) { bestCost = c; best = j; } }
  const add = isBlankTrip() ? '' : st.slice(0, last).map((x, j) =>
    `<div class="mi${j === best ? ' best' : ''}" onclick="event.stopPropagation(); favToTrip('${f.id}', ${j})">${j ? j + '. ' : '⌂ '}${esc(x.name.split(',')[0])} <small>${shortDate(arrival(j))}${j === best ? ' · le plus court' : ''}</small></div>`).join('');
  const colors = FAV_COLORS.map(([c, l]) => `<div class="mi${c === (f.color || '') ? ' cur' : ''}" onclick="event.stopPropagation(); hideStepCtx(); favColor('${f.id}', '${c}')">${c === (f.color || '') ? '✓ ' : ''}${l}</div>`).join('');
  return `<div class="mh">${favStar(f)} ${esc(f.name)}</div>
    <div class="mi" onclick="favOpen('${f.id}')">📂 Ouvrir la fiche</div>
    ${add ? `<div class="mi has" onclick="ctxSub(this, event)" onmouseenter="ctxSub(this)">➕ Ajouter au voyage après <span class="arr">▸</span><div class="sub">${add}</div></div>` : ''}
    ${!isBlankTrip() && st[near].type !== 'start' ? `<div class="mi" onclick="hideStepCtx(); act('altAdd', ${near}, [${esc(JSON.stringify(f.name))}, '${f.lat}, ${f.lng}']); undoToast('🔁 Choix de rechange ajouté à ${city}', false)">🔁 Choix de rechange pour ${city}</div>` : ''}
    <div class="sep"></div>
    <div class="mi" onclick="hideStepCtx(); favMove('${f.id}')">✋ Déplacer l’étoile</div>
    <div class="mi" onclick="hideStepCtx(); favNote('${f.id}')">✏ Note</div>
    <div class="mi has" onclick="ctxSub(this, event)" onmouseenter="ctxSub(this)">🎨 Couleur de l’étoile <span class="arr">▸</span><div class="sub">${colors}</div></div>
    <div class="sep"></div>
    <div class="mi" onclick="hideStepCtx(); window.open('https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}', '_blank', 'noopener')">🧭 Y aller (Google Maps)</div>
    <div class="mi" onclick="hideStepCtx(); window.open('https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lng}', '_blank', 'noopener')">🗺 Voir dans Google Maps <small>(photos, avis)</small></div>
    <div class="mi" onclick="hideStepCtx(); viewAt(${f.lat}, ${f.lng}, 17)">🛰 Vue satellite</div>
    <div class="mi" onclick="hideStepCtx(); navigator.clipboard?.writeText('${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}').then(() => undoToast('📋 GPS copié : ${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}', false))">📋 Copier le GPS</div>
    <div class="mi" onclick="hideStepCtx(); lieuFromFav('${f.id}')">📍 Partager avec la communauté</div>
    <div class="sep"></div>
    <div class="mi del" onclick="hideStepCtx(); if (confirm('Supprimer l’étoile « ' + ${esc(JSON.stringify(f.name))} + ' » ?')) favDel('${f.id}')">🗑 Supprimer l’étoile</div>`;
}
window.favOpen = id => { hideStepCtx(); const m = favMarkers.get(id); if (m) { map.panTo(m.getLatLng()); m.openPopup(); } };
// Ajouter l'étoile au voyage comme nuitée (camping, 1 nuit) après l'étape j
window.favToTrip = async (id, j) => {
  hideStepCtx();
  const f = getFavs().find(x => x.id === id), st = trip.steps; if (!f || j < 0 || j >= st.length - 1) return;
  let name = f.name;
  if (!/,\s*[A-Z]{2}\s*$/.test(name)) { const r = await regionCode(f); if (r.code) name += ', ' + r.code; }
  const s = newStep({ name, lat: f.lat, lng: f.lng, type: 'c', nights: 1, extra: f.note ? { note: f.note } : {} });
  st.splice(j + 1, 0, s);
  refresh(true);
  undoToast(`➕ « ${name.split(',')[0]} » ajoutée au voyage après « ${st[j].name.split(',')[0]} »`);
};
const favMarkers = new Map();
window.favMove = id => {
  map.closePopup();
  const m = favMarkers.get(id); if (!m) return;
  m.dragging.enable();
  undoToast('✋ Glissez l’étoile à sa nouvelle place', false);
};
function renderFavs() {
  favLayer.clearLayers(); favMarkers.clear();
  const list = getFavs(), show = $('favShow')?.checked !== false;
  $('favCount').textContent = list.length ? `(${list.length})` : '';
  if (show) list.forEach(f => {
    const m = L.marker([f.lat, f.lng], { icon: f.color === 'red' ? favIconRed : f.color === 'nath' ? favIconNath : favIcon, zIndexOffset: f.color === 'nath' ? 1200 : f.color === 'red' ? 1100 : 1000, title: f.name })
      .bindPopup(() => favPopup(f), { minWidth: 230 }).addTo(favLayer);
    favMarkers.set(f.id, m);
    m.on('dragend', () => { const ll = m.getLatLng(); editFav(f.id, { lat: ll.lat, lng: ll.lng }); undoToast('⭐ Étoile déplacée', false); });
    // v1.76 / v2.88 : clic droit sur une étoile → petit menu (comme Windows)
    m.on('contextmenu', e => {
      L.DomEvent.stop(e);
      map.closePopup();
      const pt = e.originalEvent || {};
      showCtxMenu(favCtxHtml(f), pt.clientX ?? e.containerPoint.x, pt.clientY ?? e.containerPoint.y);
    });
  });
  const ul = $('favList');
  if (ul) ul.innerHTML = list.map(f => `<li><a href="#" onclick="goTo(${f.lat}, ${f.lng}, 12); return false">${favStar(f)} ${esc(f.name)}</a></li>`).join('');
}
$('favShow').onchange = renderFavs;
$('favAdd').onclick = () => {
  const name = $('favName').value.trim(), p = parseGps($('favWhere').value);
  if (!p) { alert('Position GPS non reconnue.\n' + GPS_HELP); return; }
  addFav({ name: name || 'Camping', ...p });
  $('favName').value = $('favWhere').value = '';
  goTo(p.lat, p.lng, 12);
};
onFavsChange(() => { renderFavs(); syncNow(); });
renderFavs();

// ---------- 📍 Lieux CapRoute (v2.54) : lieux partagés par la communauté ----------
// v3.02 : réseau (Starlink / cellulaire), rangé dans « services » (sl0-2, c0-3, op:opérateur) : aucune colonne Supabase à ajouter.
// « cell » (ancienne case) reste lisible mais n'est plus proposée.
const LIEU_SL = { sl2: '✅ Fonctionne (ciel dégagé)', sl1: '⚠ Partiel (arbres, falaises)', sl0: '❌ Ne fonctionne pas' };
const LIEU_CELL = { c3: '📶 Excellent', c2: '📶 Bon', c1: '📶 Faible', c0: '❌ Aucun signal' };
const LIEU_SVC_FORM = Object.keys(LIEU_SVC).filter(k => k !== 'cell');
function lieuNet(services = []) {
  const sl = services.find(s => s in LIEU_SL), c = services.find(s => s in LIEU_CELL);
  const op = (services.find(s => s.startsWith('op:')) || '').slice(3);
  return { sl: sl || '', cell: c || (services.includes('cell') ? 'c2' : ''), op };
}
const lieuIcon = (l, mine) => L.divIcon({ className: 'lieu-ico' + (mine ? ' mine' : ''), html: (LIEU_KINDS[l.kind] || LIEU_KINDS.autre)[0], iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12] });
const lieuDate = d => d ? new Date(d + (d.length === 10 ? 'T12:00' : '')).toLocaleDateString('fr-CA', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
function lieuPopup(l) {
  const [ico, kind] = LIEU_KINDS[l.kind] || LIEU_KINDS.autre, mine = isMine(l);
  const net = lieuNet(l.services);
  const svc = (l.services || []).filter(s => s !== 'cell').map(s => LIEU_SVC[s]).filter(Boolean).join(' · ');
  const netHtml = [net.sl && `🛰 Starlink : ${LIEU_SL[net.sl]}`, net.cell && `Cellulaire : ${LIEU_CELL[net.cell]}${net.op ? ` (${esc(net.op)})` : ''}`].filter(Boolean).join('<br>');
  const signal = `mailto:commentaires@caprouterv.com?subject=${encodeURIComponent('🚩 Lieu CapRoute à vérifier : ' + l.name)}&body=${encodeURIComponent(`Lieu : ${l.name}\nIdentifiant : ${l.id}\nGPS : ${l.lat}, ${l.lng}\n\nCe qui ne va pas :\n`)}`;
  return `<div class="pop">
    <span class="chip" style="border-color:#c06a2b;color:#c06a2b">${ico} Lieu CapRoute · ${esc(kind)}</span>
    <div><b>${esc(l.name)}</b></div>
    ${l.descr ? `<div>${esc(l.descr)}</div>` : ''}
    ${l.big_rig === true ? '<div style="color:#1e7d32">🚛 Accessible à un gros VR</div>' : l.big_rig === false ? '<div style="color:#b42318">🚫 Pas pour un gros VR</div>' : ''}
    ${svc ? `<div>${svc}</div>` : ''}
    ${netHtml ? `<div>${netHtml}</div>` : ''}
    ${l.price ? `<div>💲 ${esc(l.price)}</div>` : ''}
    <div class="src">Partagé par <b>${esc(l.pseudo)}</b>${l.visited ? ` · visité le ${lieuDate(l.visited)}` : ''} · ${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}</div>
    ${favBtn({ name: l.name, lat: l.lat, lng: l.lng, note: l.descr || '' })}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${l.lat}, ${l.lng}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}">Y aller ↗</a>
      ${mine ? `<button class="btn sm" onclick="lieuEdit('${l.id}')">✏ Modifier</button>
      <button class="btn sm" onclick="lieuDel('${l.id}')">🗑 Retirer</button>`
      : `<a class="btn sm" href="${signal}">🚩 Signaler</a>`}
    </div>
  </div>`;
}
function renderLieux() {
  layers.lieux.clearLayers();
  const list = getLieux();
  $('lieuxCount').textContent = list.length ? `(${list.length})` : '';
  list.forEach(l => {
    const mine = isMine(l);
    L.marker([l.lat, l.lng], { icon: lieuIcon(l, mine), zIndexOffset: 900, title: l.name })
      .bindPopup(() => lieuPopup(l), { minWidth: 240 }).addTo(layers.lieux);
  });
}
onLieuxChange(renderLieux);
renderLieux();
onStatus(() => renderLieux());
$('lieuKind').innerHTML = Object.entries(LIEU_KINDS).map(([k, [i, t]]) => `<option value="${k}">${i} ${t}</option>`).join('');
const netOpts = o => '<option value="">Je ne sais pas</option>' + Object.entries(o).map(([k, t]) => `<option value="${k}">${t}</option>`).join('');
$('lieuSl').innerHTML = netOpts(LIEU_SL);
$('lieuCell').innerHTML = netOpts(LIEU_CELL);
$('lieuSvc').innerHTML = Object.entries(LIEU_SVC).filter(([k]) => LIEU_SVC_FORM.includes(k)).map(([k, t]) => `<label><input type="checkbox" value="${k}"> ${t}</label>`).join('');
let lieuId = null;
const lieuMsg = (txt, ok) => { const m = $('lieuMsg'); m.className = 'acctMsg' + (txt ? (ok ? ' ok' : ' err') : ''); m.textContent = txt; };
window.lieuOpen = (l = {}) => {
  lieuId = l.id || null;
  $('lieuDlgTitle').textContent = lieuId ? '✏ Modifier mon lieu' : '📍 Partager un lieu';
  $('lieuSave').textContent = lieuId ? 'Enregistrer' : 'Partager';
  $('lieuKind').value = l.kind || 'libre';
  $('lieuName').value = l.name || '';
  $('lieuGps').value = isFinite(l.lat) ? `${(+l.lat).toFixed(5)}, ${(+l.lng).toFixed(5)}` : '';
  $('lieuDescr').value = l.descr || '';
  $('lieuBig').value = l.big_rig === true ? '1' : l.big_rig === false ? '0' : '';
  $('lieuSvc').querySelectorAll('input').forEach(cb => cb.checked = (l.services || []).includes(cb.value));
  const net = lieuNet(l.services);
  $('lieuSl').value = net.sl; $('lieuCell').value = net.cell; $('lieuOp').value = net.op;
  $('lieuPrice').value = l.price || '';
  $('lieuVisited').value = l.visited || '';
  $('lieuPseudo').value = l.pseudo || getPseudo();
  $('lieuOk').checked = !!lieuId;
  const signed = !!currentUser();
  $('lieuSave').disabled = !signed;
  lieuMsg(signed ? '' : '✖ Connectez-vous à votre compte CapRoute (⚙ Paramètres › ☁ Mon compte) pour partager un lieu.', false);
  $('lieuDlg').showModal();
  if (signed) $(isFinite(l.lat) ? 'lieuName' : 'lieuGps').focus();
};
window.lieuEdit = id => { map.closePopup(); const l = getLieux().find(x => x.id === id); if (l) lieuOpen(l); };
window.lieuDel = async id => {
  const l = getLieux().find(x => x.id === id);
  if (!l || !confirm(`Retirer « ${l.name} » des Lieux CapRoute ?\nIl ne sera plus visible par la communauté.`)) return;
  map.closePopup();
  try { await delLieu(id); undoToast('🗑 Lieu retiré', false); } catch (e) { alert('✖ ' + e.message); }
};
window.lieuFromFav = id => {
  map.closePopup();
  const f = getFavs().find(x => x.id === id);
  if (f) lieuOpen({ name: f.name, lat: f.lat, lng: f.lng, descr: f.note || '', kind: 'camping' });
};
$('lieuNew').onclick = () => lieuOpen();
$('lieuCancel').onclick = () => $('lieuDlg').close();
$('lieuSave').onclick = async () => {
  const p = parseGps($('lieuGps').value);
  if (!p) return lieuMsg('✖ Position GPS non reconnue. ' + GPS_HELP, false);
  if (!$('lieuOk').checked) return lieuMsg('✖ Cochez la case : vous l’avez vu vous-même et vous le partagez librement.', false);
  lieuMsg('Envoi…', true);
  $('lieuSave').disabled = true;
  try {
    const l = await saveLieu({
      id: lieuId, kind: $('lieuKind').value, name: $('lieuName').value, descr: $('lieuDescr').value,
      lat: p.lat, lng: p.lng, big_rig: $('lieuBig').value === '' ? null : $('lieuBig').value === '1',
      services: [...$('lieuSvc').querySelectorAll('input:checked')].map(cb => cb.value)
        .concat($('lieuSl').value || [], $('lieuCell').value || [], $('lieuOp').value.trim() ? 'op:' + $('lieuOp').value.trim().slice(0, 25) : []),
      price: $('lieuPrice').value, visited: $('lieuVisited').value, pseudo: $('lieuPseudo').value,
    });
    $('lieuDlg').close();
    if (!map.hasLayer(layers.lieux)) { layers.lieux.addTo(map); const cb = document.querySelector('[data-lyr=lieux]'); if (cb) cb.checked = true; }
    openView('map');
    goTo(l.lat, l.lng, 13);
    undoToast(lieuId ? '✔ Lieu modifié' : '✔ Merci ! Lieu partagé avec la communauté', false);
  } catch (e) {
    lieuMsg('✖ ' + e.message, false);
  } finally { $('lieuSave').disabled = !currentUser(); }
};
// Lien d'ajout : …/cap-ouest/#fav=Nom|lat,lng|note (ex. envoyé par Claude) : ajoute le favori à l'ouverture
function favFromHash() {
  const m = location.hash.match(/^#fav=(.*)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  // Plusieurs favoris dans un même lien, séparés par « ;; » : Nom|lat,lng|note|site web|téléphone|rouge (étoile rouge)
  const added = [], already = [];
  let first = null;
  decodeURIComponent(m[1].replace(/\+/g, ' ')).split(';;').forEach(e => {
    const [name, where, note, web, tel, col] = e.split('|');
    const color = /^(rouge|red)$/i.test((col || '').trim()) ? 'red' : /^nath(alie)?$/i.test((col || '').trim()) ? 'nath' : '';
    const p = parseGps(where || '');
    if (!p || !name) return;
    first ||= p;
    const old = favAt(p.lat, p.lng);
    if (old) { if (color && old.color !== color) editFav(old.id, { color }); already.push(name); return; }
    addFav({ name, ...p, note: note || '', web: web || '', tel: tel || '', color });
    added.push(name);
  });
  if (!first) return;
  goTo(first.lat, first.lng, added.length + already.length > 1 ? 8 : 11);
  const n = added.length + already.length;
  setTimeout(() => alert(n === 1
    ? (added.length ? `⭐ ${added[0]} est ajouté à vos campings favoris.` : `⭐ ${already[0]} est déjà dans vos campings favoris.`)
    : `⭐ ${added.length} campings ajoutés à vos favoris${already.length ? ` (${already.length} y étaient déjà)` : ''}.`), 300);
}
window.addEventListener('hashchange', favFromHash);
setTimeout(favFromHash, 0);   // après la définition de goTo / openView plus bas

// ---------- Trajet de comparaison (autre couleur, ne touche pas au voyage) ----------
// Lien : …/cap-ouest/#cmp=Nom|Ville@lat,lng;Ville@lat,lng;… (ex. envoyé par Claude). Gardé sur l'appareil.
const CMP_KEY = 'capouest.compare.v1', CMP_COLOR = '#d6338a';
const cmpLayer = L.layerGroup().addTo(map);
let cmp = null, cmpGen = 0;
try { cmp = JSON.parse(localStorage.getItem(CMP_KEY) || 'null'); } catch {}
function renderCmp(fit = false) {
  const gen = ++cmpGen, chip = $('hudCmp');
  cmpLayer.clearLayers();
  if (!cmp?.steps?.length) { chip.hidden = true; return; }
  const steps = cmp.steps, opts = routeOpts();
  const cl = steps.slice(1).map((b, i) => cachedOrEstimate(steps[i], b, opts));
  const lines = L.layerGroup().addTo(cmpLayer);
  const draw = () => {
    if (gen !== cmpGen) return;
    lines.clearLayers();
    cl.forEach(l => L.polyline(l.coords, { color: CMP_COLOR, weight: 5, opacity: .75, dashArray: l.provider === 'estimate' ? '6 8' : null }).addTo(lines));
    const km = cl.reduce((t, l) => t + l.km, 0), h = cl.reduce((t, l) => t + (l.h || l.km / 85), 0);
    const pend = cl.filter(l => l.pending).length;
    chip.hidden = false;
    chip.textContent = `🟪 ${cmp.name} · ${fmt(km)} km · ${fmtH(h)}${pend ? ` · calcul ${cl.length - pend}/${cl.length}` : ''}`;
  };
  steps.forEach((s, i) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: `<div class="cmp-pin">${i}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
    .bindPopup(() => `<div class="pop"><b>🟪 ${esc(cmp.name)} · ${i}. ${esc(s.name)}</b>
      ${i ? `<div>${fmt(cl[i - 1].km)} km${cl[i - 1].h ? ' · ' + fmtH(cl[i - 1].h) : ''} depuis ${esc(steps[i - 1].name)}</div>` : '<div>Départ</div>'}
      <div class="src">Trajet de comparaison : votre voyage n'est pas modifié.</div>
      <div class="row"><button class="btn sm" onclick="cmpClear()">Retirer ce trajet</button></div></div>`)
    .addTo(cmpLayer));
  draw();
  if (fit) map.fitBounds(L.latLngBounds(steps.map(s => [s.lat, s.lng])), { padding: [30, 30] });
  fetchMissing(steps, opts, {
    onLeg: (i, leg) => { cl[i] = leg; draw(); },
    onError: (i, e) => { cl[i].pending = false; console.warn('Comparaison', i, e); draw(); },
    isStale: () => gen !== cmpGen,
  });
}
window.cmpClear = () => {
  if (!confirm(`Retirer le trajet de comparaison « ${cmp?.name} » de la carte ?`)) return;
  cmp = null; localStorage.removeItem(CMP_KEY); map.closePopup(); renderCmp();
};
$('hudCmp').onclick = () => cmp && map.fitBounds(L.latLngBounds(cmp.steps.map(s => [s.lat, s.lng])), { padding: [30, 30] });
function cmpFromHash() {
  const m = location.hash.match(/^#cmp=(.*)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  const [name, list] = decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|');
  const steps = (list || '').split(';').map(t => {
    const [n, g] = t.split('@'), p = parseGps(g || '');
    return p && { name: n.trim(), ...p };
  }).filter(Boolean);
  if (steps.length < 2) return;
  cmp = { name: name || 'Comparaison', steps };
  localStorage.setItem(CMP_KEY, JSON.stringify(cmp));
  renderCmp(true);
}
window.addEventListener('hashchange', cmpFromHash);
setTimeout(() => { if (/^#cmp=/.test(location.hash)) cmpFromHash(); else routesReady.then(() => renderCmp()); }, 0);


// ---------- 📒 Carnet : notes, calendrier (ouverture des réservations + notes datées), Google Agenda ----------
const ymd = d => toIso(d).replace(/-/g, '');
let carnetAll = false, noteEditId = null;
const stepById = id => trip.steps.findIndex(s => s.id === id);

// Éléments du calendrier : ouverture des réservations (campings de l'itinéraire) + notes avec une date
function calItems() {
  const out = [];
  trip.steps.forEach((s, i) => {
    if (s.type !== 'c' || !isNight(s)) return;
    const arr = arrival(i), w = resvWindow(s, arr, coeAll()), key = 'resv:' + s.id;
    out.push({ key, auto: true, date: w.date, i, site: w.site,
      title: `Réservations ouvertes : ${s.name.split(',')[0]}`,
      text: `Arrivée le ${longDate(arr)} (${s.nights} nuit${s.nights > 1 ? 's' : ''}) · ${w.label}${w.sure ? '' : ' (estimé, à vérifier)'}`,
      done: isDone(key) || !!s.extra?.reserved });
  });
  getNotes().filter(n => n.date).forEach(n => out.push({ key: 'note:' + n.id, note: n, date: parseIso(n.date),
    title: n.title || n.text.slice(0, 60), text: n.text, i: n.step ? stepById(n.step) : -1, done: n.done }));
  return out.sort((a, b) => a.date - b.date);
}

const gcalUrl = it => 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
  action: 'TEMPLATE', text: '📅 ' + it.title, dates: `${ymd(it.date)}/${ymd(addDays(it.date, 1))}`,
  details: [it.text, it.site ? `${it.site[0]} : ${it.site[1]}` : '', 'CapRoute RV : https://app.caprouterv.com/'].filter(Boolean).join('\n\n'),
});

function calRow(it, today) {
  const late = !it.done && it.date <= today, soon = !it.done && !late && it.date - today < 14 * 864e5;
  return `<div class="cal-item${it.done ? ' done' : ''}${late ? ' late' : ''}${soon ? ' soon' : ''}">
    <label class="cal-check"><input type="checkbox" ${it.done ? 'checked' : ''} onchange="calDone('${esc(it.key)}', this.checked)"></label>
    <div class="cal-body">
      <div><b>${it.date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' })}</b> · ${esc(it.title)}
        ${late ? `<span class="chip warn">${it.auto ? 'déjà ouvert : réservez' : 'en retard'}</span>` : soon ? '<span class="chip">bientôt</span>' : ''}</div>
      ${it.text ? `<div class="src">${esc(it.text)}</div>` : ''}
      <div class="row">
        ${it.site ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(it.site[1])}">${esc(it.site[0])} ↗</a>` : ''}
        ${it.i >= 0 ? `<button class="btn sm" onclick="openView('map'); focusStep(${it.i})">Voir l’étape</button>` : ''}
        ${it.note ? `<button class="btn sm" onclick="noteEdit('${it.note.id}')">✎ Modifier</button>` : ''}
        <a class="btn sm" target="_blank" rel="noopener" href="${esc(gcalUrl(it))}">📅 Ajouter à Google Agenda</a>
      </div>
    </div></div>`;
}

function renderCarnet() {
  if (!$('carnet')) return;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const items = calItems().filter(it => carnetAll || !it.done);
  let month = '';
  $('calList').innerHTML = items.length ? items.map(it => {
    const m = it.date.toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' });
    return (m !== month ? `<h3 class="cal-month">${esc(month = m)}</h3>` : '') + calRow(it, today);
  }).join('') : '<div class="src">Rien à venir. Ajoutez une note avec une date, ou des étapes « Camping » à l’itinéraire.</div>';
  $('calAll').textContent = carnetAll ? 'Cacher ce qui est fait' : 'Montrer aussi ce qui est fait';
  // Liste des notes
  $('noteStep').innerHTML = '<option value="">— Tout le voyage —</option>' + trip.steps.map((s, i) =>
    `<option value="${esc(s.id)}">${i ? i + '. ' : '⌂ '}${esc(s.name.split(',')[0])}</option>`).join('');
  const ed = noteEditId && getNote(noteEditId);
  if (ed) { $('noteTitle').value = ed.title; $('noteText').value = ed.text; $('noteDate').value = ed.date; $('noteStep').value = ed.step; }
  $('noteSave').textContent = ed ? '✔ Enregistrer la modification' : '+ Ajouter la note';
  $('noteCancel').hidden = !ed;
  const notes = getNotes().sort((a, b) => (b.u || 0) - (a.u || 0));
  $('noteList').innerHTML = notes.length ? notes.map(n => {
    const i = n.step ? stepById(n.step) : -1;
    return `<div class="note${n.done ? ' done' : ''}">
      <div class="row between"><b>${esc(n.title || '(sans titre)')}</b>
        <span>${n.date ? `<span class="chip">📅 ${esc(longDate(parseIso(n.date)))}</span>` : ''}${i >= 0 ? ` <a href="#" class="chip" onclick="openView('map'); focusStep(${i}); return false">📍 ${esc(trip.steps[i].name.split(',')[0])}</a>` : ''}</span></div>
      ${n.text ? `<div class="note-text">${linkify(n.text)}</div>` : ''}
      <div class="row"><button class="btn sm" onclick="noteEdit('${n.id}')">✎ Modifier</button>
        <button class="btn sm" onclick="noteDel('${n.id}')">Supprimer</button></div></div>`;
  }).join('') : '<div class="src">Aucune note pour l’instant.</div>';
}
// Texte d'une note : liens cliquables, retours à la ligne gardés
const linkify = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, '<br>');

window.calDone = (key, done) => {
  if (key.startsWith('note:')) editNote(key.slice(5), { done });
  else setDone(key, done);
};
window.noteEdit = id => { noteEditId = id; openView('carnet', true); renderCarnet(); $('noteTitle').focus(); $('noteBox').scrollIntoView({ block: 'start' }); };
window.noteDel = id => { if (confirm('Supprimer cette note ?')) { if (noteEditId === id) noteEditId = null; delNote(id); } };
// Depuis la fiche d'une étape : nouvelle note rattachée à cette étape
window.noteForStep = i => {
  noteEditId = null; openView('carnet', true); renderCarnet();
  $('noteTitle').value = ''; $('noteText').value = ''; $('noteDate').value = ''; $('noteStep').value = trip.steps[i].id;
  $('noteBox').scrollIntoView({ block: 'start' }); $('noteTitle').focus();
};
function noteFormClear() { noteEditId = null; ['noteTitle', 'noteText', 'noteDate', 'noteStep'].forEach(k => $(k).value = ''); }
$('noteSave').onclick = () => {
  const n = { title: $('noteTitle').value.trim(), text: $('noteText').value.trim(), date: $('noteDate').value, step: $('noteStep').value };
  if (!n.title && !n.text) { alert('Écrivez au moins un titre ou un texte.'); return; }
  if (noteEditId) editNote(noteEditId, n); else addNote(n);
  noteFormClear(); renderCarnet();
};
$('noteCancel').onclick = () => { noteFormClear(); renderCarnet(); };
$('calAll').onclick = () => { carnetAll = !carnetAll; renderCarnet(); };

// Fichier .ics : tout le calendrier à venir, avec rappels la veille et le matin même
$('calIcs').onclick = () => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const items = calItems().filter(it => !it.done && it.date >= today);
  if (!items.length) { alert('Rien à venir à exporter.'); return; }
  const tx = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const ev = items.map(it => [
    'BEGIN:VEVENT', `UID:${it.key.replace(/[^\w:-]/g, '')}-${ymd(it.date)}@cap-ouest`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${ymd(it.date)}`, `DTEND;VALUE=DATE:${ymd(addDays(it.date, 1))}`,
    `SUMMARY:${tx('📅 ' + it.title)}`, `DESCRIPTION:${tx([it.text, it.site ? it.site[1] : ''].filter(Boolean).join('\n'))}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15H', `DESCRIPTION:${tx(it.title)}`, 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT8H', `DESCRIPTION:${tx(it.title)}`, 'END:VALARM',
    'END:VEVENT'].join('\r\n'));
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CapRoute RV//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:CapRoute RV', ...ev, 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'cap-ouest-rappels.ics';
  document.body.appendChild(a); a.click(); a.remove();
};
document.querySelector('nav [data-t=carnet]').addEventListener('click', renderCarnet);
onNotesChange(() => { if ($('carnet').classList.contains('on')) renderCarnet(); syncNow(); });

// Fiche d'une étape : notes rattachées + bouton d'ajout
function stepNotesHtml(s, i) {
  const ns = getNotes().filter(n => n.step === s.id);
  return `<details class="journal"${ns.length ? ' open' : ''}><summary>📒 Notes${ns.length ? ` (${ns.length})` : ''}</summary>
    ${ns.map(n => `<div class="src">• <a href="#" onclick="noteEdit('${n.id}'); return false">${esc(n.title || n.text.slice(0, 60))}</a>${n.date ? ` · 📅 ${esc(n.date)}` : ''}</div>`).join('')}
    <button class="btn sm" onclick="noteForStep(${i})">+ Note pour cette étape</button></details>`;
}

// Lien d'ajout : …/cap-ouest/#note=Titre|AAAA-MM-JJ|texte (ex. envoyé par Claude) : ajoute la note à l'ouverture
function noteFromHash() {
  const m = location.hash.match(/^#note=(.*)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  // Plusieurs notes dans un seul lien : séparées par ;;
  const added = decodeURIComponent(m[1].replace(/\+/g, ' ')).split(';;').map(part => {
    const [title, date, ...rest] = part.split('|');
    return addNote({ title, date: (date || '').trim(), text: rest.join('|') }) && title;
  }).filter(Boolean);
  if (!added.length) return;
  openView('carnet', true); renderCarnet();
  setTimeout(() => alert(added.length === 1 ? `📒 « ${added[0]} » est dans votre Carnet.` : `📒 ${added.length} notes ajoutées à votre Carnet.`), 300);
}
window.addEventListener('hashchange', noteFromHash);
setTimeout(noteFromHash, 0);

// Aller à un point sur le plan (sans passer en satellite, contrairement à viewAt)
window.goTo = (lat, lng, zoom) => {
  openView('map');
  map.setView([lat, lng], Math.max(zoom, map.getZoom()));
};

// ---------- 🔍 Recherche : étapes, favoris, guides, iOverlander, campings (tout le continent), villes / adresses, GPS ----------
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let campsAll = null;
const searchHits = [];
function placePopup(r) {
  const { i: near, d } = nearestStep(r), st = trip.steps[near], city = esc(st.name.split(',')[0]);
  return `<div class="pop">
    <div><b>${esc(r.name)}</b></div>
    ${r.sub ? `<div class="src">${esc(r.sub)}</div>` : ''}
    <div class="src">${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} · à ${fmt(d)} km de ${city}</div>
    ${favBtn({ name: r.name, lat: r.lat, lng: r.lng, note: r.sub || '' })}
    ${st.type !== 'start' ? `<button class="btn sm" onclick="act('altAdd', ${near}, [${esc(JSON.stringify(r.name))}, '${r.lat}, ${r.lng}'])">🔁 Choix de rechange pour ${city}</button>` : ''}
    <div class="row">
      <button class="btn sm" onclick="viewAt(${r.lat}, ${r.lng}, 17)">Vue satellite</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}">Google Maps ↗</a>
    </div>
  </div>`;
}
let searchPin = null;
window.searchGo = k => {
  const r = searchHits[k];
  if (!r) return;
  goTo(r.lat, r.lng, r.zoom || 12);
  if (searchPin) { map.removeLayer(searchPin); searchPin = null; }
  if (r.step != null) setTimeout(() => markers.get(trip.steps[r.step]?.id)?.openPopup(), 50);
  else {
    if (!r.fav) searchPin = L.circleMarker([r.lat, r.lng], { radius: 14, color: '#e53935', weight: 3, fill: false, interactive: false }).addTo(map);
    L.popup({ minWidth: 240 }).setLatLng([r.lat, r.lng]).setContent(r.html()).openOn(map);
  }
  $('searchBox').hidden = true;   // la fiche reste visible ; 🔍 rouvre la recherche avec le même texte
};
// Catégories de la recherche (puces sous le champ) ; sans texte, une catégorie liste ce qui est près du centre de la carte
const SEARCH_CATS = [['all', 'Tout'], ['step', 'Étapes'], ['fav', '⭐ Favoris'], ['coe', '🏛 Corps'], ['bcr', '🌲 BC Rec'], ['pub', '🏕 Publics'],
  ['priv', '🔌 Parcs VR privés'], ['io', '⛺ iOverlander'], ['guide', '📘 Guides'], ['city', '📍 Villes']];
let searchCat = 'all';
const campPriv = x => { const f = x[6] || ''; return f.includes('x') || (x[2] === 'v' && !f.includes('p')); };
function localHits(q, cat = 'all') {
  const nearMode = q.length < 2, c = map.getCenter(), here = { lat: c.lat, lng: c.lng };
  const words = norm(q).split(/\s+/).filter(Boolean);
  const has = nearMode ? () => true : t => { const n = norm(t); return words.every(w => n.includes(w)); };
  const on = k => cat === 'all' || cat === k;
  // Près d'ici : tri par distance au centre de la carte, sinon ordre naturel
  const pick = (list, n, ll) => nearMode
    ? list.map(x => [hav(here, ll(x)), x]).sort((a, b) => a[0] - b[0]).slice(0, n)
    : list.slice(0, n).map(x => [null, x]);
  const dist = (dh, ll) => dh != null ? `à ${fmt(dh)} km d’ici` : `à ${fmt(nearestStep(ll).d)} km d’une étape`;
  const out = [];
  if (on('step')) pick(trip.steps.map((s, i) => [s, i]).filter(([s]) => has(s.name)), 40, ([s]) => s).forEach(([dh, [s, i]]) =>
    out.push({ g: 'Mes étapes', name: s.name, sub: [i ? `Étape ${i}` : 'Départ', dh != null ? `à ${fmt(dh)} km d’ici` : ''].filter(Boolean).join(' · '), lat: s.lat, lng: s.lng, step: i, zoom: 11 }));
  if (on('fav')) pick(getFavs().filter(f => has(f.name + ' ' + f.note)), 40, f => f).forEach(([dh, f]) =>
    out.push({ g: '⭐ Mes favoris', name: f.name, sub: [dh != null ? `à ${fmt(dh)} km d’ici` : '', f.note].filter(Boolean).join(' · '), lat: f.lat, lng: f.lng, fav: true, html: () => favPopup(f) }));
  if (on('guide')) pick(getPlaces().filter(p => has(p.name)), 25, p => p).forEach(([dh, p]) =>
    out.push({ g: '📘 Mes guides', name: p.name, sub: [PLACE_CATS[p.cat]?.label, dh != null ? `à ${fmt(dh)} km d’ici` : ''].filter(Boolean).join(' · '), lat: p.lat, lng: p.lng, html: () => guidePopup(p) }));
  if (on('io')) pick(getIo().filter(x => has(x[2])), cat === 'io' ? 30 : 15, x => ({ lat: x[0], lng: x[1] })).forEach(([dh, x]) =>
    out.push({ g: '⛺ iOverlander', name: x[2], sub: [BY_K[x[3]]?.label, dh != null ? `à ${fmt(dh)} km d’ici` : ''].filter(Boolean).join(' · '), lat: x[0], lng: x[1], html: () => ioPopup(x) }));
  if (on('coe')) pick((coeAll() || []).filter(x => has(x[2] + ' ' + x[3])), cat === 'coe' ? 30 : 15, x => ({ lat: x[0], lng: x[1] })).forEach(([dh, x]) =>
    out.push({ g: '🏛 Corps of Engineers', name: x[2], lat: x[0], lng: x[1], html: () => coePopup(x),
      sub: [x[3], x[4], dist(dh, { lat: x[0], lng: x[1] })].filter(Boolean).join(' · ') }));
  if (on('bcr')) pick((bcrAll() || []).filter(x => has(x[2] + ' ' + x[3])), cat === 'bcr' ? 30 : 15, x => ({ lat: x[0], lng: x[1] })).forEach(([dh, x]) =>
    out.push({ g: '🌲 Sites BC Rec', name: x[2], lat: x[0], lng: x[1], html: () => bcrPopup(x),
      sub: [x[3], `${x[4]} sites`, x[5] === 'v' ? 'VR' : '', dist(dh, { lat: x[0], lng: x[1] })].filter(Boolean).join(' · ') }));
  if (campsAll && (on('pub') || on('priv'))) {
    const keep = x => (cat === 'pub' ? (x[6] || '').includes('p') : cat === 'priv' ? campPriv(x) : true) && has(x[3]);
    pick(campsAll.filter(keep), 30, x => ({ lat: x[0], lng: x[1] })).forEach(([dh, x]) => {
      const f = x[6] || '', who = f.includes('p') ? 'public' : campPriv(x) ? 'privé' : '';
      out.push({ g: cat === 'priv' ? '🔌 Parcs VR privés' : cat === 'pub' ? '🏕 Campings publics' : '🏕 Campings et parcs VR', name: campName(x), lat: x[0], lng: x[1], html: () => campPopup(x),
        sub: [CAMP_KINDS[x[2]]?.label, who, x[4] ? '📞 ' + x[4] : '', dist(dh, { lat: x[0], lng: x[1] })].filter(Boolean).join(' · ') });
    });
  }
  return out;
}
let geoHits = [], geoQ = '', geoTimer = 0, searchTimer = 0;
function renderSearch() {
  const q = $('searchQ').value.trim(), cat = searchCat, geoOn = cat === 'all' || cat === 'city';
  $('searchCats').innerHTML = SEARCH_CATS.map(([k, t]) => `<button class="${k === cat ? 'on' : ''}" onclick="searchCatSet('${k}')">${t}</button>`).join('');
  searchHits.length = 0;
  if (q.length < 2 && geoOn) { $('searchRes').innerHTML = '<div class="src" style="padding:6px">Nom d’un camping, d’une étape, d’une ville, une adresse ou une position GPS. Ou choisissez une catégorie pour voir ce qui est près du centre de la carte.</div>'; return; }
  const gps = geoOn ? parseGps(q) : null;
  const hits = [
    ...(gps ? [{ g: 'Position GPS', name: `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}`, lat: gps.lat, lng: gps.lng, zoom: 14 }] : []),
    ...(cat === 'city' ? [] : localHits(q, cat)),
    ...(geoOn && geoQ === q ? geoHits : []),
  ];
  hits.forEach(h => { h.html ||= () => placePopup(h); searchHits.push(h); });
  let g = '';
  $('searchRes').innerHTML = (q.length < 2 ? '<div class="src" style="padding:4px 6px">Les plus proches du centre de la carte. Déplacez la carte puis touchez de nouveau la catégorie pour rafraîchir.</div>' : '')
    + hits.map((h, k) => (h.g !== g ? `<h4>${esc(g = h.g)}</h4>` : '')
    + `<button onclick="searchGo(${k})">${esc(h.name)}${h.sub ? `<small>${esc(h.sub)}</small>` : ''}</button>`).join('')
    + (geoOn && geoQ !== q && q.length >= 3 && !gps ? '<div class="src" style="padding:6px">Recherche des villes et adresses…</div>'
      : !hits.length ? `<div class="src" style="padding:6px">Aucun résultat${(cat === 'pub' || cat === 'priv') && !campsAll ? ' (liste des campings en chargement…)' : ''}.</div>` : '');
}
window.searchCatSet = k => {
  searchCat = k;
  if ((k === 'pub' || k === 'priv' || k === 'all') && !campsAll) loadCamps().then(list => { campsAll = list; renderSearch(); }).catch(() => {});
  renderSearch();
  const q = $('searchQ').value.trim();
  if ((k === 'all' || k === 'city') && q.length >= 3 && geoQ !== q) geoSearch(q);
};
// Villes et adresses : OpenStreetMap (Nominatim), États-Unis et Canada ; une requête après une pause de frappe
async function geoSearch(q) {
  if (searchCat !== 'all' && searchCat !== 'city') return;
  if (q.length < 3 || parseGps(q)) { geoQ = q; geoHits = []; return; }
  try {
    const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ ...nomQuery(q), format: 'json', limit: 6, 'accept-language': 'fr' });
    const list = await fetch(u).then(r => r.json());
    geoHits = list.map(x => ({ g: '📍 Villes et adresses (OpenStreetMap)', name: x.display_name.split(',').slice(0, 2).join(','),
      sub: x.display_name.split(',').slice(2).join(',').trim(), lat: +x.lat, lng: +x.lon,
      zoom: x.class === 'place' || x.class === 'boundary' ? 11 : 15 }));
  } catch { geoHits = []; }
  geoQ = q;
  if ($('searchQ').value.trim() === q) renderSearch();
}
$('searchQ').oninput = () => {
  clearTimeout(searchTimer); clearTimeout(geoTimer);
  searchTimer = setTimeout(renderSearch, 200);
  const q = $('searchQ').value.trim();
  geoTimer = setTimeout(() => geoSearch(q), 900);
};
$('searchQ').onkeydown = e => {
  if (e.key === 'Enter') { clearTimeout(geoTimer); renderSearch(); if (searchHits.length === 1) searchGo(0); else geoSearch($('searchQ').value.trim()); }
  if (e.key === 'Escape') $('searchBox').hidden = true;
};
$('searchBtn').onclick = () => {
  const box = $('searchBox');
  box.hidden = !box.hidden;
  if (box.hidden) return;
  openView('map');
  loadCamps().then(list => { campsAll = list; if (!box.hidden) renderSearch(); }).catch(() => {});
  renderSearch();
  $('searchQ').focus(); $('searchQ').select();
};
$('searchClose').onclick = () => { $('searchBox').hidden = true; if (searchPin) { map.removeLayer(searchPin); searchPin = null; } };

// Résumé des lieux iOverlander proches d'une étape (fiche de l'étape)
function ioSummary(s) {
  const near = ioNear(s, 15).filter(({ x }) => ioShown(x));
  if (!near.length) return '';
  const n = k => near.filter(({ x }) => BY_K[x[3]].g === k).length;
  const by = k => near.filter(({ x }) => x[3] === k).length;
  return `<div class="src">iOverlander à 15 km : ⛺ ${n('night')} · 💧 ${by('water')} · 🚽 ${by('dump')}</div>`;
}

$('ioFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  // Le corridor se calcule sur le vrai tracé : attendre la fin du calcul du trajet
  if (legs.some(l => l.pending)) {
    $('dataMsg').textContent = '⏳ Le trajet est encore en calcul : réessayez dans une minute.';
    e.target.value = '';
    return;
  }
  $('dataMsg').textContent = 'Lecture du fichier iOverlander…';
  await new Promise(r => setTimeout(r, 30));
  try {
    const r = importIoCsv(await file.text(), legs, trip.steps, $('ioAllBig').checked);
    $('dataMsg').textContent = `✔ ${fmt(r.kept)} lieux gardés près du trajet (sur ${fmt(r.read)} utiles) · ${fmt(r.total)} au total. Ils seront envoyés à votre compte.`
      + (r.big ? ` 🚛 ${fmt(r.big)} marqués gros équipement.` : r.hasBigCol ? '' : ' (Ce fichier ne dit pas quels lieux conviennent aux gros équipements : voir l’aide sous le bouton.)');
    $('ioAllBig').checked = false;
    syncNow();
  } catch (err) {
    $('dataMsg').textContent = `✖ ${err.message}`;
  }
  e.target.value = '';
};
$('ioClear').onclick = () => {
  if (!confirm('Retirer tous les lieux iOverlander de cet appareil et de votre compte ?')) return;
  clearIo();
  syncNow();
};

// ---------- Mes guides (lieux tirés des guides personnels, synchronisés en privé) ----------
// Étape la plus proche, pour situer chaque lieu par rapport au voyage
function nearestStep(p) {
  let best = -1, d = Infinity;
  trip.steps.forEach((s, i) => { const k = hav(s, p); if (k < d) { d = k; best = i; } });
  return { i: best, d };
}

const guideIcon = p => L.divIcon({ className: '',
  html: `<div class="poi guide" style="border-color:${p.diff ? DIFF[p.diff].color : '#3d6fb4'}">${PLACE_CATS[p.cat].icon}</div>`,
  iconSize: [24, 24], iconAnchor: [12, 12] });

function guidePopup(p) {
  const n = nearestStep(p), s = trip.steps[n.i];
  return `<div class="pop">
    <span class="chip">📘 ${PLACE_CATS[p.cat].icon} ${PLACE_CATS[p.cat].label}</span>
    ${p.diff ? `<span class="chip" style="border-color:${DIFF[p.diff].color};color:${DIFF[p.diff].color}">${DIFF[p.diff].label}</span>` : ''}
    <div><b>${esc(p.name)}</b></div>
    <div>${esc(p.note)}</div>
    <div class="src">À ${fmt(n.d)} km de ${esc(s.name.split(',')[0])} · ${esc(p.src)}</div>
    <div class="row"><button class="btn sm" onclick="viewAt(${p.lat}, ${p.lng}, 16)">Vue satellite</button></div>
  </div>`;
}

function renderGuides() {
  const list = getPlaces();
  layers.guides.clearLayers();
  list.forEach(p => {
    L.marker([p.lat, p.lng], { icon: guideIcon(p), title: p.name, zIndexOffset: 400 })
      .bindPopup(() => guidePopup(p), { minWidth: 240 })
      .addTo(layers.guides);
  });
  $('guidesCount').textContent = list.length ? `(${list.length})` : '(aucun : importer dans ⚙)';
  $('placesInfo').textContent = list.length ? `${list.length} lieux sur cet appareil` : '';
  if ($('decouv').classList.contains('on')) renderDiscoverLists();
}
onPlacesChange(renderGuides);

// Vue satellite centrée sur un point (bouton « Retour » pour revenir)
window.viewAt = (lat, lng, zoom) => {
  openView('map');
  if (!viewBefore) viewBefore = { base: settings.baseMap, center: map.getCenter(), zoom: map.getZoom() };
  tempSat();
  showBack();
  map.flyTo([lat, lng], zoom, { duration: .8 });
};

$('placesFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const n = importPlaces(await file.text());
    $('dataMsg').textContent = `✔ ${n} lieux importés. Ils seront envoyés à votre compte à la prochaine synchronisation.`;
    syncNow();
  } catch (err) {
    $('dataMsg').textContent = `✖ ${err.message}`;
  }
  e.target.value = '';
};

// ---------- Page Découvertes (une étape à la fois) ----------
let dcIndex = 1;
const dcSteps = () => trip.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type !== 'start');

window.openDiscover = i => {
  dcIndex = i;
  openView('decouv');
  renderDiscover();
};

function renderDiscover() {
  const list = dcSteps();
  if (!list.some(x => x.i === dcIndex)) dcIndex = list[0]?.i ?? 1;
  $('dcStep').innerHTML = list.map(({ s, i }) => `<option value="${i}" ${i === dcIndex ? 'selected' : ''}>${shortDate(arrival(i))} · ${esc(s.name)}</option>`).join('');
  const s = trip.steps[dcIndex];
  $('dcInfo').textContent = `${TYPE_LABEL[s.type]} · ${s.nights || 0} nuit(s) · rayon de découverte ${stopRadiusKm(s)} km${leaveRigAt(s) ? ' (fifth wheel laissée sur place)' : ''}`;
  renderDiscoverLists();
  renderHistory(s);
}

function poiRow(p) {
  return `<div class="pl" onclick="viewPoi('${p.id}')"><span class="i">${CATS[p.c].icon}</span>
    <div><b>${esc(p.n)}</b>${p.notable ? ' ⭐' : ''}<small>${poiAccess(p)}</small></div></div>`;
}

function renderDiscoverLists() {
  const s = trip.steps[dcIndex];
  if (!s) return;
  // Mes guides : autour de l'étape (rayon selon la fifth wheel) ou à 15 km au plus du tronçon d'arrivée
  const leg = legs[dcIndex - 1];
  const mine = getPlaces().map(p => {
    const d = hav(s, p);
    const off = leg && leg.coords.length > 1 ? project(p, leg.coords).off : Infinity;
    return { p, d, off };
  }).filter(x => x.d <= stopRadiusKm(s) || x.off <= 15).sort((a, b) => a.d - b.d);
  $('dcGuides').innerHTML = mine.length ? mine.map(({ p, d, off }) => `<div class="pl" onclick="viewAt(${p.lat}, ${p.lng}, 16)">
      <span class="i">${PLACE_CATS[p.cat].icon}</span>
      <div><b>${esc(p.name)}</b>${p.diff ? ` <span class="chip" style="border-color:${DIFF[p.diff].color};color:${DIFF[p.diff].color}">${DIFF[p.diff].label}</span>` : ''}
        <small>${esc(p.note)}</small>
        <small>${d <= stopRadiusKm(s) ? `À ${d.toFixed(1).replace('.', ',')} km de l'étape` : `En route, à ${off.toFixed(1).replace('.', ',')} km du trajet`} · ${esc(p.src)}</small></div></div>`).join('')
    : `<div class="src">${getPlaces().length ? 'Aucun lieu de vos guides près de cette étape.' : 'Importez vos lieux dans ⚙ Paramètres.'}</div>`;

  // iOverlander : les plus proches de l'étape, par groupe
  const io = ioNear(s, 15).filter(({ x }) => ioShown(x));
  $('dcIo').innerHTML = !getIo().length ? '<div class="src">Importez votre export iOverlander dans ⚙ Paramètres.</div>'
    : !io.length ? '<div class="src">Aucun lieu iOverlander à 15 km de cette étape.</div>'
    : Object.entries(GROUPS).map(([g, title]) => {
        const list = io.filter(({ x }) => BY_K[x[3]].g === g).slice(0, 10);
        return list.length ? `<h3 class="mt">${title}</h3>` + list.map(({ x, d }) => `<div class="pl" onclick="viewAt(${x[0]}, ${x[1]}, 17)">
          <span class="i">${BY_K[x[3]].icon}</span><div><b>${esc(x[2] || 'Sans nom')}</b><small>${BY_K[x[3]].label} · à ${d.toFixed(1).replace('.', ',')} km</small></div></div>`).join('') : '';
      }).join('');
  const pending = poiProgress(legs);
  const wait = pending.done < pending.total ? '<div class="src">Recherche en cours sur OpenStreetMap…</div>' : '';
  const around = pois.filter(p => p.mode === 'stop' && p.stop === dcIndex)
    .sort((a, b) => (b.notable - a.notable) || a.dStop - b.dStop);
  $('dcAroundTitle').textContent = `Autour de ${s.name.split(',')[0]} (${stopRadiusKm(s)} km)`;
  $('dcAround').innerHTML = (around.length
    ? Object.keys(CATS).map(c => {
        const g = around.filter(p => p.c === c);
        return g.length ? `<h3 class="mt">${CATS[c].icon} ${CATS[c].label} (${g.length})</h3>` + g.map(poiRow).join('') : '';
      }).join('')
    : '<div class="src">Aucun lieu trouvé dans ce rayon.</div>') + wait;
  const onLeg = pois.filter(p => p.leg === dcIndex - 1 && (p.mode === 'route' || (p.mode === 'check' && $('poiCheck').checked)));
  $('dcRoute').innerHTML = (onLeg.length ? onLeg.map(poiRow).join('')
    : '<div class="src">Aucun arrêt accessible au rig sur ce tronçon.</div>') + wait;
}

async function renderHistory(s) {
  const box = $('dcHistory');
  box.innerHTML = '<h2>📜 Histoire</h2><div class="src">Chargement depuis Wikipédia…</div>';
  try {
    const h = await cityHistory(s.name);
    if (trip.steps[dcIndex] !== s) return;   // l'utilisateur a changé d'étape entre-temps
    if (!h) { box.innerHTML = '<h2>📜 Histoire</h2><div class="src">Aucun article Wikipédia trouvé.</div>'; return; }
    box.innerHTML = `<h2>📜 ${esc(h.title)}</h2>
      ${h.thumb ? `<img class="dc-thumb" src="${esc(h.thumb)}" alt="">` : ''}
      <p>${esc(h.intro)}</p>
      ${h.history ? `<h3>Histoire</h3><p>${esc(h.history).replace(/\n/g, '<br>')}</p>` : ''}
      <a class="btn sm" target="_blank" rel="noopener" href="${esc(h.url)}">Lire sur Wikipédia ↗</a>`;
  } catch (e) {
    box.innerHTML = `<h2>📜 Histoire</h2><div class="src">Wikipédia indisponible (${esc(e.message)}).</div>`;
  }
}

$('dcStep').onchange = e => { dcIndex = +e.target.value; renderDiscover(); };
document.querySelector('nav [data-t=decouv]').addEventListener('click', renderDiscover);
const dcMove = d => {
  const list = dcSteps(), k = list.findIndex(x => x.i === dcIndex);
  const next = list[k + d];
  if (next) { dcIndex = next.i; renderDiscover(); }
};
$('dcPrev').onclick = () => dcMove(-1);
$('dcNext').onclick = () => dcMove(1);

// ---------- Stations diesel réelles (OpenStreetMap) ----------
// Une seule recherche à la fois (le serveur public refuse les requêtes simultanées) ;
// à la fin, on relance pour les tronçons modifiés entre-temps, ou dans 1 min après une erreur.
let stationBusy = false, stationErrors = 0;
async function loadStations() {
  if (stationBusy || legs.some(l => l.pending)) return;   // attendre le trajet complet
  const sp = stationProgress(legs);
  if (sp.done === sp.total) return;
  stationBusy = true;
  stationErrors = 0;
  const snapshot = legs.slice();
  await fetchMissingStations(snapshot, {
    onLeg: () => { renderStations(); renderStatus(); },
    onError: (i, e) => { stationErrors++; console.warn('Stations, tronçon', i, e); renderStatus(); },
    isStale: () => legs.length !== snapshot.length || legs.some((l, i) => l !== snapshot[i]),
  });
  stationBusy = false;
  setTimeout(loadStations, stationErrors ? 60000 : 0);
}

// ---------- Passages bas (hauteur libre d'OpenStreetMap) ----------
// Même principe que les stations : une recherche à la fois, nouvel essai dans 1 min après une erreur
let clearBusy = false, clearErrors = 0;
async function loadClearances() {
  if (clearBusy || legs.some(l => l.pending)) return;
  const cp = clearanceProgress(legs);
  if (cp.done === cp.total) return;
  clearBusy = true;
  clearErrors = 0;
  const snapshot = legs.slice();
  await fetchMissingClearances(snapshot, {
    onLeg: () => { renderClearances(); renderStatus(); },
    onError: (i, e) => { clearErrors++; console.warn('Passages bas, tronçon', i, e); renderStatus(); },
    isStale: () => legs.length !== snapshot.length || legs.some((l, i) => l !== snapshot[i]),
  });
  clearBusy = false;
  setTimeout(loadClearances, clearErrors ? 60000 : 0);
}

// v2.07 : niveau d'un passage bas : 'red' = tronçon calculé sans le gabarit, 'green' = plus bas que le rig
// sur un tronçon ORS poids lourd (ORS l'évite → probablement pas sur la route), 'orange' = marge serrée
function clearLevel(c, rig) {
  if (c.provider !== 'ors' || trip.steps[c.li + 1]?.extra?.direct) return 'red';
  return c.h < rig ? 'green' : 'orange';
}
// v2.06 : pourquoi ce passage bas est signalé, et s'il est probablement vrai ou non
function clearWhy(c, rig) {
  const a = trip.steps[c.li], b = trip.steps[c.li + 1], margin = Math.round((c.h - rig) / 0.0254);
  const leg = a && b ? `${esc(a.name.split(',')[0])} → ${esc(b.name.split(',')[0])}` : '';
  const off = c.off * 1000, near = off > 25 ? ` Il est à ${fmt(off)} m du tracé : c’est peut-être une bretelle, une voie de service ou un stationnement à côté.` : '';
  const how = b?.extra?.direct ? '🛣️ Route directe (calcul OSRM, sans votre gabarit)'
    : c.provider === 'ors-car' ? '🚗 profil auto d’ORS (zone fermée aux camions), sans votre gabarit'
    : c.provider === 'osrm' ? (hgvOn() ? 'calcul de secours OSRM, sans votre gabarit' : 'OSRM (sans clé ORS), sans votre gabarit')
    : c.provider === 'ors' ? 'ORS poids lourd, avec votre hauteur' : 'estimation (tronçon pas encore calculé)';
  let verdict, color;
  if (c.provider !== 'ors' || b?.extra?.direct) {
    verdict = c.h < rig ? '⛔ À prendre au sérieux : ce tronçon a été calculé sans votre hauteur, ce pont peut vraiment être sur votre route.'
      : '⚠ Ce tronçon a été calculé sans votre hauteur : vérifiez ce passage.';
    color = '#c0392b';
  } else if (c.h < rig) {
    verdict = '✔ Probablement pas sur votre route : ORS évite les passages plus bas que votre hauteur.' + near;
    color = '#2e7d32';
  } else {
    verdict = `⚠ Marge de ${margin} po seulement : ORS le laisse passer (votre hauteur passe), mais c’est serré. Vérifiez votre vraie hauteur et les panneaux.` + (off > 25 ? near : '');
    color = '#e0661b';
  }
  return `<div class="src">Tronçon ${leg} · calcul : ${how}</div>
    <div style="color:${color};margin-top:4px">${verdict}</div>`;
}

function renderClearances() {
  const rig = settings.vehicle.heightM;
  clearances = clearancesAlong(legs, rig);
  clearances.forEach(c => { c.level = clearLevel(c, rig); });
  layers.clear.clearLayers();
  clearances.forEach(c => {
    const ok = c.level === 'green';
    const icon = L.divIcon({ className: '', html: `<div class="clr${ok ? ' ok' : c.danger ? ' danger' : ''}">${feet(c.h)}</div>`, iconSize: [52, 22], iconAnchor: [26, 11] });
    L.marker([c.lat, c.lng], { icon, title: `${c.kind} : ${feet(c.h)}`, zIndexOffset: ok ? 0 : 1500 })
      .bindPopup(() => `<div class="pop">
        <span class="chip" style="border-color:${c.danger ? '#c0392b' : '#e0661b'};color:${c.danger ? '#c0392b' : '#e0661b'}">${c.danger ? '⛔ Trop bas ou trop juste (moins de 3 po de marge)' : '⚠ Passage serré'}</span>
        <div><b>${c.kind}</b>${c.road ? ' · ' + esc(c.road) : ''}</div>
        <div>Hauteur libre : <b>${feet(c.h)}</b> (${c.h.toFixed(2).replace('.', ',')} m) · votre rig : ${feet(rig)}</div>
        <div>km ~${fmt(c.km)} du départ · à ${fmt(c.off * 1000)} m du trajet</div>
        ${clearWhy(c, rig)}
        <div class="src">Donnée OpenStreetMap : peut être incomplète ou erronée. Toujours se fier aux panneaux.</div>
      </div>`, { minWidth: 220 })
      .addTo(layers.clear);
  });
}

const stationIcon = s => {
  const size = s.level === 1 ? 20 : 12;
  return L.divIcon({ className: '', html: `<div class="st" style="background:${LEVEL[s.level].color}">${s.level === 1 ? '⛽' : ''}</div>`,
    iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
};

function stationPopup(s) {
  const lv = LEVEL[s.level];
  const brand = s.b && s.b !== s.name ? ` · ${esc(s.b)}` : '';
  return `<div class="pop">
    <span class="chip" style="border-color:${lv.color};color:${lv.color}">${s.level ? 'Niveau ' + s.level + ' · ' : ''}${lv.label}</span>
    <div><b>${esc(s.name)}</b>${brand}</div>
    <div>km ~${fmt(s.km)} du départ · à ${s.off.toFixed(1).replace('.', ',')} km du trajet</div>
    <div class="src">${s.why.map(esc).join(' · ')}${s.def ? ' · DEF à la pompe' : ''}</div>
    <div class="row">
      <button class="btn sm" onclick="viewStation('${s.id}')">Vue satellite ici</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/@${s.lat},${s.lng},150m/data=!3m1!1e3">Google Maps ↗</a>
    </div>
    <div class="src">Niveau automatique (OpenStreetMap) : vérifier l'entrée, l'auvent (12' 4") et la sortie.</div>
  </div>`;
}

function renderStations() {
  stations = stationsAlong(legs);
  layers.stations.clearLayers();
  // La carte suit le filtre de la page Carburant (faciles et faisables par défaut)
  stations.filter(s => s.level <= +$('stMax').value).forEach(s => {
    L.marker([s.lat, s.lng], { icon: stationIcon(s), title: s.name, zIndexOffset: s.level === 1 ? 500 : s.level === 2 ? 250 : 0 })
      .bindPopup(() => stationPopup(s), { minWidth: 230 })
      .addTo(layers.stations);
  });
  renderStationTable();
}

function renderStationTable() {
  $('stCounts').innerHTML = [1, 2, 3, 0].map(l =>
    `<span class="chip" style="border-color:${LEVEL[l].color};color:${LEVEL[l].color}">${LEVEL[l].label} : ${stations.filter(s => s.level === l).length}</span>`).join('');
  const shown = stations.filter(s => s.level && s.level <= +$('stMax').value);
  $('stTable').innerHTML = '<tr><th>Km</th><th>Station</th><th>Niveau</th><th>Écart</th></tr>' +
    shown.map(s => `<tr onclick="viewStation('${s.id}')" style="cursor:pointer"><td>${fmt(s.km)}</td><td>${esc(s.name)}</td>
      <td><span class="dot" style="background:${LEVEL[s.level].color}"></span>${LEVEL[s.level].label}${s.unsure && !isGas() ? ' <span title="Diesel non confirmé">(diesel ?)</span>' : ''}</td><td>${s.off.toFixed(1).replace('.', ',')} km</td></tr>`).join('');
}
$('stMax').onchange = renderStations;
$('maxKmDay').onchange = e => {
  const v = parseInt(e.target.value, 10);
  settings.maxKmDay = v >= 100 && v <= 1200 ? v : 400;
  saveSettings();
  renderLines();
};
$('lPer100').onchange = e => {
  const v = parseFloat(e.target.value);
  settings.lPer100 = v >= 10 && v <= 60 ? v : (isGas() ? FUEL.lPer100Gas : FUEL.lPer100);
  saveSettings();
  renderLines();   // pleins, litres et coûts recalculés
};

// ---------- Journal de voyage : notes par étape, dans l'ordre du voyage ----------
function renderJournal() {
  const items = trip.steps.map((s, i) => ({ s, i })).filter(x => x.s.extra?.journal);
  $('journalList').innerHTML = items.length ? items.map(({ s, i }) => `<div class="jr">
      <div><b onclick="focusStep(${i})">${esc(s.name)}</b> <small class="src">${shortDate(arrival(i))}${isNight(s) ? ` · ${s.nights} nuit${s.nights > 1 ? 's' : ''}` : ''}</small></div>
      <div>${esc(s.extra.journal).replace(/\n/g, '<br>')}</div></div>`).join('')
    : '<div class="src">Aucune note pour l’instant : ouvrez la fiche d’une étape sur la carte, section 📔 Journal.</div>';
  $('journalCount').textContent = items.length ? `(${items.length})` : '';
}
$('journalExport').onclick = () => {
  const items = trip.steps.map((s, i) => ({ s, i })).filter(x => x.s.extra?.journal);
  const txt = 'Journal de voyage – CapRoute RV\n\n'
    + items.map(({ s, i }) => `${toIso(arrival(i))} – ${s.name}\n${s.extra.journal}\n`).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
  a.download = `cap-ouest-journal-${toIso(new Date())}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// ---------- Budget : nuitées, diesel, traversiers (prévu / payé) ----------
// v2.82 : détail des prix par région (tableau de bord › Budget)
function renderFuelRegions(fp) {
  const el = $('fuelRegions'); if (!el) return;
  if (!fp.on || !fp.regs.size) { el.hidden = true; return; }
  el.hidden = false;
  const k = isGas() ? 'essence' : 'diesel', us = fuelPrices.us, ca = fuelPrices.ca, d = iso => iso ? shortDate(parseIso(iso)) : '?';
  const rows = [...fp.regs].sort((a, b) => b[1].km - a[1].km).map(([r, x]) => {
    const usP = us[k][r];
    const name = r === '—' ? 'Sans région connue (prix par défaut)' : (usP ? (US_NAMES[r] || r) + ' 🇺🇸' : REG_NAMES[r] || r);
    const usd = usP ? ` <small class="src">(${usP.toFixed(2).replace('.', ',')} $ US/gal)</small>` : '';
    return `<tr><td>${name}</td><td class="num">${fmt(x.km)} km</td><td class="num">${x.p.toFixed(2).replace('.', ',')} $/L${usd}</td><td class="num">${fmt(x.km * lPer100() / 100 * x.p)} $</td></tr>`;
  }).join('');
  const open = el.open;
  el.innerHTML = `<summary>⛽ Prix du ${fuelWord()} par région</summary>
    <div class="scroll"><table><tr><th>Région</th><th class="num">Distance</th><th class="num">Prix</th><th class="num">Coût</th></tr>${rows}</table></div>
    <p class="src">Moyennes de la semaine, taxes incluses : États-Unis du ${d(us.date)} (EIA, par grande région ou par État ; 1 $ US = ${String(settings.usdCad || 1.38).replace('.', ',')} $ CA), Canada du ${d(ca.date)} (Ressources naturelles Canada, moyenne des villes de la province). Les prix changent : c’est une estimation. Chaque tronçon compte moitié au prix de la région de départ, moitié à celui de la région d’arrivée.</p>`;
  el.open = open;
}
function renderBudget(litres) {
  const steps = trip.steps;
  const nightPlan = steps.reduce((t, s) => t + (isNight(s) ? s.nights * (s.extra?.price ?? (s.type === 'c' ? settings.campRate : 0)) : 0), 0);
  // Payé : le carnet des nuits (🌙) l'emporte sur le « Payé » de la fiche pour une même étape
  const ntPaid = new Map();
  tripNights().forEach(x => { const n = getNight(x.id); if (n?.cad) ntPaid.set(x.i, (ntPaid.get(x.i) || 0) + n.cad); });
  const nightPaid = steps.reduce((t, s, i) => t + (ntPaid.get(i) || s.extra?.paid || 0), 0);
  const ferries = steps.filter(s => s.extra?.ferry);
  const ferryPlan = ferries.reduce((t, s) => t + (s.extra.ferryCost ?? settings.ferryRate), 0);
  const ferryPaid = ferries.reduce((t, s) => t + (s.extra.ferryPaid || 0), 0);
  const fp = fuelPlan(), fuelPlanCost = fp.cost, fuelPaid = fstats.totalCost;
  const nights = steps.reduce((t, s) => t + s.nights, 0) || 1;
  const priced = steps.filter(s => s.type === 'c' && s.extra?.price != null).length, camps = steps.filter(s => s.type === 'c').length;
  const row = (label, plan, paid, note = '') => `<tr><td>${label}${note ? ` <small class="src">${note}</small>` : ''}</td><td class="num">${fmt(plan)} $</td><td class="num">${paid ? fmt(paid) + ' $' : '—'}</td></tr>`;
  const tk = tollKm(), tollPlan = tk.km * settings.tollRate;
  const plan = nightPlan + fuelPlanCost + ferryPlan + tollPlan, paid = nightPaid + fuelPaid + ferryPaid;
  renderFuelRegions(fp);
  $('budgetTable').innerHTML = '<tr><th></th><th class="num">Prévu</th><th class="num">Payé à ce jour</th></tr>'
    + row('🏕 Nuitées', nightPlan, nightPaid, `${priced}/${camps} campings avec leur prix`)
    + row(isGas() ? '⛽ Essence' : '⛽ Diesel', fuelPlanCost, fuelPaid, `${fmt(fp.litres)} L × ${fp.avg.toFixed(2).replace('.', ',')} $${fp.on ? ' (moyenne des régions traversées)' : ''}`)
    + row('⛴ Traversiers', ferryPlan, ferryPaid, `${ferries.length} traversée${ferries.length > 1 ? 's' : ''}`)
    + row('💲 Péages (estimé)', tollPlan, 0, tk.known ? `${tk.n} péage${tk.n > 1 ? 's' : ''} · ~${fmt(tk.km)} km × ${settings.tollRate.toFixed(2).replace('.', ',')} $ · fourchette ${fmt(tollPlan * TOLL_LOW)}–${fmt(tollPlan * TOLL_HIGH)} $` : 'inconnus sans clé ORS')
    + `<tr class="total"><td><b>Total</b> <small class="src">${fmt(plan / nights)} $ par jour en moyenne</small></td><td class="num"><b>${fmt(plan)} $</b></td><td class="num"><b>${paid ? fmt(paid) + ' $' : '—'}</b></td></tr>`;
  if (document.activeElement !== $('campRate')) $('campRate').value = settings.campRate;
  if (document.activeElement !== $('ferryRate')) $('ferryRate').value = settings.ferryRate;
  if (document.activeElement !== $('tollRate')) $('tollRate').value = settings.tollRate;
}
$('tollRate').onchange = e => { const v = parseFloat(e.target.value); settings.tollRate = v >= 0 ? v : 0.20; saveSettings(); renderKpis(); renderStatus(); renderTolls(); };
$('campRate').onchange = e => { const v = parseFloat(e.target.value); settings.campRate = v >= 0 ? v : 60; saveSettings(); renderKpis(); };
$('ferryRate').onchange = e => { const v = parseFloat(e.target.value); settings.ferryRate = v >= 0 ? v : 450; saveSettings(); renderKpis(); };

// ---------- 🌙 Carnet des nuits (onglet Nuitées) ----------
// Une ligne par nuit du voyage, préremplie avec l'étape prévue ; l'utilisateur y inscrit ce qui s'est
// vraiment passé (nights.js). Les nuits inscrites alimentent le budget « Payé » et le compteur des jours.
const PROV = ['QC', 'ON', 'NB', 'NS', 'PE', 'NL', 'MB', 'SK', 'AB', 'BC', 'YT', 'NT', 'NU'];
function tripNights() {
  const out = [], start = parseIso(trip.startIso);
  let region = regionOf(trip.steps[0]?.name) || 'QC';
  trip.steps.forEach((s, i) => {
    region = regionOf(s.name) || region;
    for (let j = 0; j < s.nights; j++) {
      const d = addDays(start, out.length);
      out.push({ id: toIso(d), d, no: out.length + 1, i, s, reg: region });
    }
  });
  return out;
}
function actualRegions() { return Object.fromEntries(getNights().filter(n => n.reg).map(n => [n.id, n.reg])); }
const usdCad = () => settings.usdCad || 1.38;
const money = v => `${(Math.round(v * 100) / 100).toLocaleString('fr-CA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} $`;
const monthLabel = m => { const [y, mo] = m.split('-').map(Number); const t = new Date(y, mo - 1, 1).toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); };
let ntMonth = null, ntOpen = null;

function nightCard(x, n, today) {
  const id = x.id, plan = x.s.name, k = n?.kind ? NIGHT_KINDS[n.kind] : null, svc = n?.svc || [];
  const day = x.d.toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric', month: 'short' });
  const lbl = (txt, inner) => `<label class="nt-f"><span>${txt}</span>${inner}</label>`;
  const region = n?.reg || x.reg;
  return `<details class="nt-card${n ? ' done' : ''}${id === today ? ' today' : ''}" id="nt-${id}"${id === ntOpen ? ' open' : ''} ontoggle="ntToggle('${id}', this.open)">
    <summary><b>Nuit ${x.no}</b> · ${day}${id === today ? ' <span class="chip f">ce soir</span>' : ''}
      <span class="nt-where">${esc((n?.name || plan).split(',')[0])}</span>
      ${k ? `<span class="chip">${k.icon} ${k.label}</span>` : ''}${n?.stars ? ` <span class="nt-st">${'★'.repeat(n.stars)}</span>` : ''}${n?.cad ? ` <b>${money(n.cad)}</b>` : ''}${n ? ' ✔' : ''}</summary>
    <div class="nt-ed">
      <div class="src">Prévu : <a href="#" onclick="focusStep(${x.i}); return false">${esc(plan)}</a> · ${TYPE_LABEL[x.s.type] || ''}</div>
      <div class="row"><button class="btn sm${n?.as ? ' on' : ''}" onclick="nt('as', '${id}')">✔ Comme prévu</button>
        <button class="btn sm" onclick="nt('gps', '${id}')">📍 Je suis ici</button><span class="src" id="ntg-${id}"></span></div>
      ${lbl('Où j’ai dormi', `<input class="inp" value="${esc(n?.name || '')}" placeholder="${esc(plan)}" onchange="nt('name', '${id}', this.value)">`)}
      <div class="nt-row">
        ${lbl('Type', `<select class="inp" onchange="nt('kind', '${id}', this.value)"><option value="">—</option>${Object.entries(NIGHT_KINDS).map(([c, v]) => `<option value="${c}"${n?.kind === c ? ' selected' : ''}>${v.icon} ${v.label}</option>`).join('')}</select>`)}
        ${lbl('Pays / province', `<select class="inp" onchange="nt('reg', '${id}', this.value)"><option value="US"${region === 'US' ? ' selected' : ''}>🇺🇸 États-Unis</option>${PROV.map(p => `<option value="${p}"${region === p ? ' selected' : ''}>🇨🇦 ${p}</option>`).join('')}</select>`)}
      </div>
      <div class="nt-row">
        ${lbl('Prix payé', `<span class="row"><input class="inp" type="number" min="0" step="0.01" inputmode="decimal" value="${n?.paid ?? ''}" onchange="nt('paid', '${id}', this.value)" style="width:100px">
          <select class="inp" onchange="nt('cur', '${id}', this.value)" style="width:auto"><option value="CAD">$ CA</option><option value="USD"${n?.cur === 'USD' ? ' selected' : ''}>$ US</option></select></span>`)}
        ${n?.cur === 'USD' && n?.cad ? `<span class="src">= ${money(n.cad)} CA (1 $ US = ${usdCad()} $ CA)</span>` : ''}
      </div>
      <div class="nt-svc">${Object.entries(NIGHT_SVC).map(([c, v]) => `<label><input type="checkbox"${svc.includes(c) ? ' checked' : ''} onchange="nt('svc', '${id}', '${c}')"> ${v}</label>`).join('')}</div>
      <div class="row nt-rate">${[1, 2, 3, 4, 5].map(v => `<button class="nt-star${(n?.stars || 0) >= v ? ' on' : ''}" onclick="nt('stars', '${id}', ${v})" title="${v} étoile${v > 1 ? 's' : ''}">★</button>`).join('')}
        <button class="btn sm${n?.verdict === 'back' ? ' on' : ''}" onclick="nt('verdict', '${id}', 'back')">👍 J’y retournerais</button>
        <button class="btn sm${n?.verdict === 'avoid' ? ' on' : ''}" onclick="nt('verdict', '${id}', 'avoid')">👎 À éviter</button></div>
      ${lbl('Ma journée', `<textarea class="inp" rows="4" placeholder="Ce qu’on a fait, visites, route, météo, souvenirs…" onchange="nt('day', '${id}', this.value)">${esc(n?.day || '')}</textarea>`)}
      ${lbl('Odomètre (km, facultatif)', `<input class="inp" type="number" min="0" step="1" inputmode="numeric" value="${n?.odo ?? ''}" onchange="nt('odo', '${id}', this.value)" style="width:120px">`)}
      <div class="row">
        <button class="btn sm" onclick="nt('fav', '${id}')">⭐ Ajouter aux favoris</button>
        <button class="btn sm" onclick="nt('map', '${id}')">🗺 Voir sur la carte</button>
        ${n ? `<button class="btn sm" onclick="nt('del', '${id}')">✕ Effacer cette nuit</button>` : ''}
      </div>
    </div>
  </details>`;
}

function renderNights() {
  const all = tripNights(), today = toIso(new Date());
  if (!all.length) { $('ntList').innerHTML = '<div class="src">Aucune nuit dans l’itinéraire.</div>'; return; }
  const months = [...new Set(all.map(x => x.id.slice(0, 7)))];
  if (!ntMonth || !months.includes(ntMonth)) ntMonth = months.includes(today.slice(0, 7)) ? today.slice(0, 7) : months[0];
  $('ntMonth').innerHTML = months.map(m => `<option value="${m}"${m === ntMonth ? ' selected' : ''}>${monthLabel(m)}</option>`).join('');
  const ids = new Set(all.map(x => x.id));
  const done = getNights().filter(n => ids.has(n.id));
  const past = all.filter(x => x.id <= today).length;
  const priced = done.filter(n => n.paid != null && n.paid !== '');
  const total = priced.reduce((t, n) => t + (n.cad || 0), 0);
  const kinds = Object.entries(NIGHT_KINDS).map(([c, v]) => [v, done.filter(n => n.kind === c).length]).filter(([, c]) => c);
  $('ntStats').innerHTML = [
    `<b>${done.length}</b> nuit${done.length > 1 ? 's' : ''} inscrite${done.length > 1 ? 's' : ''} sur ${all.length}` + (past ? ` (${past} déjà passée${past > 1 ? 's' : ''})` : ` · le voyage commence le ${all[0].d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' })}`),
    priced.length ? `coût moyen <b>${money(total / priced.length)}</b> CA par nuit (${priced.length} nuit${priced.length > 1 ? 's' : ''} avec prix, total ${money(total)})` : '',
    kinds.map(([v, c]) => `${v.icon} ${c}`).join(' · '),
  ].filter(Boolean).join(' · ');
  $('ntList').innerHTML = all.filter(x => x.id.startsWith(ntMonth)).map(x => nightCard(x, getNight(x.id), today)).join('');
}
function showNight(id) {
  ntMonth = id.slice(0, 7);
  ntOpen = id;
  renderNights();
  setTimeout(() => $('nt-' + id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
}
window.ntToggle = (id, open) => { if (open) ntOpen = id; else if (ntOpen === id) ntOpen = null; };
$('ntMonth').onchange = e => { ntMonth = e.target.value; ntOpen = null; renderNights(); };
$('ntTonight').onclick = () => {
  const all = tripNights(), today = toIso(new Date());
  const x = all.find(n => n.id === today);
  if (x) { showNight(x.id); return; }
  if (all.length && today < all[0].id) alert(`Le voyage n’est pas commencé : la première nuit est le ${all[0].d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' })}.`);
  else alert('Ce soir ne fait pas partie de l’itinéraire.');
  if (all.length) showNight(today < all[0].id ? all[0].id : all[all.length - 1].id);
};
document.querySelector('nav [data-t=nuit]').addEventListener('click', renderNights);
onNightsChange(() => { if ($('nuit').classList.contains('on')) renderNights(); queueKpis(); syncNow(); });

window.nt = (what, id, v) => {
  const x = tripNights().find(n => n.id === id);
  if (!x) return;
  const n = getNight(id), s = x.s;
  ntOpen = id;
  const num = t => { const f = parseFloat(String(t).replace(',', '.')); return isFinite(f) && f >= 0 ? f : null; };
  const cadOf = (paid, cur) => paid == null ? null : Math.round((cur === 'USD' ? paid * usdCad() : paid) * 100) / 100;
  if (what === 'as') setNight(id, { as: true, name: s.name, lat: s.lat, lng: s.lng, reg: x.reg, kind: n?.kind || (s.type === 'b' ? 'b' : 'c') });
  if (what === 'name') setNight(id, { name: v.trim().slice(0, 120), as: false });
  if (what === 'kind' || what === 'reg') setNight(id, { [what]: v });
  if (what === 'day') setNight(id, { day: v.slice(0, 4000) });
  if (what === 'odo') setNight(id, { odo: num(v) });
  if (what === 'paid') { const p = num(v), cur = n?.cur || 'CAD'; setNight(id, { paid: p, cur, cad: cadOf(p, cur) }); }
  if (what === 'cur') setNight(id, { cur: v, cad: cadOf(n?.paid ?? null, v) });
  if (what === 'svc') { const l = n?.svc || []; setNight(id, { svc: l.includes(v) ? l.filter(c => c !== v) : [...l, v] }); }
  if (what === 'stars') setNight(id, { stars: n?.stars === v ? 0 : v });
  if (what === 'verdict') setNight(id, { verdict: n?.verdict === v ? '' : v });
  if (what === 'del') { if (confirm(`Effacer ce que vous avez inscrit pour la nuit ${x.no} ?`)) delNight(id); }
  if (what === 'map') {
    const p = n?.lat != null ? n : s;
    openView('map');
    goTo(p.lat, p.lng, 14);
  }
  if (what === 'fav') {
    const p = n?.lat != null ? n : s;
    const note = [n?.stars ? '★'.repeat(n.stars) : '', n?.verdict === 'back' ? 'J’y retournerais' : n?.verdict === 'avoid' ? 'À éviter' : '',
      `Nuit du ${x.d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' })}`, n?.cad ? `payé ${money(n.cad)} CA` : '',
      (n?.svc || []).map(c => NIGHT_SVC[c]).join(', ')].filter(Boolean).join(' · ');
    const name = n?.name || s.name, had = favAt(p.lat, p.lng);
    addFav({ name, lat: p.lat, lng: p.lng, note });
    alert(had ? `⭐ ${had.name} est déjà dans vos favoris.` : `⭐ ${name} est ajouté à vos favoris.`);
  }
  if (what === 'gps') {
    const out = $('ntg-' + id);
    if (!navigator.geolocation) { out.textContent = 'GPS non disponible sur cet appareil.'; return; }
    out.textContent = 'Recherche de votre position…';
    navigator.geolocation.getCurrentPosition(async pos => {
      const lat = +pos.coords.latitude.toFixed(5), lng = +pos.coords.longitude.toFixed(5);
      const fav = getFavs().map(f => ({ f, d: hav({ lat, lng }, f) })).filter(o => o.d < 0.5).sort((a, b) => a.d - b.d)[0]?.f;
      const near = hav({ lat, lng }, s) < 1 ? s : null;
      const name = fav?.name || near?.name || '';
      setNight(id, { as: !!near && !fav, lat, lng, name: name || n?.name || '', ...(near ? { reg: x.reg } : {}) });
      try {
        const u = 'https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat, lon: lng, format: 'jsonv2', zoom: 18, 'accept-language': 'fr' });
        const r = await fetch(u).then(r => r.json()), a = r.address || {};
        const iso = (a['ISO3166-2-lvl4'] || '').split('-');
        const reg2 = iso[0] === 'US' ? 'US' : iso[0] === 'CA' && PROV.includes(iso[1]) ? iso[1] : null;
        const place = [r.name, a.city || a.town || a.village || a.hamlet || a.county, iso[1]].filter(Boolean).join(', ');
        setNight(id, { ...(reg2 ? { reg: reg2 } : {}), ...(!name && !n?.name && place ? { name: place } : {}) });
      } catch {}
      const el = $('ntg-' + id);
      if (el) el.textContent = '📍 Position enregistrée';
    }, () => { const el = $('ntg-' + id); if (el) el.textContent = 'Position introuvable (GPS refusé ou pas de signal).'; },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  }
};
$('ntExport').onclick = () => {
  const items = tripNights().map(x => ({ x, n: getNight(x.id) })).filter(o => o.n);
  if (!items.length) { alert('Aucune nuit inscrite pour l’instant.'); return; }
  const txt = 'Carnet des nuits – CapRoute RV\n\n' + items.map(({ x, n }) => {
    const head = [`${x.id} – Nuit ${x.no} – ${n.name || x.s.name}`, n.kind ? NIGHT_KINDS[n.kind].label : '',
      n.paid != null && n.paid !== '' ? `${n.paid} ${n.cur === 'USD' ? '$ US' : '$ CA'}` : '', n.stars ? '★'.repeat(n.stars) : '',
      n.verdict === 'back' ? 'J’y retournerais' : n.verdict === 'avoid' ? 'À éviter' : ''].filter(Boolean).join(' · ');
    return [head, (n.svc || []).length ? 'Services : ' + n.svc.map(c => NIGHT_SVC[c]).join(', ') : '', n.odo ? `Odomètre : ${n.odo} km` : '', n.day || ''].filter(Boolean).join('\n') + '\n';
  }).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
  a.download = `cap-ouest-nuits-${toIso(new Date())}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// ---------- Journal des pleins réels ----------
const GAL = 3.785411784;   // litres par gallon US
// Dernier plein complet, situé sur le trajet (km depuis le départ) : point de départ des pleins prévus
function lastFullOnRoute() {
  const f = fstats.lastFull;
  if (!f || f.lat == null || !legs.length) return null;
  let best = { off: Infinity }, before = 0;
  legs.forEach(leg => {
    const pr = project(f, leg.coords);
    if (pr.off < best.off) best = { off: pr.off, km: before + pr.along * (leg.km / (pr.total || 1)) };
    before += leg.km;
  });
  return best.off <= 25 ? { km: best.km, fill: f } : null;
}

function renderFuelLog() {
  const st = fstats, fills = st.fills;
  $('fuelAuto').checked = useReal();
  $('fuelAutoTxt').textContent = st.lPer100
    ? `Utiliser ma consommation réelle : ${String(Math.round(st.lPer100 * 10) / 10).replace('.', ',')} L/100 km, mesurée sur ${fmt(st.measuredKm)} km${fuelPrices ? ' (le prix prévu suit les moyennes de chaque région)' : `, et mon prix moyen (${st.priceL.toFixed(3).replace('.', ',')} $ CA/L)`}`
    : 'Utiliser ma consommation et mon prix réels (il faut au moins deux pleins complets avec l’odomètre)';
  const next = st.lastFull ? st.lastFull.odo + fuelKm() : 0;
  $('fillStats').innerHTML = fills.length ? `<div class="kpis">
      <div class="kpi"><b>${st.lPer100 ? String(Math.round(st.lPer100 * 10) / 10).replace('.', ',') : '—'}</b><span>L/100 km réels</span></div>
      <div class="kpi"><b>${fmt(st.totalL)} L</b><span>${fills.length} plein${fills.length > 1 ? 's' : ''}</span></div>
      <div class="kpi"><b>${fmt(st.totalCost)} $</b><span>payé (en $ CA)</span></div>
      <div class="kpi"><b>${st.priceL ? st.priceL.toFixed(3).replace('.', ',') : '—'}</b><span>$ CA / L en moyenne</span></div>
    </div>${next ? `<div class="src">Prochain plein conseillé (réservoir à 50 %) vers l'odomètre <b>${fmt(next)} km</b>.</div>` : ''}` : '<div class="src">Aucun plein saisi pour l’instant.</div>';
  $('fillTable').innerHTML = fills.length ? '<tr><th>Date</th><th>Lieu</th><th>Odomètre</th><th>Litres</th><th>$ CA</th><th>$/L</th><th>L/100</th><th></th></tr>' +
    [...fills].reverse().map(f => {
      const c = st.spans.get(f.id);
      return `<tr><td>${esc(f.at.slice(0, 10))}</td><td>${esc(f.place || '')}${f.full ? '' : ' <small>(partiel)</small>'}</td><td>${fmt(f.odo)}</td>
        <td>${String(Math.round(f.litres * 10) / 10).replace('.', ',')}${f.unit === 'gal' ? ` <small>(${String(f.qty).replace('.', ',')} gal)</small>` : ''}</td>
        <td>${f.cost.toFixed(2).replace('.', ',')}${f.cur === 'USD' ? ` <small>(${f.amt.toFixed(2).replace('.', ',')} $ US)</small>` : ''}</td>
        <td>${(f.cost / f.litres).toFixed(3).replace('.', ',')}</td><td>${c ? String(Math.round(c * 10) / 10).replace('.', ',') : ''}</td>
        <td><button class="btn sm" onclick="delFillUi('${f.id}')" title="Supprimer">🗑</button></td></tr>`;
    }).join('') : '';
}

let fPos = null;
const resetFillForm = () => {
  const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  $('fDate').value = d.toISOString().slice(0, 16);
  ['fOdo', 'fQty', 'fAmt', 'fPlace'].forEach(id => { $(id).value = ''; });
  $('fFull').checked = true; fPos = null; $('fGpsTxt').textContent = '';
};
$('fCur').onchange = () => { $('fRateBox').hidden = $('fCur').value !== 'USD'; };
$('fRate').value = settings.usdCad || 1.38;
$('fRate').onchange = () => { const v = parseFloat($('fRate').value); if (v > 0.5 && v < 3) { settings.usdCad = v; saveSettings(); } };
$('fGps').onclick = () => {
  $('fGpsTxt').textContent = 'Recherche…';
  navigator.geolocation.getCurrentPosition(p => {
    fPos = { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) };
    // Lieu proposé : étape la plus proche
    const near = trip.steps.map(s => ({ s, d: hav(s, fPos) })).sort((a, b) => a.d - b.d)[0];
    if (!$('fPlace').value && near) $('fPlace').value = near.d < 40 ? `près de ${near.s.name.split(',')[0]}` : '';
    $('fGpsTxt').textContent = `✔ position prise (précision ${Math.round(p.coords.accuracy)} m)`;
  }, e => { $('fGpsTxt').textContent = '✖ ' + e.message; }, { enableHighAccuracy: true, timeout: 30000, maximumAge: 60000 });
};
$('fSave').onclick = () => {
  const odo = parseInt($('fOdo').value, 10), qty = parseFloat($('fQty').value), amt = parseFloat($('fAmt').value);
  const unit = $('fUnit').value, cur = $('fCur').value, rate = parseFloat($('fRate').value) || 1.38;
  if (!(odo > 0) || !(qty > 0) || !(amt > 0)) { $('fMsg').textContent = '✖ Odomètre, quantité et montant sont requis.'; return; }
  const litres = unit === 'gal' ? qty * GAL : qty;
  if (litres > 400) { $('fMsg').textContent = '✖ Quantité trop grande : vérifiez l’unité (litres ou gallons).'; return; }
  const prev = getFills().filter(f => f.odo < odo).pop();
  addFill({ at: $('fDate').value || new Date().toISOString().slice(0, 16), odo, qty, unit, litres: Math.round(litres * 100) / 100,
    amt, cur, cost: Math.round((cur === 'USD' ? amt * rate : amt) * 100) / 100, full: $('fFull').checked,
    place: $('fPlace').value.trim().slice(0, 80), ...(fPos || {}) });
  $('fMsg').textContent = `✔ Plein enregistré${prev ? ` (${fmt(odo - prev.odo)} km depuis le précédent)` : ''}.`;
  resetFillForm();
};
window.delFillUi = id => { if (confirm('Supprimer ce plein ?')) delFill(id); };
$('fuelAuto').onchange = e => { settings.fuelAuto = e.target.checked; saveSettings(); renderLines(); renderFuelLog(); };
onFuelChange(() => { fstats = fuelStats(); renderFuelLog(); renderLines(); syncNow(); });
resetFillForm();
renderFuelLog();

// Centre la carte sur la station, en vue satellite, pour juger l'entrée et la sortie
// On retient la vue d'avant (fond de carte, position, zoom) pour le bouton « Retour »
let viewBefore = null;
let tempSwitch = false;
function tempSat() {
  if (settings.baseMap === 'sat') return;
  tempSwitch = true;
  document.querySelector('[name=base][value=sat]').click();
  tempSwitch = false;
}
window.viewStation = id => {
  const s = stations.find(x => x.id === id);
  if (!s) return;
  openView('map');
  if (!viewBefore) viewBefore = { base: settings.baseMap, center: map.getCenter(), zoom: map.getZoom() };
  if (!map.hasLayer(layers.stations)) { layers.stations.addTo(map); document.querySelector('[data-lyr=stations]').checked = true; }
  tempSat();
  showBack();
  map.flyTo([s.lat, s.lng], 18, { duration: .8 });
  setTimeout(() => layers.stations.eachLayer(m => { if (m.getLatLng().equals([s.lat, s.lng])) m.openPopup(); }), 900);
};

// Le bouton « Retour » est visible après une station, et chaque fois que la carte est en satellite
// (même si on y est passé par le menu Calques)
function showBack() { $('backView').hidden = !(viewBefore || settings.baseMap === 'sat'); }

function backFromStation() {
  map.closePopup();
  if (viewBefore) {
    const v = viewBefore;
    viewBefore = null;
    if (settings.baseMap !== v.base) document.querySelector(`[name=base][value=${v.base}]`).click();
    map.flyTo(v.center, v.zoom, { duration: .8 });
  } else if (settings.baseMap === 'sat') {
    document.querySelector('[name=base][value=plan]').click();
  }
  showBack();
}
$('backView').onclick = backFromStation;
document.addEventListener('keydown', e => { if (e.key === 'Escape') backFromStation(); });

// ---------- Liste d'étapes ----------
function renderList() {
  let html = '', n = 0;
  trip.steps.forEach((s, i) => {
    if (i > 0) {
      const leg = legs[i - 1];
      const long = tooLong(leg, s);
      const tag = leg.pending ? ' · ⏳' : leg.provider === 'estimate' ? ' · ≈ estimé'
        : leg.provider === 'ors-car' ? ' · 🚗 profil auto (fermé aux camions)' : '';
      const ftag = (leg.ferry || leg.ferries?.length ? ' + ⛴ traversier' : '') + (leg.tolls?.length ? ` · 💲 péage ~${fmt(leg.tolls.reduce((s, t) => s + t.km, 0))} km` : '')
        + (leg.grades?.length ? ` · ⛰ ${leg.grades.length} pente${leg.grades.length > 1 ? 's' : ''} raide${leg.grades.length > 1 ? 's' : ''} (max ~${fmt(Math.max(...leg.grades.map(g => Math.abs(g.pct))))} %)` : '');
      html += isBlankTrip()
        ? `<div class="leg"><button class="btn sm pri" onclick="newTripFlow(true)">📍 Choisir le départ et la destination</button></div>`
        : leg.provider === 'ferry'
        ? `<div class="leg">↓ ⛴ traversier · ~${fmtH(leg.h)}</div>`
        : `<div class="leg ${long ? 'long' : ''}">↓ ${fmt(leg.km)} km${ftag}${leg.h ? ' · ' + fmtH(leg.h) : ''}${tag}${long ? ` · plus de ${fmt(maxKm())} km` : leg.km > maxKm() && s.extra?.longOk ? ' · long accepté ✔' : ''}</div>`;
    }
    if (isNight(s) && s.nights > 0) n++;
    const dateInput = `<input type="date" class="dt" value="${toIso(arrival(i))}" onchange="act('date', ${i}, this.value)" title="${s.type === 'start' ? 'Date de départ' : 'Date d\'arrivée'}">`;
    const nightsInput = isNight(s) ? ` · <input type="number" inputmode="numeric" class="nt" min="0" max="365" value="${s.nights}" onchange="act('setNights', ${i}, +this.value)" title="Nuits (0 = arrêt de visite)"> ${s.nights === 0 ? 'nuit · 📍 visite' : 'nuit' + (s.nights > 1 ? 's' : '')}` : '';
    html += `<div class="step">
      <span class="n ${s.type}">${s.type === 'start' ? '⌂' : s.type === 'dest' ? '★' : s.nights === 0 ? '📍' : n}</span>
      <div class="d"><b onclick="${isBlankTrip() ? 'newTripFlow(true)' : `focusStep(${i})`}">${esc(s.name)}</b>
        <small class="cmp">${shortDate(arrival(i))}${isNight(s) && s.nights > 0 ? ` · ${s.nights} n` : ''}${milestones().some(m => m.i === i && !m.ok) ? ' <span style="color:var(--bad)">⚠</span>' : ''}</small>
        <small>${s.type === 'start' ? 'Départ ' : s.type === 'dest' ? 'Arrivée ' : ''}${dateInput}${nightsInput}</small>
        <small class="gps">GPS <input value="${isBlankTrip() ? '' : gpsText(s)}" title="${esc(GPS_HELP)}" onchange="act('gps', ${i}, this.value)"></small>
        ${milestoneHtml(i)}${s.extra?.note ? `<small>ℹ ${esc(s.extra.note)}</small>` : ''}${s.extra?.addr ? `<small>📍 <a href="${goUrl(s)}" target="_blank" rel="noopener">${esc(s.extra.addr)}</a></small>` : ''}${s.extra?.alts?.length ? `<small>🔁 Rechange : ${s.extra.alts.map(a => esc(a.name)).join(' · ')}</small>` : ''}</div>
      ${isNight(s) ? `<div class="ctl"><button onclick="act('up', ${i})" title="Monter">↑</button><button onclick="act('down', ${i})" title="Descendre">↓</button></div>` : ''}
    </div>`;
  });
  $('stepList').innerHTML = html;
  $('phase2Box').hidden = profile !== 'perso' || !!trip.local || trip.steps.some(s => /calgary/i.test(s.name));
}

// Ajoute la suite proposée (data.js PHASE2) après la destination actuelle (Yellowstone),
// puis ajuste le séjour à Yellowstone pour arriver à Calgary pendant le Stampede (vers le 12 juillet).
$('addPhase2').onclick = () => {
  const steps = trip.steps, last = steps[steps.length - 1];
  // Une seule fois : la suite contient Calgary
  if (steps.some(s => /calgary/i.test(s.name))) { $('phase2Box').hidden = true; return; }
  if (last.type === 'dest') {
    const by = stepBy(last);
    last.extra = { ...(last.extra || {}), ...(by ? { by, label: last.extra?.label || 'Arrivée visée' } : {}) };
    last.type = 'c';
    last.nights = Math.max(last.nights, 3);
    last.leaveRig ??= true;
  }
  PHASE2.forEach(p => steps.push(newStep(structuredClone(p))));
  const ci = steps.findIndex(s => s.extra?.from);
  const gap = dayDiff(arrival(ci), parseIso('2027-07-12'));
  last.nights = Math.min(7, Math.max(1, last.nights + gap));   // au plus une semaine à Yellowstone
  refresh(true);
  fitRoute();
};

// ---------- Calendrier ----------
function renderCalendar() {
  const days = $('days');
  days.innerHTML = '';
  let k = 0;
  trip.steps.forEach((s, i) => {
    for (let j = 0; j < s.nights; j++, k++) {
      const d = addDays(parseIso(trip.startIso), k);
      const el = document.createElement('div');
      el.className = 'd-' + s.type;
      el.textContent = d.getDate() === 1 ? `${d.getDate()}/${d.getMonth() + 1}` : d.getDate();
      el.title = `${d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long' })} · ${s.name}`;
      el.onclick = () => focusStep(i);
      days.appendChild(el);
    }
  });
  const arrive = addDays(parseIso(trip.startIso), k);
  const el = document.createElement('div');
  el.className = 'd-dest';
  el.textContent = `${arrive.getDate()}/${arrive.getMonth() + 1}`;
  el.title = `Arrivée : ${trip.steps[trip.steps.length - 1].name}`;
  el.onclick = () => focusStep(trip.steps.length - 1);
  days.appendChild(el);
  days.style.gridTemplateColumns = `repeat(${k + 1}, minmax(22px, 1fr))`;

  const ms = milestones();
  const m = $('margin');
  m.textContent = ms.length ? ms.map(x => `${x.ok ? '✔' : '⚠'} ${x.short}`).join(' · ') : `Fin ${shortDate(arrive)}`;
  m.title = ms.map(x => `${x.s.name} : ${x.msg}`).join(' / ');
  m.className = 'chip ' + (ms.every(x => x.ok) ? 'c' : 'x');
}

// ---------- Jalons de dates (arriver au plus tard / pas avant) ----------
// Compatibilité : une étape Yellowstone sans jalon garde la cible du 1er juillet
const stepBy = s => s.extra?.by ?? (/yellowstone/i.test(s.name) && !s.extra ? YELLOWSTONE_BY : null);
function milestones() {
  return trip.steps.map((s, i) => {
    const by = stepBy(s), from = s.extra?.from;
    if (!by && !from) return null;
    const d = arrival(i), place = s.name.split(/[,(–]/)[0].trim();
    const late = by ? dayDiff(parseIso(by), d) : 0, early = from ? dayDiff(d, parseIso(from)) : 0;
    const nightsOff = s.extra?.reserved && s.nights !== s.extra.resNights;
    const ok = late <= 0 && early <= 0 && !nightsOff;
    const msg = (nightsOff ? `${s.nights} nuit(s) prévue(s) au lieu de ${s.extra.resNights} réservée(s) · ` : '') + (late > 0 ? `en retard de ${late} j (au plus tard le ${shortDate(parseIso(by))})`
      : early > 0 ? `trop tôt de ${early} j (pas avant le ${shortDate(parseIso(from))})`
      : by ? `arrivée ${shortDate(d)}${s.extra?.reserved ? '' : `, marge ${-late} j`}` : `arrivée ${shortDate(d)}`);
    const state = ok ? (s.extra?.reserved ? ' (réservé)' : by ? ` (marge ${-late} j)` : '')
      : late > 0 ? ` : retard ${late} j` : early > 0 ? ` : tôt ${early} j` : ' : nuits ≠ réservation';
    return { i, s, ok, msg, short: `${place} ${shortDate(d)}${state}` };
  }).filter(Boolean);
}
function milestoneHtml(i) {
  const x = milestones().find(m => m.i === i);
  if (!x) return '';
  const r = x.s.extra?.reserved && x.ok ? ` · ${x.s.extra.resNights} nuit(s) réservée(s)` : '';
  const what = x.s.extra?.reserved ? `Réservé${x.s.extra.resName ? ' – ' + esc(x.s.extra.resName) : ''}` : esc(x.s.extra?.label || 'Jalon');
  return `<small style="color:${x.ok ? 'var(--ok)' : 'var(--bad)'}">📌 ${what} : ${x.msg}${r}</small>`;
}

// ---------- Compteurs de séjour (États-Unis, hors Québec) ----------
const longDate = d => d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
// v1.70 : limite selon la nationalité. Canadien : ~182 j par 12 mois glissants. Exemption de visa (ESTA) :
// 90 j par séjour. Visa B-2 : en général 6 mois par séjour, la vraie limite est la date du I-94.
const usRule = () => {
  const n = settings.nationality || 'ca';
  return n === 'vwp' ? { n, per: 'stay', limit: 90 } : n === 'b2' ? { n, per: 'stay', limit: 180 } : { n, per: 'year', limit: US_LIMIT };
};
const usMaxOf = days => usRule().per === 'year' ? usRollingMax(days) : Math.max(0, ...usPeriods(days).map(p => p.days));
const NAT_NOTE = {
  ca: 'Canadiens : en général jusqu’à 6 mois par séjour, et environ 182 jours par période de 12 mois. L’agent fixe la date à l’entrée (I-94).',
  vwp: 'Exemption de visa (ESTA) : 90 jours au maximum, sans prolongation. Un aller-retour au Canada ou au Mexique ne remet généralement pas le compteur à zéro.',
  b2: 'Visa B-2 : en général jusqu’à 6 mois par séjour. La date qui compte est celle inscrite sur votre I-94 (i94.cbp.dhs.gov).'
};
function renderDays() {
  const days = dayLog(trip.steps, trip.startIso, actualRegions());
  const periods = usPeriods(days);
  const planned = periods.reduce((t, p) => t + p.days, 0);
  const rule = usRule(), LIM = rule.limit;
  const max = usMaxOf(days);
  $('dNat').value = rule.n;
  $('dNatNote').textContent = NAT_NOTE[rule.n];
  $('dI94Row').hidden = rule.n !== 'b2';
  $('dI94').value = settings.i94 || '';
  // v2.75 : RAMQ seulement pour un résident du Québec (province choisie en tête de la boîte)
  const prov = settings.province || '';
  $('dProvRow').hidden = rule.n !== 'ca';
  $('dProv').value = prov;
  $('dQcCol').hidden = rule.n !== 'ca' || prov !== 'QC';
  $('dProvNote').textContent = rule.n !== 'ca' ? ''
    : !prov ? 'Résident du Québec ? Choisissez Québec pour voir les jours hors Québec (RAMQ).'
    : prov !== 'QC' ? 'Le compteur d’absence de la province (assurance maladie) n’existe que pour le Québec pour l’instant ; vérifiez la règle de votre province.' : '';
  $('dUsMaxLbl').textContent = rule.per === 'year' ? 'Maximum sur 12 mois glissants' : 'Plus long séjour continu';
  $('dUsPlanned').textContent = `${planned} j`;
  $('dUsMax').textContent = `${max} / ${LIM} j`;
  $('dUsMax').style.color = max > LIM ? 'var(--bad)' : '';
  $('dUsPeriods').textContent = periods.length
    ? 'Périodes : ' + periods.map(p => `${shortDate(p.from)} → ${shortDate(p.to)} (${p.days} j)`).join(' · ')
    : 'Aucun jour aux États-Unis dans le trajet planifié.';
  $('hudDays').textContent = `🇺🇸 ${max}/${LIM} j`;
  $('hudDays').className = 'chip ' + (max > LIM ? 'x' : '');
  // v2.74 : trajet sans étape aux États-Unis → partie américaine cachée (ni compteur, ni pastille)
  const noUs = planned === 0;
  $('dUsCol').hidden = noUs; $('dUsCalcNote').hidden = noUs;
  $('dNoUs').hidden = !noUs;
  $('hudDays').hidden = noUs;

  // Calculateur : date d'entrée de l'automne → dernier jour possible aux États-Unis
  const entryIso = settings.usEntry || `${parseIso(trip.startIso).getFullYear()}-09-15`;
  $('dUsEntry').value = entryIso;
  if (rule.per === 'year') {
    const ex = latestUsExit(days, entryIso);
    $('dUsExit').textContent = ex ? longDate(ex.last) : '—';
    $('dUsExitNote').textContent = ex
      ? `Soit ${ex.stay} jours de séjour continu${ex.before ? `, en tenant compte de ${ex.before} jours déjà passés aux États-Unis dans les 12 mois précédents` : ''}.`
      : '';
  } else if (rule.n === 'b2' && settings.i94) {
    $('dUsExit').textContent = longDate(parseIso(settings.i94));
    $('dUsExitNote').textContent = 'Date inscrite sur votre I-94.';
  } else {
    const last = addDays(parseIso(entryIso), LIM - 1);
    $('dUsExit').textContent = longDate(last);
    $('dUsExitNote').textContent = rule.n === 'vwp'
      ? `Soit ${LIM} jours au maximum (ESTA). Vérifiez la date de votre I-94.`
      : 'Estimation : 6 mois environ. Inscrivez la date de votre I-94 ci-dessus dès votre entrée.';
  }

  // RAMQ : année civile du départ
  const year = parseIso(trip.startIso).getFullYear();
  const qc = qcAbsence(days, year);
  // Une ligne par année civile couverte par le trajet (ex. 2027 et 2028)
  const years = [...new Set(days.map(d => d.date.getFullYear()))];
  $('dQcYearLbl').textContent = 'Prévus au trajet';
  $('dQcPlanned').textContent = years.map(y => `${y} : ${qcAbsence(days, y).planned} j`).join(' · ');
  $('dQcProjected').textContent = qc.stillAway ? `${qc.projected} j` : '—';
  const over = Math.max(qc.planned, qc.projected) >= QC_LIMIT;
  const sept = !!settings.septennial;
  $('dQcSept').checked = sept;
  $('dQcSeptYear').textContent = year;
  $('dQcProjected').style.color = over && !sept ? 'var(--bad)' : over ? 'var(--ok)' : '';
  // L'année septennale ne couvre qu'une année civile : l'année suivante, la règle des 183 jours
  // s'applique de nouveau. Absent dès le 1er janvier, il faut être revenu au plus tard le 182e jour.
  $('dQcNext').textContent = shortDate(addDays(new Date(year + 1, 0, 1), QC_LIMIT - 1)) + ` ${year + 1}`;
  $('dQcNote').textContent = !over
    ? `Moins de ${QC_LIMIT} jours d'absence en ${year} selon le trajet planifié.`
    : sept
      ? `Année septennale ${year} : l'absence de 183 jours ou plus est permise cette année-là, à condition d'en avoir avisé la RAMQ avant le départ. En ${year + 1}, la règle des 183 jours revient : être de retour au Québec au plus tard vers la date indiquée ci-dessus.`
      : `Au-delà de ${QC_LIMIT - 1} jours d'absence en ${year} : l'admissibilité à la RAMQ serait perdue pour toute l'année, sauf année septennale (une fois tous les 7 ans, sur avis à la RAMQ avant le départ).`;
}
$('dQcSept').onchange = e => { settings.septennial = e.target.checked; saveSettings(); renderDays(); };
$('dUsEntry').onchange = e => { settings.usEntry = e.target.value; saveSettings(); renderDays(); };
$('dProv').onchange = e => { settings.province = e.target.value; saveSettings(); renderDays(); };
$('dNat').onchange = e => { settings.nationality = e.target.value; saveSettings(); renderDays(); };
$('dI94').onchange = e => { settings.i94 = e.target.value; saveSettings(); renderDays(); };

// ---------- Rattrapage d'un retard (propositions, aperçu, application) ----------
const cuChosen = new Set();
let cuFromId = null;

// Dates des jalons pour une liste d'étapes quelconque (aperçu sans toucher au voyage)
function milestoneDates(steps) {
  const out = new Map();
  let d = parseIso(trip.startIso);
  steps.forEach(s => {
    const by = stepBy(s), from = s.extra?.from;
    if (by || from) {
      const late = by ? dayDiff(parseIso(by), d) : 0, early = from ? dayDiff(d, parseIso(from)) : 0;
      out.set(s.id, { name: s.name.split(/[,(–]/)[0].trim(), date: d, ok: late <= 0 && early <= 0, late, early });
    }
    d = addDays(d, s.nights);
  });
  return out;
}
const msCell = m => !m ? '—'
  : `<span style="color:${m.ok ? 'var(--ok)' : 'var(--bad)'}">${shortDate(m.date)}${m.late > 0 ? ` · retard ${m.late} j` : m.early > 0 ? ` · ${m.early} j trop tôt` : ' ✔'}</span>`;

function renderCatchup() {
  const steps = trip.steps;
  if (!cuFromId || !steps.some(s => s.id === cuFromId)) cuFromId = steps[0].id;
  $('cuFrom').innerHTML = steps.slice(0, -1).map(s =>
    `<option value="${s.id}" ${s.id === cuFromId ? 'selected' : ''}>${shortDate(arrival(steps.indexOf(s)))} · ${esc(s.name)}</option>`).join('');
  if (!$('cuKm').value) $('cuKm').value = maxKm() + 100;
  const from = steps.findIndex(s => s.id === cuFromId);
  const delay = Math.max(0, parseInt($('cuDelay').value, 10) || 0);
  const km = parseInt($('cuKm').value, 10) || maxKm();

  const props = proposals(steps, legs, from, km);
  [...cuChosen].forEach(id => { if (!props.some(p => p.id === id)) cuChosen.delete(id); });
  $('cuList').innerHTML = props.length
    ? props.map(p => `<label class="field" style="justify-content:flex-start"><input type="checkbox" data-cu="${p.id}" ${cuChosen.has(p.id) ? 'checked' : ''}>
        <span>${p.kind === 'skip' ? '🚚' : '🏕'} ${esc(p.label)}</span><i style="margin-left:auto">−1 j</i></label>`).join('')
    : '<div class="src">Aucune coupure possible après cette étape à ce rythme. Augmentez les km par jour.</div>';
  $('cuList').querySelectorAll('[data-cu]').forEach(cb => cb.onchange = () => {
    cb.checked ? cuChosen.add(cb.dataset.cu) : cuChosen.delete(cb.dataset.cu);
    renderCatchup();
  });

  const chosen = props.filter(p => cuChosen.has(p.id));
  const saved = chosen.reduce((t, p) => t + p.saves, 0);
  $('cuSummary').textContent = `${saved} jour(s) rattrapé(s)${delay ? ` sur ${delay} de retard` : ''}`;
  $('cuSummary').style.color = delay && saved >= delay ? 'var(--ok)' : '';

  // Aperçu : jalons et jours aux États-Unis, avant et après les coupures choisies
  const late = simulate(steps, from, delay, []);
  const after = simulate(steps, from, delay, chosen);
  const a = milestoneDates(late), b = milestoneDates(after);
  const usA = usMaxOf(dayLog(late, trip.startIso)), usB = usMaxOf(dayLog(after, trip.startIso)), US_LIMIT = usRule().limit;
  $('cuImpact').innerHTML = '<tr><th>Jalon</th><th>Avec le retard</th><th>Avec les coupures</th></tr>' +
    [...a.keys()].map(id => `<tr><td>${esc(a.get(id).name)}</td><td>${msCell(a.get(id))}</td><td>${msCell(b.get(id))}</td></tr>`).join('') +
    `<tr><td>🇺🇸 Jours aux USA (${usRule().per === "year" ? "12 mois" : "plus long séjour"})</td><td>${usA} / ${US_LIMIT}</td><td style="color:${usB > US_LIMIT ? 'var(--bad)' : ''}">${usB} / ${US_LIMIT}</td></tr>`;
  $('cuApply').disabled = !delay && !chosen.length;
  try { $('cuUndo').hidden = !localStorage.getItem('capouest.trip.precatchup'); } catch {}
}
$('cuFrom').onchange = e => { cuFromId = e.target.value; renderCatchup(); };
$('cuDelay').oninput = renderCatchup;
$('cuKm').oninput = renderCatchup;

$('cuApply').onclick = () => {
  const from = trip.steps.findIndex(s => s.id === cuFromId);
  const delay = Math.max(0, parseInt($('cuDelay').value, 10) || 0);
  const chosen = proposals(trip.steps, legs, from, parseInt($('cuKm').value, 10) || maxKm()).filter(p => cuChosen.has(p.id));
  if (!confirm(`Appliquer ${delay ? delay + ' jour(s) de retard et ' : ''}${chosen.length} coupure(s) au voyage ?`)) return;
  try { localStorage.setItem('capouest.trip.precatchup', JSON.stringify(trip.steps)); } catch {}
  trip.steps = simulate(trip.steps, from, delay, chosen);
  cuChosen.clear();
  $('cuDelay').value = 0;
  refresh(true);
  $('cuMsg').textContent = '✔ Rattrapage appliqué. « Annuler le dernier rattrapage » remet le voyage comme avant.';
};
$('cuUndo').onclick = () => {
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem('capouest.trip.precatchup')); } catch {}
  if (!prev || !confirm('Remettre le voyage comme avant le dernier rattrapage ?')) return;
  trip.steps = prev;
  try { localStorage.removeItem('capouest.trip.precatchup'); } catch {}
  refresh(true);
  $('cuMsg').textContent = '✔ Voyage remis comme avant le rattrapage.';
};

// ---------- Indicateurs ----------
// En-tête : départ → destination · mois de départ → mois d'arrivée (durée), tiré du voyage lui-même
// Étape prévue aujourd'hui (avant le départ : la première ; après le retour : la dernière) : position de repli pour la météo
function todayIndex() {
  const st = trip.steps, now = new Date();
  let k = 0;
  for (let i = 0; i < st.length; i++) if (arrival(i) <= now) k = i;
  return k;
}
function stepToday() { return trip.steps.length ? trip.steps[todayIndex()] : null; }
// Prochain jour de route : de l'étape d'aujourd'hui vers la suivante, le jour du départ
function nextLeg() {
  const st = trip.steps, k = todayIndex();
  if (k + 1 >= st.length) return null;
  return { from: st[k], to: st[k + 1], date: arrival(k + 1) };
}

function renderTripTitle() {
  const st = trip.steps, city = s => s.name.split(/[,(–]/)[0].trim();
  const a = arrival(0), b = arrival(st.length - 1);
  const mo = d => d.toLocaleDateString('fr-CA', { month: 'short', year: 'numeric' });
  const months = Math.max(1, Math.round((b - a) / 864e5 / 30.4));
  const el = $('tripTitle');
  el.textContent = '';
  // Nom du voyage (celui du fichier importé), pour savoir quelle version est chargée
  if (trip.name) { const n = document.createElement('b'); n.className = 'tripName'; n.textContent = (trip.local ? '📱 ' : '') + trip.name; el.append(n, ' · '); }
  el.title = trip.local ? 'Voyage sur cet appareil seulement (non synchronisé) · toucher pour changer de voyage' : 'Toucher pour voir Mes voyages';
  el.append(`${city(st[0])} → ${city(st[st.length - 1])} · ${mo(a)} → ${mo(b)} (${months} mois)`);
}

// Tableau de bord : tout de suite s'il est ouvert, sinon un peu plus tard (la fiche d'étape s'affiche
// d'abord ; plusieurs clics de suite = un seul calcul)
let kpisTimer = 0;
function queueKpis() {
  clearTimeout(kpisTimer);
  if (drawer.classList.contains('open') && $('dash').classList.contains('on')) renderKpis();
  else kpisTimer = setTimeout(renderKpis, 400);
}

function renderKpis() {
  const km = legs.reduce((t, l) => t + l.km, 0);
  const hours = legs.reduce((t, l) => t + (l.h || 0), 0);
  const nights = trip.steps.reduce((t, s) => t + s.nights, 0);
  const nb = trip.steps.filter(s => s.type === 'b').reduce((t, s) => t + s.nights, 0);
  const litres = km * lPer100() / 100;
  const set = (id, v) => { $(id).textContent = v; };
  set('kKm', fmt(km));
  set('kHours', legs.every(l => l.h) ? fmtH(hours) : '—');
  set('kDays', nights);
  set('kAvg', fmt(km / Math.max(1, legs.length)));
  set('kL', fmt(litres) + ' L');
  set('kCost', fmt(fuelPlan().cost) + ' $');
  set('kSpent', fstats.totalCost ? fmt(fstats.totalCost) + ' $' : '—');
  renderBudget(litres);
  renderJournal();
  const nc = trip.steps.filter(s => s.type === 'c').reduce((t, s) => t + s.nights, 0);
  const pct = n => nb + nc ? ` (${Math.round(n / (nb + nc) * 100)} %)` : '';
  set('kNightsB', nb + pct(nb));
  set('kNightsC', nc + pct(nc));
  set('kFuel', fuelPts.length);
  $('fuelRange').textContent = `~${fmt(fuelKm())} km`;
  // v2.63 : carburant et réservoir de la fiche
  const tk = tankL(), fromFiche = !!tankFromFiche();
  $('fType').textContent = isGas() ? 'Essence' : 'Diesel';
  $('fTank').textContent = `${fmt(tk)} L${fromFiche ? '' : ' (par défaut)'}`;
  $('fTrig').textContent = `${Math.round(FUEL.threshold * 100)} % (${fmt(tk * FUEL.threshold)} L)`;
  $('fTankHelp').textContent = fromFiche ? '' : 'Inscrivez votre réservoir dans Équipement (case Réservoir du camion ou de l’autocaravane, ex. « 189 L » ou « 50 gal »).';
  document.querySelectorAll('.fuelW').forEach(el => { el.textContent = fuelWord(); });
  $('routeMaxTxt').textContent = `${fmt(maxKm())} km`;
  if (document.activeElement !== $('maxKmDay')) $('maxKmDay').value = maxKm();
  if (document.activeElement !== $('lPer100')) $('lPer100').value = lPer100();
  $('lPer100').disabled = useReal() && !!fstats.lPer100;
  renderDays();
  renderCatchup();
  const p = providerOf(routeOpts());
  $('dashNote').textContent = `Distances : ${PROVIDER_LABEL[p]}. Consommation ${String(lPer100()).replace('.', ',')} L/100 km${useReal() && fstats.lPer100 ? ' (vos pleins)' : ''} et prix ${fuelPrices ? `moyen ${fuelPlan().avg.toFixed(2).replace('.', ',')} $ CA/L selon les régions traversées (détail dans Budget)` : `${priceL().toFixed(2).replace('.', ',')} $ CA/L ${useReal() && fstats.priceL ? '(moyenne de vos pleins)' : 'provisoire'}`}. Tous les montants en $ CA.`;
}

function renderFuelTable() {
  const cost = tankL() * FUEL.threshold * priceL();
  $('fuelTable').innerHTML = '<tr><th>#</th><th>Km</th><th>Secteur</th><th>Plein</th><th>Coût ~</th></tr>' +
    fuelPts.map((p, k) => {
      const a = trip.steps[p.leg], b = trip.steps[p.leg + 1];
      return `<tr><td>${k + 1}</td><td>${fmt(p.km)}</td><td>${esc(a.name.split(',')[0])} → ${esc(b.name.split(',')[0])}</td><td>~${fmt(tankL() * FUEL.threshold)} L</td><td>${fmt(cost)} $</td></tr>`;
    }).join('');
}

// ---------- Actions sur les étapes ----------
function refresh(geometry) {
  saveTrip();
  renderMarkers();
  if (geometry) recompute(); else renderLines();
}

// Choix de rechange sans GPS devenu l'endroit prévu : trouver sa position (OpenStreetMap) pour que la route y passe
async function altLocate(id, q) {
  const i = trip.steps.findIndex(x => x.id === id), s = trip.steps[i];
  if (!s || !q) return;
  // Un favori ⭐ du même nom donne directement la position
  const fav = getFavs().find(f => f.name.trim().toLowerCase() === q.trim().toLowerCase());
  if (fav) { s.lat = fav.lat; s.lng = fav.lng; refresh(true); focusStep(i); return; }
  let r = null;
  try {
    const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ ...nomQuery(q), format: 'json', limit: 1, 'accept-language': 'fr' });
    r = (await (await fetch(u)).json())[0];
  } catch {}
  if (!r) { alert(`Position de « ${q} » introuvable : la route passe encore par l’ancien endroit.

Dans la fiche de l’étape, inscrivez la position GPS (champ GPS) pour déplacer la route.`); return; }
  const lat = +r.lat, lng = +r.lon;
  if (!confirm(`Position trouvée pour « ${q} » :
${r.display_name}
(à ${fmt(hav(s, { lat, lng }))} km de l’ancien endroit)

Déplacer l’étape et la route ici ?`)) return;
  s.lat = lat; s.lng = lng;
  refresh(true);
  focusStep(i);
}

window.act = (what, i, v) => {
  const steps = trip.steps, s = steps[i];
  const hadPopup = !!map.getContainer().querySelector('.leaflet-popup');
  let geometry = false;
  if (what === 'rename') { s.name = v; saveTrip(); renderList(); return; }
  if (what === 'nuit') { openView('nuit', true); showNight(toIso(arrival(i))); return; }
  if (what === 'nights') s.nights = Math.max(0, s.nights + v);   // v1.74 : 0 = arrêt de visite (sans nuit)
  if (what === 'setNights') s.nights = Math.max(0, Math.min(365, Number.isFinite(v) ? v : 1));   // v2.44 : était 30 (77 nuits à Imperial Dam ramenées à 30)
  if (what === 'type') s.type = s.type === 'b' ? 'c' : 'b';
  if (what === 'leaveRig') s.leaveRig = v;
  if (what === 'longOk') s.extra = { ...(s.extra || {}), longOk: v };
  if (what === 'direct') {
    const { direct, ...rest } = s.extra || {};
    s.extra = v ? { ...rest, direct: true } : rest;
    geometry = true;
  }
  if (what === 'ferryRoute') {
    const { ferry, ferryFrom, ferryTo, ...rest } = s.extra || {};
    const [a, b] = (v || '').split('-');
    s.extra = !v ? rest : v === 'auto' ? { ...rest, ferry: true }
      : { ...rest, ferry: true, ferryFrom: { ...FERRY_PORTS[a] }, ferryTo: { ...FERRY_PORTS[b] } };
    geometry = true;
  }
  // Réservation : la date d'arrivée actuelle devient fixe (arriver ni avant ni après)
  if (what === 'reserve') {
    const { reserved, resName, resNights, ...rest } = s.extra || {};
    const iso = toIso(arrival(i));
    if (v) s.extra = { ...rest, reserved: true, resName: resName || '', resNights: s.nights, from: iso, by: iso, label: 'Réservé' };
    else {
      const { from, by, label, ...others } = rest;   // retirer aussi la date fixe posée par la réservation
      s.extra = label === 'Réservé' ? others : rest;
    }
  }
  if (what === 'resName') s.extra = { ...(s.extra || {}), resName: v };
  if (what === 'addr') s.extra = { ...(s.extra || {}), addr: v.trim() };
  if (what === 'altAdd') {
    const [name, where] = v.map(x => (x || '').trim());
    if (!name && !where) return;
    const p = parseGps(where);
    const a = { name: name || (p ? 'Choix de rechange' : where), ...(p || {}), ...(!p && where && name ? { addr: where } : {}) };
    s.extra = { ...(s.extra || {}), alts: [...(s.extra?.alts || []), a] };
  }
  if (what === 'altDel') {
    const alts = (s.extra?.alts || []).filter((_, k) => k !== v);
    const { alts: _, ...rest } = s.extra || {};
    s.extra = alts.length ? { ...rest, alts } : rest;
  }
  // L'endroit de rechange devient l'endroit prévu ; l'endroit prévu passe en tête des rechanges
  if (what === 'altUse') {
    const alts = [...(s.extra?.alts || [])], a = alts.splice(v, 1)[0];
    if (!a) return;
    const old = { name: s.name, lat: s.lat, lng: s.lng, ...(s.extra?.addr ? { addr: s.extra.addr } : {}) };
    const { addr, ...rest } = s.extra || {};
    s.name = a.name;
    if (a.lat != null) { s.lat = a.lat; s.lng = a.lng; geometry = true; }
    else setTimeout(() => altLocate(s.id, a.addr || a.name), 0);   // pas de GPS : chercher l'adresse pour déplacer l'étape
    s.extra = { ...rest, ...(a.addr ? { addr: a.addr } : {}), alts: [old, ...alts] };
  }
  if (what === 'gps') {
    const p = parseGps(v);
    if (!p) { alert('Position GPS non reconnue.\n' + GPS_HELP); renderList(); markers.get(s.id)?.openPopup(); return; }
    s.lat = p.lat; s.lng = p.lng; geometry = true;
    map.panTo([p.lat, p.lng]);
  }
  if (what === 'journal') {
    const { journal, ...rest } = s.extra || {};
    s.extra = v.trim() ? { ...rest, journal: v.trim().slice(0, 4000), journalAt: toIso(new Date()) } : rest;
  }
  // Budget : prix prévu par nuit, montant payé, traversier prévu / payé (vide = retiré)
  if (what === 'money') {
    const [k, raw] = v, n = parseFloat(raw);
    const { [k]: _, ...rest } = s.extra || {};
    s.extra = n >= 0 ? { ...rest, [k]: Math.round(n * 100) / 100 } : rest;
  }
  if (what === 'del') {
    if (s.type === 'dest') { if (steps.length < 3) return; Object.assign(steps[i - 1], { type: 'dest', nights: 0 }); }
    steps.splice(i, 1); map.closePopup(); geometry = true;
  }
  if (what === 'up' && steps[i - 1].type !== 'start') { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; geometry = true; }
  if (what === 'moveAfter' && v !== i && v !== i - 1) {
    steps.splice(i, 1);
    steps.splice(v < i ? v + 1 : v, 0, s);
    geometry = true;
  }
  if (what === 'down' && steps[i + 1].type !== 'dest') { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; geometry = true; }
  // Changer une date d'arrivée allonge ou raccourcit le séjour à l'étape précédente
  // (pour la première étape ou le départ : décale la date de départ)
  if (what === 'date' && v) {
    const delta = dayDiff(arrival(i), parseIso(v));
    const prev = steps[i - 1];
    if (i === 0 || prev.type === 'start') trip.startIso = toIso(addDays(parseIso(trip.startIso), delta));
    else if (prev.nights + delta < 1) alert(`Impossible : ${prev.name} doit garder au moins 1 nuit. Date la plus tôt : ${addDays(arrival(i - 1), 1).toLocaleDateString('fr-CA')}

Si l'étape n'est pas au bon endroit dans le voyage, choisissez « Placer après » dans sa fiche.`);
    else prev.nights += delta;
    if (s.extra?.reserved) s.extra = { ...s.extra, from: toIso(arrival(i)), by: toIso(arrival(i)) };
  }
  refresh(geometry);
  if (hadPopup && ['nights', 'type', 'date', 'leaveRig', 'longOk', 'reserve', 'resName', 'addr', 'gps', 'money', 'journal', 'altAdd', 'altDel', 'altUse', 'moveAfter'].includes(what)) markers.get(s.id)?.openPopup();
};

window.focusStep = i => {
  openView('map');
  const s = trip.steps[i];
  // v2.81 : petit écran : la liste couvre la carte → on la ferme pour voir la fiche
  if (matchMedia('(max-width: 900px)').matches && stage.classList.contains('showsteps')) showSteps(false);
  map.flyTo([s.lat, s.lng], Math.max(map.getZoom(), 8), { duration: .6 });
  setTimeout(() => markers.get(s.id)?.openPopup(), 650);
};

// Ajout d'étape : insérée là où elle allonge le moins le trajet
let adding = false;
function setAdding(on) {
  adding = on;
  $('map').classList.toggle('adding', on);
  $('hint').classList.toggle('on', on);
  $('addBtn').classList.toggle('on', on);
  $('addBtn').textContent = on ? '✕ Annuler' : '+ Étape';   // v1.72 : annuler visible (tablette sans Échap)
}
$('addBtn').onclick = () => { openView('map'); setAdding(!adding); };
$('hintCancel').onclick = e => { e.stopPropagation(); setAdding(false); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && adding) { e.preventDefault(); setAdding(false); } }, true);

map.on('click', e => {
  if (!adding) { openView('map'); return; }   // clic sur la carte = rentrer le tiroir
  addStepAt({ lat: e.latlng.lat, lng: e.latlng.lng });
});
// v1.73 : clic droit (ordinateur) ou appui long (tablette, téléphone) sur la carte → menu « Ajouter une étape ici »
map.on('contextmenu', e => {
  const p = { lat: e.latlng.lat, lng: e.latlng.lng }, gps = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
  window._ctxP = p;
  L.popup({ minWidth: 200 }).setLatLng(e.latlng).setContent(`<div class="pop">
      <button class="btn sm pri" onclick="ctxAdd()">➕ Ajouter une étape ici</button>
      <button class="btn sm mt" onclick="ctxAdd(0)">📍 Arrêt de visite ici (sans nuit)</button>
      <button class="btn sm mt" onclick="ctxStar()">⭐ Marquer d'une étoile</button>
      <button class="btn sm mt" onclick="ctxShare()">📍 Partager ce lieu avec la communauté</button>
      <div class="src mt">GPS : ${gps} <button class="btn sm" onclick="navigator.clipboard?.writeText('${gps}'); this.textContent='✔ Copié'">Copier</button></div>
    </div>`).openOn(map);
});
window.ctxShare = () => { map.closePopup(); if (window._ctxP) lieuOpen({ ...window._ctxP }); };
window.ctxAdd = nights => { map.closePopup(); if (window._ctxP) addStepAt(window._ctxP, nights); };
// v1.76 : étoile (favori, ne change pas la route)
window.ctxStar = () => {
  map.closePopup();
  const p = window._ctxP; if (!p) return;
  const name = prompt('Nom de ce point d’intérêt :', 'Point d’intérêt');
  if (name === null) return;
  addFav({ name: name.trim() || 'Point d’intérêt', ...p });
  undoToast('⭐ Étoile ajoutée (Mes favoris)', false);
};
// v2.86 / v2.87 : menu d'une étape (clic droit sur la carte ou dans la liste), petit menu comme Windows
function stepCtxHtml(s) {
  const i = trip.steps.indexOf(s), last = trip.steps.length - 1;
  const sub = isNight(s) && trip.steps.length > 3 ? trip.steps.map((x, j) => j === i || j === last ? ''
    : `<div class="mi${j === i - 1 ? ' cur' : ''}" onclick="event.stopPropagation(); ${j === i - 1 ? 'hideStepCtx()' : `ctxAfter('${s.id}', ${j})`}">${j === i - 1 ? '✓ ' : ''}${j ? j + '. ' : '⌂ '}${esc(x.name.split(',')[0])} <small>${shortDate(arrival(j))}</small></div>`).join('') : '';
  return `<div class="mh">${esc(s.name)}</div>
    <div class="mi" onclick="ctxOpen('${s.id}')">📂 Ouvrir la fiche</div>
    <div class="mi" onclick="ctxMove('${s.id}')">✋ Déplacer sur la carte</div>
    ${sub ? `<div class="mi has" onclick="ctxSub(this, event)" onmouseenter="ctxSub(this)">↕ Placer après <span class="arr">▸</span><div class="sub">${sub}</div></div>` : ''}
    ${canDel(s) ? `<div class="sep"></div><div class="mi del" onclick="ctxDel('${s.id}')">🗑 Supprimer</div>` : ''}`;
}
const stepCtxBox = document.createElement('div');
stepCtxBox.id = 'stepCtx'; stepCtxBox.className = 'winMenu'; stepCtxBox.hidden = true;
document.body.appendChild(stepCtxBox);
window.hideStepCtx = () => { stepCtxBox.hidden = true; };
function showStepCtx(s, x, y) { showCtxMenu(stepCtxHtml(s), x, y); }
function showCtxMenu(html, x, y) {
  stepCtxBox.innerHTML = html;
  stepCtxBox.hidden = false;
  const w = stepCtxBox.offsetWidth, h = stepCtxBox.offsetHeight;
  stepCtxBox.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
  stepCtxBox.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px';
}
// Sous-menu « Placer après » : à droite (ou à gauche s'il n'y a pas la place), dans l'écran
window.ctxSub = (el, ev) => {
  ev?.stopPropagation();
  const sub = el.querySelector('.sub'); if (!sub || el.classList.contains('open')) return;
  el.classList.add('open');
  const r = el.getBoundingClientRect(), narrow = innerWidth < 520;
  sub.style.maxHeight = Math.min(innerHeight * 0.6, 420) + 'px';
  if (narrow) {   // téléphone : liste fixe, pleine largeur, toujours dans l'écran
    Object.assign(sub.style, { position: 'fixed', left: '8px', right: '8px', minWidth: '0' });
    sub.style.top = Math.max(8, Math.min(r.bottom, innerHeight - sub.offsetHeight - 8)) + 'px';
  } else {
    const w = sub.offsetWidth, h = sub.offsetHeight;
    sub.style.left = (r.right + w + 4 > innerWidth ? -w + 2 : r.width - 2) + 'px';
    sub.style.top = Math.min(-4, innerHeight - 8 - h - r.top) + 'px';
  }
  sub.querySelector('.cur')?.scrollIntoView({ block: 'center' });
};
document.addEventListener('pointerdown', e => { if (!stepCtxBox.hidden && !stepCtxBox.contains(e.target)) hideStepCtx(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideStepCtx(); });
$('stepList').addEventListener('scroll', hideStepCtx, { passive: true });
map.on('movestart zoomstart', hideStepCtx);
stepCtxBox.addEventListener('mouseover', e => {   // survoler un autre choix referme « Placer après »
  const mi = e.target.closest('.mi'); if (!mi || mi.closest('.has')) return;
  stepCtxBox.querySelector('.has.open')?.classList.remove('open');
});
const stepOfCard = t => {
  const card = t.closest('.step'); if (!card || isBlankTrip() || t.closest('input, select, textarea, button, a')) return null;
  return trip.steps[[...$('stepList').querySelectorAll('.step')].indexOf(card)] || null;
};
let lpAt = 0;   // heure du dernier appui long (évite le double menu sur Android)
$('stepList').addEventListener('contextmenu', e => {
  const s = stepOfCard(e.target); if (!s) return;   // dans les cases : menu normal (copier, coller)
  e.preventDefault();
  if (Date.now() - lpAt < 1000) return;
  showStepCtx(s, e.clientX, e.clientY);
});
{
  let timer = 0, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(timer); timer = 0; };
  $('stepList').addEventListener('touchstart', e => {
    const s = stepOfCard(e.target); if (!s || e.touches.length > 1) return;
    const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY;
    timer = setTimeout(() => { timer = 0; lpAt = Date.now(); navigator.vibrate?.(15); showStepCtx(s, x0, y0); }, 500);
  }, { passive: true });
  $('stepList').addEventListener('touchmove', e => { const t = e.touches[0]; if (Math.hypot(t.clientX - x0, t.clientY - y0) > 10) stop(); }, { passive: true });
  $('stepList').addEventListener('touchend', e => { if (Date.now() - lpAt < 600) e.preventDefault(); stop(); });
  $('stepList').addEventListener('touchcancel', stop);
  // le toucher qui a ouvert le menu ne doit pas aussi ouvrir l'étape
  $('stepList').addEventListener('click', e => { if (Date.now() - lpAt < 800) { e.stopPropagation(); e.preventDefault(); } }, true);
}
const ctxIdx = id => trip.steps.findIndex(x => x.id === id);
window.ctxOpen = id => { hideStepCtx(); map.closePopup(); const i = ctxIdx(id); if (i >= 0) focusStep(i); };
window.ctxAfter = (id, v) => {
  hideStepCtx(); map.closePopup();
  const i = ctxIdx(id), s = trip.steps[i]; if (!s) return;
  act('moveAfter', i, v);
  map.closePopup();
  undoToast(`↕ « ${s.name.split(',')[0]} » placée après « ${trip.steps[trip.steps.indexOf(s) - 1]?.name.split(',')[0]} »`);
};
// Déplacer une seule étape, même si le cadenas 🔒 est fermé
window.ctxMove = id => {
  hideStepCtx(); map.closePopup();
  const m = markers.get(id); if (!m) return;
  if (matchMedia('(max-width: 900px)').matches && stage.classList.contains('showsteps')) showSteps(false);
  openView('map');
  if (!map.getBounds().pad(-0.1).contains(m.getLatLng())) map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 9), { duration: .5 });
  m.dragging.enable();
  undoToast('✋ Glissez l’étape à sa nouvelle place', false);
};
window.ctxDel = id => {
  hideStepCtx(); map.closePopup();
  const i = trip.steps.findIndex(x => x.id === id), s = trip.steps[i];
  if (!s || !canDel(s)) return;
  const prev = trip.steps[i - 1];
  if (!confirm(s.type === 'dest' ? `Supprimer l’arrivée « ${s.name} » ?
« ${prev.name} » deviendra la nouvelle arrivée.` : `Supprimer « ${s.name} » ?`)) return;
  act('del', i);
  undoToast(`Étape « ${s.name.split(',')[0]} » supprimée`);
};
// … ou par sa position GPS saisie dans le bandeau
$('hintGo').onclick = () => {
  const p = parseGps($('hintGps').value);
  if (!p) { alert('Position GPS non reconnue.\n' + GPS_HELP); return; }
  $('hintGps').value = '';
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 9));
  addStepAt(p);
};
$('hintGps').onkeydown = e => { if (e.key === 'Enter') $('hintGo').click(); };

// v1.75 : un point placé loin d'une route (> 5 km) empêche le calcul du trajet (pointillés). On le pose
// sur la route la plus proche quand il en est à plus de 300 m.
async function snapToRoad(p) {
  try {
    const q = await nearestRoad(p), d = hav(p, q);
    return d > 0.3 && d < 80 ? { p: q, d } : { p, d: 0 };
  } catch { return { p, d: 0 }; }
}
async function addStepAt(p0, nights = 1) {
  const { p, d } = await snapToRoad(p0);
  const steps = trip.steps;
  let best = 1, bestCost = Infinity;
  for (let i = 1; i < steps.length; i++) {
    const cost = hav(steps[i - 1], p) + hav(p, steps[i]) - hav(steps[i - 1], steps[i]);
    if (cost < bestCost) { bestCost = cost; best = i; }
  }
  const s = newStep({ name: nights ? 'Nouvelle étape' : 'Arrêt de visite', ...p, type: 'b', nights });
  steps.splice(best, 0, s);
  setAdding(false);
  refresh(true);
  markers.get(s.id).openPopup();
  if (d) undoToast(`Étape placée sur la route la plus proche (à ${d < 1 ? Math.round(d * 1000) + ' m' : fmt(d) + ' km'} du point touché)`);
}

// ---------- Retour arrière : ↶ annule la dernière modification du voyage ----------
let undoTimer;
function undoToast(msg, withUndo = true) {
  const el = $('undoToast');
  el.innerHTML = `<span>${esc(msg)}</span>${withUndo && canUndo() ? '<button class="btn sm" onclick="undoLast()">↶ Annuler</button>' : ''}`;
  el.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { el.hidden = true; }, 8000);
}
window.undoLast = () => {
  if (!undoTrip()) return;
  map.closePopup();
  renderMarkers(); recompute();
  undoToast('↶ Modification annulée');
};
$('undoBtn').onclick = () => undoLast();
onUndoChange(() => { $('undoBtn').hidden = !canUndo(); });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) { e.preventDefault(); undoLast(); }
});

// ---------- 🔒 Cadenas : empêche de déplacer les étapes sur la carte par erreur ----------
function renderLock() {
  const b = $('lockBtn'), on = settings.lockSteps;
  b.textContent = on ? '🔒' : '🔓';
  b.classList.toggle('on', !on);
  b.title = on ? 'Étapes verrouillées (toucher pour pouvoir les déplacer sur la carte)' : 'Étapes déverrouillées : on peut les glisser sur la carte (toucher pour verrouiller)';
  $('dragHint').textContent = on
    ? '🔒 Étapes verrouillées sur la carte (toucher 🔒 pour en déplacer une) · ↑↓ pour réordonner'
    : '🔓 Glisser un point sur la carte pour le déplacer · ↑↓ pour réordonner';
}
$('lockBtn').onclick = () => {
  settings.lockSteps = !settings.lockSteps;
  saveSettings();
  renderLock();
  renderMarkers();
  undoToast(settings.lockSteps ? '🔒 Étapes verrouillées' : '🔓 Étapes déplaçables : glissez un point, puis touchez 🔒', false);
};
renderLock();

// ---------- 🗺 Mes voyages (⚙ Paramètres) ----------
// Changer de voyage recharge l'application : tout (carte, calendrier, budget…) repart du voyage choisi
function renderTrips() {
  const city = n => esc((n || '').split(/[,(–]/)[0].trim());
  $('tripsList').innerHTML = listTrips().map(t => `<div class="tr${t.active ? ' on' : ''}">
      <div><b>${esc(t.name)}</b> <span class="chip">${t.local ? '📱 cet appareil' : '🔄 principal'}</span>${t.active ? ' <span class="chip c">ouvert</span>' : ''}</div>
      <div class="src">${city(t.from)} → ${city(t.to)} · ${t.steps} étapes · départ ${esc(t.startIso || '')}</div>
      <div class="row">
        ${t.active ? '' : `<button class="btn sm pri" onclick="tripAct('open', '${t.id}')">Ouvrir</button>`}
        <button class="btn sm" onclick="tripAct('rename', '${t.id}')">✏ Renommer</button>
        ${t.local && t.active ? `<button class="btn sm pri" onclick="tripAct('promote', '${t.id}')" title="Le seul voyage sauvegardé dans le nuage et partagé avec vos autres appareils">☁ En faire mon voyage principal</button>` : ''}
        ${t.local ? `<button class="btn sm" onclick="tripAct('delete', '${t.id}')">🗑 Supprimer</button>`
          : t.active ? `<button class="btn sm" onclick="tripAct('empty', '${t.id}')" title="Le voyage principal ne se supprime pas : on efface son contenu">🗑 Effacer ce voyage</button>` : ''}
      </div>
    </div>`).join('');
}
const tripsReload = msg => { $('tripsMsg').textContent = msg; undoToast(msg, false); setTimeout(() => location.reload(), 600); };
// Ville, adresse ou GPS → { name: « Ville, XX », lat, lng } (OpenStreetMap, Canada et États-Unis) ;
// le code « , XX » sert aux compteurs de jours (États-Unis / hors Québec)
// v2.67 : code postal canadien (A1A 1A1) → cherché au Canada seulement ; ZIP américain (12345) → aux États-Unis seulement.
// Sans ça, un code inconnu d’OpenStreetMap pouvait tomber n’importe où (ex. J5T 3K9 → une route de l’Iowa).
function nomQuery(q) {
  const t = String(q).trim(), ca = t.toUpperCase().match(/^([A-CEGHJ-NPR-TVXY]\d[A-CEGHJ-NPR-TV-Z])\s*-?\s*(\d[A-CEGHJ-NPR-TV-Z]\d)$/);
  if (ca) return { postalcode: ca[1] + ' ' + ca[2], countrycodes: 'ca' };
  if (/^\d{5}(-\d{4})?$/.test(t)) return { postalcode: t.slice(0, 5), countrycodes: 'us' };
  return { q: t, countrycodes: 'us,ca' };
}
const isPostal = q => !('q' in nomQuery(q));
// v2.68 : code canadien absent d’OpenStreetMap → centre du secteur postal (3 premiers caractères).
// Table fsa-ca.json : GeoNames (CC-BY 4.0, www.geonames.org), ~1 650 secteurs.
let fsaTable = null;
async function fsaPlace(q) {
  const n = nomQuery(q);
  if (n.countrycodes !== 'ca') return null;
  try { fsaTable ||= await fetch('fsa-ca.json').then(r => r.json()); } catch { return null; }
  const k = n.postalcode.slice(0, 3), f = fsaTable[k];
  const nm = f && f[2].replace(/\s*\(.*\)/, '').replace(/^(North|South|East|West|Central|Downtown)\s+/i, '').replace(/\s+(North|South|East|West|Central|Northeast|Northwest|Southeast|Southwest|Downtown|Inner|Outer|Upper|Lower|Mid)\b.*?(?=, ..$)/i, '');
  return f ? { name: nm + ' (secteur ' + k + ')', lat: f[0], lng: f[1], fsa: k } : null;
}
async function placeFromText(q) {
  const g = parseGps(q);
  if (g) return { name: q, lat: g.lat, lng: g.lng };
  const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ ...nomQuery(q), format: 'json', limit: 1, addressdetails: 1, 'accept-language': 'fr' });
  const x = (await fetch(u).then(r => r.json()))[0];
  if (!x) return fsaPlace(q);
  const a = x.address || {}, code = (a['ISO3166-2-lvl4'] || '').split('-')[1];
  const city = a.city || a.town || a.village || a.hamlet || a.municipality || x.display_name.split(',')[0];
  return { name: city + (code ? ', ' + code : ''), lat: +x.lat, lng: +x.lon };
}
// Nouveau voyage : fenêtre avec le nom, le départ et la destination ; chaque endroit se tape
// (ville, adresse, GPS) ou se touche sur la carte (« 📍 Sur la carte », nom trouvé par OpenStreetMap)
const ntPick = { from: null, to: null };
let picking = null, pickMark = null;
async function placeFromLatLng(lat, lng) {
  try {
    // v1.87 : niveau de la rue (zoom 18) : « 1790 Rue Joliette, Montréal, QC » au lieu de « Montréal, QC » seulement
    const u = 'https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat, lon: lng, format: 'jsonv2', zoom: 18, addressdetails: 1, 'accept-language': 'fr' });
    const a = (await fetch(u).then(r => r.json())).address || {}, code = (a['ISO3166-2-lvl4'] || '').split('-')[1];
    const city = a.city || a.town || a.village || a.hamlet || a.municipality || a.county;
    const road = a.road || a.pedestrian || a.highway || '', street = road ? (a.house_number ? a.house_number + ' ' : '') + road : '';
    if (city) return { name: [street, city].filter(Boolean).join(', ') + (code ? ', ' + code : ''), lat, lng };
  } catch {}
  return { name: `Point ${lat.toFixed(4)}, ${lng.toFixed(4)}`, lat, lng };
}
// Pendant la création, carte vierge : le voyage ouvert (étapes, trajet, marques, liste) est caché,
// et revient si on annule (créer recharge l'application sur le nouveau voyage)
map.createPane('pickPane').style.zIndex = 650;
const blankMap = on => {
  $('stage').classList.toggle('drafting', on);
  if (on) { map.closePopup(); openView('map'); setTimeout(() => map.invalidateSize(), 50); $('tripTitle').textContent = '🗺 Nouveau voyage en préparation…'; }
  else renderTripTitle();
};
// v2.78 : fill = même fenêtre pour remplir le voyage OUVERT (voyage effacé : départ et destination « à changer »)
let ntFill = false;
window.newTripFlow = (...a) => newTripFlow(...a);
function newTripFlow(fill = false) {
  ntFill = fill === true;
  blankMap(true);
  if (ntFill) $('tripTitle').textContent = '🗺 Choix du départ et de la destination…';
  ntPick.from = ntPick.to = null; ntBusy = false;
  $('ntName').value = $('ntFrom').value = $('ntTo').value = '';
  if (ntFill && !/^Mon voyage$| → /.test(trip.name || '')) $('ntName').value = trip.name || '';   // nom automatique « A → B » : refait avec les nouveaux endroits
  $('ntTitle').textContent = ntFill ? '🗺 Départ et destination du voyage' : '🗺 Nouveau voyage';
  $('ntGo').textContent = ntFill ? 'Placer sur la carte' : 'Créer le voyage';
  $('ntHelp').textContent = ntFill
    ? 'Chaque endroit est vérifié dès que vous quittez la case. Quand les deux sont trouvés, ils sont placés dans ce voyage et la carte s’affiche avec le trajet.'
    : 'Chaque endroit est vérifié dès que vous quittez la case. Quand les deux sont trouvés, le voyage se crée et la carte s’affiche avec le trajet.';
  ['ntFromOk', 'ntToOk', 'ntMsg'].forEach(id => { $(id).textContent = ''; $(id).className = 'acctMsg'; });
  $('ntDlg').showModal();
  $('ntName').focus();
}
// v2.72 : comme les Premiers pas : chaque case vérifiée en la quittant (✔ vert / ✖ rouge dessous) ;
// quand les deux endroits sont trouvés, le voyage se crée tout seul (nom facultatif) et la carte s'affiche.
const ntLbl = k => k === 'from' ? 'Départ' : 'Destination';
const ntK = k => k === 'from' ? 'From' : 'To';
const ntFieldMsg = (k, t, ok) => { const m = $('nt' + ntK(k) + 'Ok'); m.textContent = t; m.className = 'acctMsg ' + (ok ? 'ok' : ok === false ? 'err' : ''); };
const ntSay = (t, ok) => { const m = $('ntMsg'); m.textContent = t; m.className = 'acctMsg ' + (ok ? 'ok' : ok === false ? 'err' : ''); };
const ntSetPicked = (k, pl) => { ntPick[k] = pl; $('nt' + ntK(k)).value = pl.name; ntFieldMsg(k, `✔ ${ntLbl(k)} trouvé : ${pl.name} (GPS ${pl.lat.toFixed(4)}, ${pl.lng.toFixed(4)})`, true); };
const ntSeq = { from: 0, to: 0 };
async function ntCheck(k) {
  const v = $('nt' + ntK(k)).value.trim();
  if (!v) { ntPick[k] = null; ntFieldMsg(k, ''); return null; }
  if (ntPick[k] && ntPick[k].name === v) return ntPick[k];
  const n = ++ntSeq[k];
  ntFieldMsg(k, 'Recherche…');
  let pl = null;
  try { pl = await placeFromText(v); }
  catch { if (n === ntSeq[k]) ntFieldMsg(k, '✖ Recherche impossible (Internet ?). Réessayez dans un moment.', false); return null; }
  if (n !== ntSeq[k]) return ntPick[k];
  if (!pl) {
    ntPick[k] = null;
    ntFieldMsg(k, isPostal(v) ? `✖ Code postal introuvable : « ${v} ». Tapez plutôt la ville (ex. « Joliette, QC »), ou touchez « 📍 Sur la carte ».` : `✖ Endroit introuvable : « ${v} ». Ajoutez la province ou l’État (ex. « Joliette, QC »), ou touchez « 📍 Sur la carte ».`, false);
    return null;
  }
  ntSetPicked(k, pl);
  return pl;
}
let ntBusy = false;
function ntCreate() {
  const a = ntPick.from, b = ntPick.to;
  if (!a || !b || ntBusy || !$('ntDlg').open) return;
  ntBusy = true;
  const n = $('ntName').value.trim() || `${a.name.split(',')[0]} → ${b.name.split(',')[0]}`;
  ntSay(ntFill ? `✔ Les deux endroits sont trouvés. Placement sur la carte…` : `✔ Les deux endroits sont trouvés. Création de « ${n} »…`, true);
  setTimeout(() => {
    if (!$('ntDlg').open) { ntBusy = false; return; }   // annulé entre-temps
    $('ntDlg').close();
    if (ntFill) {   // v2.78 : voyage ouvert rempli sur place
      ntBusy = false; ntFill = false;
      const s0 = trip.steps[0], sN = trip.steps[trip.steps.length - 1];
      Object.assign(s0, { name: a.name, lat: a.lat, lng: a.lng });
      Object.assign(sN, { name: b.name, lat: b.lat, lng: b.lng });
      trip.name = n;
      blankMap(false);
      refresh(true); renderList(); renderMarkers(); renderTripTitle(); renderTrips();
      setTimeout(() => { try { fitRoute(); } catch {} }, 300);
      undoToast(`✔ Placé : ${a.name} → ${b.name}. Le trajet se calcule.`, false);
      return;
    }
    const id = addTrip('blank', n, [a, b]);
    layersFor(id, { clean: true });
    tripsReload(`Création de « ${n} » : ${a.name} → ${b.name}…`);
  }, 1200);
}
['from', 'to'].forEach(k => {
  const K = k === 'from' ? 'From' : 'To';
  $('nt' + K).oninput = () => { ntPick[k] = null; ntFieldMsg(k, ''); ntSay(''); };
  $('nt' + K).addEventListener('change', async () => { if (await ntCheck(k) && ntPick.from && ntPick.to) ntCreate(); });
  $('nt' + K).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $('nt' + K + 'Map').onclick = () => {
    picking = k;
    $('ntDlg').close();
    openView('map');
    $('pickHintTxt').textContent = `Touchez la carte pour placer ${k === 'from' ? 'le départ' : 'la destination'}`;
    $('pickHint').classList.add('on');
    $('map').classList.add('adding');
  };
});
const pickEnd = () => { picking = null; $('pickHint').classList.remove('on'); $('map').classList.remove('adding'); };
$('pickCancel').onclick = e => { e.stopPropagation(); pickEnd(); if (window.ppPick) { window.ppPick = null; window.ppOpen(4); } else $('ntDlg').showModal(); };
map.on('click', async e => {
  if (!picking) return;
  const k = picking, K = k === 'from' ? 'From' : 'To';
  pickEnd();
  if (pickMark) map.removeLayer(pickMark);
  pickMark = L.circleMarker(e.latlng, { pane: 'pickPane', radius: 12, color: '#e53935', weight: 3, fill: false, interactive: false }).addTo(map);
  ntFieldMsg(k, 'Recherche du nom de l’endroit…');
  $('ntDlg').showModal();
  const pl = await placeFromLatLng(e.latlng.lat, e.latlng.lng);
  ntSetPicked(k, pl);
  if (pickMark) { map.removeLayer(pickMark); pickMark = null; }
  if (ntPick.from && ntPick.to) ntCreate();
});
$('ntCancel').onclick = () => { $('ntDlg').close(); blankMap(false); };
$('ntDlg').addEventListener('cancel', () => blankMap(false));   // touche Échap
$('ntGo').onclick = async () => {
  if (!$('ntFrom').value.trim() || !$('ntTo').value.trim()) { ntSay('Indiquez le départ et la destination (tapez un endroit ou touchez « 📍 Sur la carte »).', false); return; }
  ntSay('Vérification des endroits…');
  const [a, b] = await Promise.all([ntCheck('from'), ntCheck('to')]);
  if (!a || !b) { ntSay(`✖ ${!a ? 'Le départ' : 'La destination'} n’est pas trouvé : voyez le message rouge sous la case.`, false); return; }
  ntCreate();
};
function copyTripFlow() {
  const n = prompt('Nom de la copie :', 'Copie de ' + trip.name)?.trim();
  if (!n) return;
  layersFor(addTrip('copy', n), { copy: true });
  renderTrips();   // v2.21 : la copie ne s'ouvre pas, le voyage en cours reste ouvert
  alert(`Copie « ${n} » enregistrée sur cet appareil (📱).\nVotre voyage « ${trip.name} » reste ouvert.\nPour ouvrir la copie : 🗺 Gestion des voyages › Ouvrir.`);
}
function renameTripFlow() { tripAct('rename', trip.id); }
// Supprime le voyage 📱 ouvert et revient au voyage principal (le principal ne se supprime jamais)
function deleteTripFlow() {
  if (!trip.local) return;
  if (!confirm(`Supprimer le voyage « ${trip.name} » de cet appareil ? (On ne peut pas l’annuler.)\nVous reviendrez à votre voyage principal ; pour un nouvel essai : 🗺 Gestion des voyages › ＋ Nouveau voyage.`)) return;
  const gone = trip.name, goneId = trip.id, next = deleteActiveTrip();
  try { localStorage.removeItem('capouest.layers.v1.' + goneId); } catch {}
  if (next) tripsReload(`« ${gone} » supprimé. Ouverture de « ${next} »…`);
}
window.tripAct = (what, id) => {
  const t = listTrips().find(x => x.id === id);
  if (!t) return;
  if (what === 'open' && openTrip(id)) tripsReload(`Ouverture de « ${t.name} »…`);
  if (what === 'rename') {
    const n = prompt('Nouveau nom du voyage :', t.name)?.trim();
    if (n) { renameTrip(id, n); renderTrips(); if (t.active) renderTripTitle(); }
  }
  if (what === 'empty' && t.active) emptyTripFlow();
  if (what === 'promote' && t.active && t.local) {
    const main = listTrips().find(x => !x.local);
    if (!confirm(`Faire de « ${t.name} » votre voyage principal ?\n\nIl sera sauvegardé dans le nuage et apparaîtra sur vos autres appareils (connectés au même compte).`
      + (main ? `\n\nL’ancien principal « ${main.name} » n’est pas perdu : il reste sur cet appareil (📱) sous le nom « ${main.name} (ancien principal) ».` : ''))) return;
    if (promoteTrip()) tripsReload(`☁ « ${t.name} » est maintenant votre voyage principal. Sauvegarde dans le nuage…`);
  }
  if (what === 'delete' && t.active) deleteTripFlow();
  else if (what === 'delete' && confirm(`Supprimer le voyage « ${t.name} » de cet appareil ? (On ne peut pas l’annuler.)`) && deleteTrip(id)) {
    try { localStorage.removeItem('capouest.layers.v1.' + id); } catch {}
    renderTrips();
  }
};
$('tripNew').onclick = newTripFlow;
$('tripCopy').onclick = copyTripFlow;
// Menu « 🗺 Voyages » de l'en-tête : nouveau, copie, renommer, ouvrir un autre voyage
function renderTripMenu() {
  const others = listTrips().filter(t => !t.active);
  $('tripMenuBox').innerHTML = `<button data-m="new">＋ Nouveau voyage</button>
    <button data-m="copy">⧉ Enregistrer une copie</button>
    <button data-m="rename">✏ Renommer ce voyage</button>
    ${trip.local ? '<button data-m="delete">🗑 Supprimer ce voyage</button>' : '<button data-m="empty">🗑 Effacer ce voyage</button>'}
    ${others.length ? '<div class="sep">Ouvrir :</div>' + others.map(t => `<button data-open="${t.id}">${t.local ? '📱' : '🔄'} ${esc(t.name)}</button>`).join('') : ''}
    <div class="sep"></div><button data-m="manage">⚙ Gérer mes voyages</button>`;
}
$('tripMenu').addEventListener('toggle', () => {
  if (!$('tripMenu').open) return;
  renderTripMenu();
  // S'ouvre du côté où il y a de la place (bouton à gauche sur tablette en portrait, à droite sur grand écran)
  const r = $('tripMenu').getBoundingClientRect(), box = $('tripMenuBox').style;
  if (r.left < innerWidth / 2) { box.left = '0'; box.right = 'auto'; } else { box.left = 'auto'; box.right = '0'; }
});
$('tripMenuBox').onclick = e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  e.preventDefault(); e.stopPropagation();
  $('tripMenu').open = false;
  const m = btn.dataset.m;
  if (btn.dataset.open) tripAct('open', btn.dataset.open);
  else if (m === 'new') newTripFlow();
  else if (m === 'copy') copyTripFlow();
  else if (m === 'rename') renameTripFlow();
  else if (m === 'delete') deleteTripFlow();
  else if (m === 'empty') emptyTripFlow();
  else if (m === 'manage') $('tripTitle').onclick();
};
document.addEventListener('click', e => { if ($('tripMenu').open && !$('tripMenu').contains(e.target)) $('tripMenu').open = false; });
$('tripTitle').onclick = () => { openView('params', true); openParam('tripsBox'); renderTrips(); setTimeout(() => $('tripsBox').scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); };
renderTrips();

// v2.16 : 🗑 Effacer ce voyage (le voyage principal ne se supprime pas : il garde son nom et son lien avec le compte)
function emptyTripFlow() {
  if (!confirm(`Effacer le voyage « ${trip.name} » ?\nToutes ses étapes sont remplacées par un départ et une destination « à changer ».${trip.local ? '' : '\nLa version vide remplace aussi celle sauvegardée dans le nuage.'}\nOn ne peut pas l’annuler : exportez-le d’abord si vous voulez le garder.`)) return;
  const name = trip.name;
  resetTrip();
  trip.name = name; saveTrip();
  renderMarkers(); recompute(); fitRoute(); renderTrips();
  setTimeout(() => newTripFlow(true), 400);   // v2.78 : on enchaîne sur le choix du départ et de la destination
}
$('resetBtn').onclick = emptyTripFlow;

// ---------- Mode conduite : où suis-je sur le trajet, et qu'est-ce qui vient ----------
// Lieux de « Mes guides » projetés sur chaque tronçon (calculé une fois par tronçon)
const guideCache = new WeakMap();
function guidesOnLeg(leg) {
  if (!guideCache.has(leg)) {
    const scale = leg.km / (lineKm(leg.coords) || 1);
    guideCache.set(leg, getPlaces().filter(p => p.cat !== 'camping').map(p => ({ p, pr: project(p, leg.coords) }))
      .filter(x => x.pr.off <= 10).map(x => ({ ...x.p, alongKm: x.pr.along * scale })));
  }
  return guideCache.get(leg);
}
onPlacesChange(() => legs.forEach(l => guideCache.delete(l)));

function renderDrive(pos) {
  const box = $('drive');
  if (!legs.length) { box.hidden = true; return; }
  // Tronçon le plus proche (on cherche d'abord autour du précédent, puis partout)
  let best = { off: Infinity };
  let kmBefore = 0;
  legs.forEach((leg, li) => {
    const pr = project(pos, leg.coords);
    if (pr.off < best.off) best = { off: pr.off, li, km: kmBefore + pr.along * (leg.km / (pr.total || 1)), frac: pr.along / (pr.total || 1) };
    kmBefore += leg.km;
  });
  const myKm = best.km, leg = legs[best.li];
  // Sur le trajet prévu : on retient où on en est (point de départ du retour en cas de détour) ;
  // de retour sur le trajet, le chemin de retour n'est plus utile
  if (best.off < 0.5) onKm = myKm;
  if (detour && best.off < 0.5) clearDetour();
  const next = detour ? trip.steps.find(s => s.id === detour.toId) || trip.steps[best.li + 1] : trip.steps[best.li + 1];
  let nextKm = legs.slice(0, best.li + 1).reduce((t, l) => t + l.km, 0) - myKm;
  let hours = (leg.h || leg.km / 80) * (1 - best.frac);
  let backKm = 0;
  if (detour) {
    // Reste du chemin de retour, puis le trajet prévu depuis le point où on le rejoint jusqu'à l'étape
    const pr = project(pos, detour.coords), left = 1 - pr.along / (pr.total || 1);
    const dl = legs[detour.li], legEnd = legs.slice(0, detour.li + 1).reduce((t, l) => t + l.km, 0);
    const rest = Math.max(0, legEnd - detour.rejoinKm);
    backKm = detour.km * left;
    nextKm = backKm + rest;
    hours = detour.h * left + (dl.h || dl.km / 80) * rest / (dl.km || 1);
  }
  const eta = new Date(Date.now() + hours * 36e5).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });

  // Prochaine station facile (sinon faisable) devant nous, et prochain plein prévu
  const ahead = stations.filter(s => s.km > myKm + 1);
  const st = ahead.find(s => s.level === 1) || ahead.find(s => s.level === 2);
  const plein = fuelPts.find(p => p.km > myKm);

  // Prochaine découverte : guides personnels (10 km du trajet) et découvertes OSM, dans les 300 km
  let poi = null, legStart = myKm - best.frac * leg.km;
  for (let li = best.li; li < legs.length && legStart < myKm + 300; li++) {
    guidesOnLeg(legs[li]).forEach(g => {
      const km = legStart + g.alongKm;
      if (km > myKm + 0.5 && (!poi || km < poi.km)) poi = { name: g.name, icon: PLACE_CATS[g.cat]?.icon || '★', km };
    });
    legStart += legs[li].km;
  }
  const osm = pois.find(p => p.km > myKm + 0.5 && p.mode !== 'check');
  if (osm && (!poi || osm.km < poi.km)) poi = { name: osm.n || CATS[osm.c]?.label, icon: CATS[osm.c]?.icon || '★', km: osm.km };

  const d = km => `${fmt(km)} km`;
  // Prochain passage bas dans les 30 km devant (sur le trajet prévu)
  const low = clearances.find(c => c.level !== 'green' && c.km > myKm - 0.2 && c.km < myKm + 30);
  const tk = trailKm();
  box.innerHTML = `
    ${detour ? `<div class="back">↩ Retour au trajet prévu dans ${d(backKm)}${detour.provider === 'osrm' || detour.provider === 'ors-car' ? ' <small>(calcul auto, sans restrictions VR)</small>' : ''}
        <button class="btn sm" onclick="clearDetour()">✕</button></div>`
      : best.off > 3 ? `<div class="warn">⚠ Hors du trajet prévu (${d(best.off)})
        <button class="btn sm" id="backBtn" onclick="backToRoute()">↩ Retour au trajet</button></div>` : ''}
    <div class="big">🏁 <b>${esc(next.name.split(',')[0])}</b><span>${d(nextKm)} · ${fmtH(hours)} · arrivée ~${eta}</span></div>
    <div>⛽ ${st ? `<b>${esc(st.name)}</b> <span style="display:inline;color:${LEVEL[st.level].color}">${LEVEL[st.level].label}</span> · ${d(st.km - myKm)}` : 'Aucune station facile connue devant'}
      ${plein ? `<small>Plein prévu (réservoir à 50 %) dans ${d(plein.km - myKm)}</small>` : ''}</div>
    ${low ? `<div class="lowc${low.danger ? ' danger' : ''}">${low.danger ? '⛔' : '⚠'} ${low.kind} : <b>${feet(low.h)}</b> dans ${d(Math.max(0, low.km - myKm))}${low.road ? ` <small>${esc(low.road)}</small>` : ''}</div>` : ''}
    <div>🧭 ${poi ? `${poi.icon} <b>${esc(poi.name)}</b> · ${d(poi.km - myKm)}` : 'Aucune découverte dans les 300 prochains km'}</div>
    <div class="src">📍 Parcouru aujourd'hui : ${d(tk.today)} · depuis le début : ${d(tk.total)}</div>
    ${voix.voiceOk() ? `<div class="vline"><button class="btn sm${voix.voiceOn() ? ' on' : ''}" onclick="voiceToggle()">${voix.voiceOn() ? '🔊 Voix activée' : '🔇 Voix coupée'}</button></div>` : ''}`;
  box.hidden = false;
  lastPos = pos; lastNext = next;
  voiceTick(pos, myKm, best.li, next);
}

// v3.03 : 🔊 guidage vocal (voix.js) + alertes VR dites une seule fois
function voiceTick(pos, myKm, li, next) {
  if (!voix.voiceOk() || !voix.voiceOn()) return;
  const leg = legs[li], ferry = leg?.provider === 'ferry' || (next?.extra?.ferry && !routing.ferryTerminals(next, trip.steps[li]));
  voix.update(pos, speedKmh, ferry || !next ? null : { id: next.id, lat: next.lat, lng: next.lng, name: next.name }, routeOpts(), getToken, (coords, src) => {
    layers.voice.clearLayers();
    L.polyline(coords, { color: '#2a7de1', weight: 4, opacity: .55, dashArray: src === 'osrm' ? '6 8' : null, interactive: false }).addTo(layers.voice);
  });
  const dist = km => voix.spokenDist(km * 1000);
  // Pont ou passage bas dans les 5 km
  const low = clearances.find(c => c.level !== 'green' && c.km > myKm && c.km < myKm + 5);
  if (low) voix.say('clr' + low.km.toFixed(2), `Attention : ${low.kind.toLowerCase()} de ${voix.spokenFeet(low.h)} dans ${dist(low.km - myKm)}.${low.danger ? ' Trop bas pour votre VR !' : ''}`);
  // Pente raide qui commence dans les 3 km
  let start = legs.slice(0, li).reduce((t, l) => t + l.km, 0);
  for (let k = li; k < legs.length && start < myKm + 3; k++) {
    for (const g of legs[k].grades || []) {
      const gk = start + g.km;
      if (gk > myKm && gk < myKm + 3) {
        const p = String(Math.round(Math.abs(g.pct))), len = dist(g.len);
        voix.say(`gr${k}-${g.km}`, g.pct < 0
          ? `Descente raide de ${p} pour cent sur ${len}, dans ${dist(gk - myKm)}. Rétrogradez et contrôlez votre vitesse.`
          : `Montée raide de ${p} pour cent sur ${len}, dans ${dist(gk - myKm)}. Surveillez la température du moteur.`);
      }
    }
    start += legs[k].km;
  }
  // Plein prévu dans les 60 km : station facile d'accès dans les 30 km
  const plein = fuelPts.find(p => p.km > myKm);
  const st = plein && plein.km - myKm < 60 && stations.find(s => s.level === 1 && s.km > myKm + 1 && s.km < myKm + 30);
  if (st) voix.say('st' + st.km.toFixed(1), `Station de carburant facile d’accès, ${st.name}, dans ${dist(st.km - myKm)}.`);
}
window.voiceToggle = () => {
  voix.setVoice(!voix.voiceOn());
  if (!voix.voiceOn()) { voix.stopGuide(); layers.voice.clearLayers(); }
  if (lastPos) renderDrive(lastPos);
};
// iPhone / Chrome : la voix ne parle qu'après un premier toucher de l'écran
document.addEventListener('pointerdown', () => voix.unlock(), { once: true, capture: true });

// Retour au trajet : chemin (poids lourd avec la clé ORS) de la position actuelle jusqu'au trajet prévu,
// qu'on reprend ensuite jusqu'à l'étape (la route déjà choisie reste privilégiée)
let detour = null, lastPos = null, lastNext = null, onKm = null;
// Point du trajet prévu le plus proche de la position, devant le dernier endroit où l'on était sur le trajet
// (dans les 150 km suivants), avancé de 1 km pour reprendre la route dans le bon sens, sans demi-tour
function rejoinPoint(pos, fromKm) {
  let best = null, kmBefore = 0;
  const walk = fn => {
    kmBefore = 0;
    for (let li = 0; li < legs.length; li++) {
      const c = legs[li].coords, scale = legs[li].km / (lineKm(c) || 1);
      let along = 0;
      for (let i = 0; i < c.length; i++) {
        if (i) along += hav(c[i - 1], c[i]) * scale;
        if (fn(kmBefore + along, c[i], li) === false) return;
      }
      kmBefore += legs[li].km;
    }
  };
  walk((km, p) => {
    if (km < fromKm) return;
    if (km > fromKm + 150) return false;
    const d = hav(pos, p);
    if (!best || d < best.d) best = { d, km };
  });
  if (!best) return null;
  let target = null;
  walk((km, p, li) => { target = { lat: p[0], lng: p[1], km, li }; if (km >= best.km + 1) return false; });
  return target;
}
window.clearDetour = () => { detour = null; layers.detour.clearLayers(); if (lastPos) renderDrive(lastPos); };
window.backToRoute = async () => {
  if (!lastPos || !lastNext) return;
  const btn = $('backBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Calcul…'; }
  try {
    const back = rejoinPoint(lastPos, onKm ?? 0);
    if (!back) throw new Error('trajet prévu introuvable');
    const r = await routeOnce(lastPos, back, routeOpts());
    detour = { ...r, rejoinKm: back.km, li: back.li, toId: trip.steps[back.li + 1]?.id };
    layers.detour.clearLayers();
    L.polyline(r.coords, { color: '#2a7de1', weight: 6, opacity: .85 }).addTo(layers.detour);
    renderDrive(lastPos);
  } catch (e) {
    alert('Chemin de retour impossible à calculer (réseau ou clé ORS) : ' + e.message);
    if (btn) { btn.disabled = false; btn.textContent = '↩ Retour au trajet'; }
  }
};

// ---------- Outils de la carte ----------
const fitRoute = () => map.fitBounds(L.latLngBounds(trip.steps.map(s => [s.lat, s.lng])), { padding: [40, 40] });
$('zin').onclick = () => map.zoomIn();
$('zout').onclick = () => map.zoomOut();
$('fit').onclick = fitRoute;
// Ma position (GPS de l'appareil) : un appui active le mode conduite (camion sur la carte, la carte suit,
// bandeau prochain plein / découverte / étape), un autre l'arrête
let following = false, firstFix = false, lastFixAt = 0;
const me = L.layerGroup().addTo(map);
const truckIcon = L.divIcon({ className: '', html: '<div class="me">🛻</div>', iconSize: [36, 36], iconAnchor: [18, 18] });
// Pas de délai maximal : Leaflet abandonne sinon après 10 s, alors que le premier point GPS
// d'une tablette (sans aide du réseau cellulaire) peut prendre plus longtemps
const startLocate = () => { map.stopLocate(); lastFixAt = Date.now(); map.locate({ watch: true, enableHighAccuracy: true, maximumAge: 5000, timeout: Infinity }); };
// Le suivi reste actif d'une ouverture à l'autre sur cet appareil (tablette du camion) : l'appli
// s'ouvre alors directement sur la position, zoomée de près ; le portable n'est pas touché
$('locate').onclick = () => {
  following = !following;
  settings.follow = following; saveSettings();
  $('locate').classList.toggle('on', following);
  $('headUp').hidden = !following;
  $('stage').classList.toggle('driving', following);
  if (following) { firstFix = true; $('locate').textContent = '⏳'; startLocate(); voix.unlock('Mode conduite activé.'); }
  else { map.stopLocate(); me.clearLayers(); $('locate').textContent = '◎'; $('drive').hidden = true; detour = null; layers.detour.clearLayers(); northUp(); voix.stopGuide(); layers.voice.clearLayers(); }
};
// Route devant (comme un GPS d'auto) : la carte tourne selon le cap du camion. Le cap vient du GPS
// quand on roule assez vite, sinon de la direction entre deux positions à plus de 25 m ; à l'arrêt,
// on garde le dernier cap. Le bouton 🧭 bascule entre route devant et nord en haut.
let heading = null, headFrom = null;
const northUp = () => { heading = null; headFrom = null; map.setBearing(0); };
const capBetween = (a, b) => {
  const r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r),
    x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};
const updateHeading = e => {
  if (!headFrom) { headFrom = e.latlng; return; }
  if (Number.isFinite(e.heading) && e.speed > 3) heading = e.heading;
  else if (map.distance(headFrom, e.latlng) > 25) heading = capBetween(headFrom, e.latlng);
  else return;
  headFrom = e.latlng;
};
const showHeadUp = () => {
  $('headUp').classList.toggle('on', settings.headUp);
  $('headUp').title = settings.headUp ? 'Route devant (toucher : nord en haut)' : 'Nord en haut (toucher : route devant)';
};
$('headUp').onclick = () => {
  settings.headUp = !settings.headUp; saveSettings(); showHeadUp();
  if (!settings.headUp) map.setBearing(0);
  else if (heading !== null) map.setBearing(-heading);
};
showHeadUp();
// Chrome (Android) coupe le GPS de la page quand l'écran s'éteint ou qu'on passe à une autre appli,
// et ne le relance pas toujours au retour : le camion restait figé. On relance le suivi au retour,
// et aussi s'il n'arrive plus aucune position depuis 30 s.
document.addEventListener('visibilitychange', () => { if (following && !document.hidden) startLocate(); });
setInterval(() => { if (following && !document.hidden && Date.now() - lastFixAt > 30000) startLocate(); }, 10000);
// Vitesse (km/h) : celle du GPS, sinon distance / temps entre deux positions ; lissée
let speedKmh = null, prevFix = null;
const updateSpeed = e => {
  let v = Number.isFinite(e.speed) && e.speed >= 0 ? e.speed * 3.6 : null;
  const t = e.timestamp || Date.now();
  if (v === null && prevFix && t - prevFix.t >= 1000) v = map.distance(prevFix.ll, e.latlng) / (t - prevFix.t) * 3600;
  if (!prevFix || t - prevFix.t >= 1000) prevFix = { ll: e.latlng, t };
  if (v !== null) speedKmh = speedKmh === null ? v : speedKmh * 0.6 + v * 0.4;
};
// Zoom selon la vitesse : de près en ville, plus loin sur l'autoroute. Changé seulement après deux
// positions de suite (pas de va-et-vient) ; en pause une minute si l'utilisateur zoome lui-même.
const zoomFor = v => v < 25 ? 16 : v < 55 ? 15 : v < 85 ? 14 : 13;
let autoZoomPause = 0, ourZoom = false, pendingZoom = null, pendingCount = 0;
map.on('zoomstart', () => { if (following && !firstFix && !ourZoom) autoZoomPause = Date.now() + 60000; });
// Vue qui suit le camion ; en mode route devant, il est placé au tiers du bas de l'écran
// (centre de la carte décalé devant lui, selon son cap) pour voir plus de route devant
const followView = e => {
  let z = map.getZoom();
  if (speedKmh !== null && Date.now() > autoZoomPause) {
    const t = zoomFor(speedKmh);
    if (t !== pendingZoom) { pendingZoom = t; pendingCount = 0; }
    if (++pendingCount >= 2) z = t;
  }
  let center = e.latlng;
  if (settings.headUp && heading !== null) {
    const lat = e.latlng.lat, r = Math.PI / 180;
    const d = map.getSize().y * 0.2 * 156543.03 * Math.cos(lat * r) / 2 ** z;   // mètres
    center = L.latLng(lat + d * Math.cos(heading * r) / 111320, e.latlng.lng + d * Math.sin(heading * r) / (111320 * Math.cos(lat * r)));
  }
  if (z !== map.getZoom()) { ourZoom = true; map.once('zoomend', () => { ourZoom = false; }); }
  map.setView(center, z, { animate: true });
};
map.on('locationfound', e => {
  lastFixAt = Date.now();
  $('locate').textContent = '◎';
  me.clearLayers();
  if (e.accuracy > 50) L.circle(e.latlng, { radius: e.accuracy, color: '#2a7de1', weight: 1, fillOpacity: .1, interactive: false }).addTo(me);
  L.marker(e.latlng, { icon: truckIcon, interactive: false, zIndexOffset: 2000 }).addTo(me);
  updateHeading(e);
  updateSpeed(e);
  addPoint(e.latlng.lat, e.latlng.lng, e.accuracy);
  applyNight();
  if (settings.headUp && heading !== null && Math.abs(((map.getBearing() + heading) % 360 + 540) % 360 - 180) > 3) map.setBearing(-heading);
  // Leaflet ignore un setView demandé pendant une animation de zoom (cadrage du trajet à l'ouverture) :
  // on attend alors la fin de l'animation
  if (firstFix) {
    const zoomIn = () => { ourZoom = true; map.once('zoomend', () => { ourZoom = false; }); map.setView(e.latlng, Math.max(map.getZoom(), 15)); };
    map._animatingZoom ? map.once('zoomend', zoomIn) : zoomIn();
    firstFix = false; framed = true;
  }
  else followView(e);
  renderDrive({ lat: e.latlng.lat, lng: e.latlng.lng });
});
map.on('locationerror', e => {
  map.stopLocate();
  following = false; settings.follow = false; saveSettings(); $('locate').classList.remove('on'); $('headUp').hidden = true; $('stage').classList.remove('driving'); northUp(); $('locate').textContent = '◎'; me.clearLayers(); $('drive').hidden = true;
  voix.stopGuide(); layers.voice.clearLayers();
  alert('Position introuvable : ' + (e.code === 1
    ? 'la localisation est refusée pour CapRoute RV.\n\n'
      + '• Chrome (Android) : touchez l\'icône à gauche de l\'adresse › Autorisations › Position › Autoriser ; vérifiez aussi Paramètres de la tablette › Applications › Chrome › Autorisations › Position.\n'
      + '• iPad : Réglages › Confidentialité › Service de localisation › Safari (ou Chrome) › « Lorsque l\'app est active ».'
    : e.message));
});

document.querySelectorAll('[name=base]').forEach(r => {
  r.checked = r.value === settings.baseMap;
  r.onchange = () => {
    Object.entries(baseMaps).forEach(([k, l]) => k === r.value ? l.addTo(map) : map.removeLayer(l));
    settings.baseMap = r.value;
    // Satellite pris par un bouton « Vue satellite » : temporaire, la carte rouvre en plan au démarrage
    settings.baseMapTemp = tempSwitch && r.value === 'sat';
    saveSettings();
    showBack();
  };
});
showBack();
document.querySelectorAll('[data-lyr]').forEach(cb => cb.onchange = () => {
  const l = layers[cb.dataset.lyr];
  cb.checked ? l.addTo(map) : map.removeLayer(l);
});

// ---------- Navigation : pages plein écran (onglets) et tiroir (depuis la carte) ----------
const drawer = $('drawer'), stage = $('stage');
// page = true : onglet du haut, plein écran à la place de la carte
// page = false : tiroir par-dessus la carte (depuis une fiche ou un bouton de la carte)
window.openView = (t, page = false) => {
  const tab = t === 'map' || !page ? 'map' : t;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  if (t === 'map') { drawer.classList.remove('open', 'page'); return; }
  setAdding(false);
  document.querySelectorAll('.drawer section').forEach(s => s.classList.toggle('on', s.id === t));
  $('drawerTitle').textContent = $(t).dataset.title;
  drawer.classList.toggle('page', page);
  drawer.classList.add('open');
  drawer.scrollTop = 0;
};
document.addEventListener('click', e => {
  const t = e.target.closest('[data-t], [data-open]');
  if (t) openView(t.dataset.t || t.dataset.open, !!t.dataset.t);
});
$('toggleSteps').addEventListener('click', () => {
  stage.classList.toggle(matchMedia('(max-width: 900px)').matches ? 'showsteps' : 'nosteps');
  setTimeout(() => map.invalidateSize(), 50);
});
// v2.64 : accès visible à la liste des étapes quand la fenêtre est étroite
const showSteps = (on = true) => {
  if (matchMedia('(max-width: 900px)').matches) stage.classList.toggle('showsteps', on);
  else stage.classList.toggle('nosteps', !on);
  setTimeout(() => map.invalidateSize(), 50);
};
$('stepsPill').addEventListener('click', () => showSteps(true));
$('stepsClose').addEventListener('click', () => showSteps(false));
// v2.93 : ❓ Aide : le guide s'ouvre (nouvel onglet) à la section de l'écran affiché
{
  const HELP = { map: 'carte', dash: 'tableau', carnet: 'etape', outils: 'outils', nuit: 'tableau', fuel: 'carburant', decouv: 'decouv', equip: 'equip', params: 'params' };
  $('helpBtn').onclick = () => {
    const t = document.querySelector('nav button.on')?.dataset.t || 'map';
    window.open('guide.html#' + (HELP[t] || 'debut'), '_blank', 'noopener');
  };
}
// v2.89 : téléphone : pastilles du bas regroupées ; « ℹ N infos ▴ » les déroule
{
  const hud = $('hud'), tg = $('hudToggle');
  const count = () => {
    const n = [...hud.querySelectorAll('.chip')].filter(c => c !== tg && !c.hidden && c.textContent.trim()).length;
    tg.textContent = `ℹ ${n} info${n > 1 ? 's' : ''} ${hud.classList.contains('open') ? '▾' : '▴'}`;
  };
  tg.onclick = e => { e.stopPropagation(); hud.classList.toggle('open'); count(); };
  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(count, 300); }).observe(hud, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
  count();
}
// v3.00 : téléphone : calendrier caché par défaut, « 📅 Calendrier » l'ouvre (retenu sur l'appareil)
{
  const K = 'capouest.calShow', tg = $('calToggle');
  const set = on => {
    stage.classList.toggle('showcal', on);
    tg.textContent = '📅 Calendrier ' + (on ? '▾' : '▴');
    try { localStorage.setItem(K, on ? '1' : '0'); } catch {}
    setTimeout(() => map.invalidateSize(), 50);
  };
  tg.onclick = e => { e.stopPropagation(); set(!stage.classList.contains('showcal')); };
  set(localStorage.getItem(K) === '1');
}
// v3.00 : téléphone : barre d'onglets en bas (5 boutons ; « Plus » ouvre les autres onglets)
{
  const bn = $('botNav'), more = $('botMore'), MORE = ['carnet', 'nuit', 'fuel', 'decouv', 'equip', 'params'];
  const mark = () => {
    const t = document.querySelector('#tabs button.on')?.dataset.t || 'map';
    const st = t === 'map' && stage.classList.contains('showsteps');
    bn.querySelectorAll('button').forEach(b => {
      const k = b.dataset.b;
      b.classList.toggle('on', k === 'more' ? MORE.includes(t) : k === 'steps' ? st : k === 'map' ? t === 'map' && !st : k === t);
    });
  };
  bn.addEventListener('click', e => {
    const b = e.target.closest('button[data-b]'); if (!b) return;
    const k = b.dataset.b;
    if (k === 'more') { more.hidden = !more.hidden; return; }
    more.hidden = true;
    if (k === 'steps') { openView('map', true); showSteps(true); }
    else { document.querySelector(`#tabs [data-t="${k}"]`)?.click(); if (k === 'map') showSteps(false); }
    mark();
  });
  document.addEventListener('pointerdown', e => { if (!more.hidden && !bn.contains(e.target)) more.hidden = true; });
  new MutationObserver(mark).observe($('tabs'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  new MutationObserver(mark).observe(stage, { attributes: true, attributeFilter: ['class'] });
  mark();
}
// v2.80 : étapes réduites à une ligne (retenu sur l'appareil)
const setCompact = on => {
  document.querySelector('.steps').classList.toggle('compact', on);
  $('stepsCompact').textContent = on ? '➕ Détails' : '➖ Réduire';
  $('stepsCompact').title = on ? 'Afficher les détails des étapes (dates, nuits, GPS)' : 'Réduire les étapes à une ligne chacune';
  localStorage.setItem('capouest.stepsCompact', on ? '1' : '0');
};
setCompact(localStorage.getItem('capouest.stepsCompact') === '1');
$('stepsCompact').addEventListener('click', () => setCompact(!document.querySelector('.steps').classList.contains('compact')));
// v3.09 : 📋 Copier la liste des étapes. Texte lisible (courriel, texto) + tableau HTML : collé dans Excel,
// Google Sheets ou Word, chaque information va dans sa propre case.
function stepsTable() {
  const kind = (s, i) => i === 0 ? 'Départ' : i === trip.steps.length - 1 ? 'Arrivée' : !s.nights ? 'Arrêt de visite' : s.type === 'c' ? 'Camping' : 'Relais / boondock';
  const rows = trip.steps.map((s, i) => {
    const leg = i ? legs[i - 1] : null, ferry = leg?.provider === 'ferry', est = leg && (leg.pending || leg.provider === 'estimate');
    const d = arrival(i);
    return { n: i, date: d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }), name: s.name, kind: kind(s, i),
      nights: s.nights || 0, km: leg ? Math.round(leg.km) : '', h: leg?.h ? fmtH(leg.h) : '', note: ferry ? 'traversier' : est ? 'distance estimée' : '',
      gps: `${(+s.lat).toFixed(5)}, ${(+s.lng).toFixed(5)}` };
  });
  const km = legs.reduce((t, l) => t + (l?.km || 0), 0), nights = trip.steps.reduce((t, s) => t + (s.nights || 0), 0);
  return { rows, km: Math.round(km), nights };
}
$('stepsCopy').onclick = async () => {
  if (isBlankTrip()) { undoToast('✖ Aucune étape à copier : choisissez d’abord le départ et la destination.', false); return; }
  const { rows, km, nights } = stepsTable(), title = `${trip.name || 'Mon voyage'} · départ ${shortDate(parseIso(trip.startIso))} ${trip.startIso.slice(0, 4)}`;
  const text = [title, '', ...rows.map(r => `${r.n ? r.n + '. ' : ''}${r.date} · ${r.name}${r.nights ? ` · ${r.nights} nuit${r.nights > 1 ? 's' : ''}` : r.n && r.n < rows.length - 1 ? ' · arrêt' : ''}${r.km !== '' ? ` · ${fmt(r.km)} km` : ''}${r.h ? ' · ' + r.h : ''}${r.note ? ` (${r.note})` : ''}`),
    '', `Total : ${fmt(km)} km · ${nights} nuits · ${rows.length} étapes`].join('\n');
  const th = ['N°', 'Arrivée', 'Étape', 'Type', 'Nuits', 'Km depuis l’étape précédente', 'Durée', 'Remarque', 'GPS'];
  const html = `<table><tr><th colspan="9">${esc(title)}</th></tr><tr>${th.map(h => `<th>${h}</th>`).join('')}</tr>`
    + rows.map(r => `<tr><td>${r.n}</td><td>${esc(r.date)}</td><td>${esc(r.name)}</td><td>${r.kind}</td><td>${r.nights}</td><td>${r.km}</td><td>${r.h}</td><td>${r.note}</td><td>${r.gps}</td></tr>`).join('')
    + `<tr><td></td><td></td><td><b>Total</b></td><td></td><td><b>${nights}</b></td><td><b>${km}</b></td><td></td><td></td><td></td></tr></table>`;
  try {
    if (window.ClipboardItem && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    } else await navigator.clipboard.writeText(text);
    const b = $('stepsCopy'), was = b.innerHTML; b.innerHTML = '✔<span class="fbTxt"> Copié</span>'; setTimeout(() => { b.innerHTML = was; }, 2500);
    undoToast(`✔ ${rows.length} étapes copiées. Collez-les (Ctrl+V ou appui long › Coller) dans un courriel, un texto, Word, Excel ou Google Sheets.`, false);
  } catch {
    undoToast('✖ Copie refusée par le navigateur. Essayez de nouveau, ou utilisez ⚙ Paramètres › 💾 Données › Exporter l’itinéraire.', false);
  }
};
$('orgSteps').addEventListener('click', () => { openView('map'); showSteps(true); });

// ---------- Largeur des panneaux (glisser la poignée) ----------
const applyWidths = () => {
  stage.style.setProperty('--sw', settings.widths.sw + 'px');
  stage.style.setProperty('--dw', settings.widths.dw + 'px');
};
applyWidths();

function makeGrip(grip, key, fromRight, min, def) {
  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    stage.classList.add('dragging'); drawer.classList.add('dragging');
    const box = stage.getBoundingClientRect();
    const move = ev => {
      const w = fromRight ? box.right - ev.clientX : ev.clientX - box.left;
      settings.widths[key] = Math.round(Math.max(min, Math.min(w, box.width - 80)));
      applyWidths();
      if (key === 'sw') map.invalidateSize();
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      stage.classList.remove('dragging'); drawer.classList.remove('dragging');
      map.invalidateSize();
      saveSettings();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  // Double-clic : largeur par défaut
  grip.addEventListener('dblclick', () => { settings.widths[key] = def; applyWidths(); map.invalidateSize(); saveSettings(); });
}
makeGrip($('drawerGrip'), 'dw', true, 320, 620);
makeGrip($('stepsGrip'), 'sw', false, 240, 320);

// ---------- Paramètres ----------
const orsKey = $('orsKey'), orsMsg = $('orsMsg');
orsKey.value = settings.orsKey;
$('orsOwn').open = !!settings.orsKey;
$('orsShow').onclick = () => { orsKey.type = orsKey.type === 'password' ? 'text' : 'password'; };
$('orsSave').onclick = () => {
  settings.orsKey = orsKey.value.trim();
  saveSettings();
  orsMsg.textContent = settings.orsKey ? 'Clé enregistrée sur cet appareil. Recalcul du trajet en poids lourd…' : 'Clé retirée.';
  recompute();
};
$('orsClear').onclick = () => { orsKey.value = ''; $('orsSave').onclick(); };
// v2.00 : 💲 éviter les routes à péage (cet appareil) : tout le trajet est recalculé
$('avoidTolls').checked = settings.avoidTolls;
$('avoidTolls').onchange = e => { settings.avoidTolls = e.target.checked; saveSettings(); recompute(); };
$('hudGrade').onclick = () => {
  const b = L.featureGroup(layers.grades.getLayers().filter(l => l instanceof L.Polyline));
  if (b.getLayers().length) { if (!map.hasLayer(layers.grades)) { layers.grades.addTo(map); const cb = document.querySelector('[data-lyr=grades]'); if (cb) cb.checked = true; } map.fitBounds(b.getBounds(), { padding: [40, 40] }); }
};
$('hudToll').onclick = () => {
  const b = L.featureGroup(layers.tolls.getLayers().filter(l => l instanceof L.Polyline));
  if (b.getLayers().length) { if (!map.hasLayer(layers.tolls)) { layers.tolls.addTo(map); const cb = document.querySelector('[data-lyr=tolls]'); if (cb) cb.checked = true; } map.fitBounds(b.getBounds(), { padding: [40, 40] }); }
  else { openView('params'); openParam('routeBox'); }
};
// v2.50 : message de la clé en couleur (✔ vert, ✖ rouge)
new MutationObserver(() => { const t = orsMsg.textContent; orsMsg.className = 'acctMsg' + (/^✔|enregistrée/.test(t) ? ' ok' : /^✖/.test(t) ? ' err' : ''); }).observe(orsMsg, { childList: true, characterData: true, subtree: true });
$('orsTest').onclick = async () => {
  const key = orsKey.value.trim();
  // v2.50 : sans clé mais connecté → test du calcul poids lourd fourni par CapRoute (relais)
  if (!key && !currentUser()) { orsMsg.textContent = '✖ Collez d’abord une clé, ou connectez-vous à votre compte (☁ Mon compte).'; return; }
  orsMsg.textContent = 'Test en cours…';
  try {
    const km = await testOrs(key, settings.vehicle, !key);
    orsMsg.textContent = key ? `✔ La clé fonctionne (trajet test : ${km.toFixed(1)} km). Cliquez sur Enregistrer.`
      : `✔ Le calcul poids lourd de CapRoute fonctionne avec votre compte (trajet test : ${km.toFixed(1)} km). Aucune clé nécessaire.`;
  } catch (e) {
    orsMsg.textContent = `✖ ${e.message}`;
  }
};

// Gabarit saisi en pieds, pouces et livres ; conservé en mètres et en tonnes (unités demandées par ORS).
// Seule la dimension modifiée est recalculée, pour ne pas arrondir les autres.
const FT = 0.3048, IN = 0.0254, LB_PER_T = 2204.62;
const ftIn = m => { let ft = Math.floor(m / FT + 1e-6), inch = Math.round((m - ft * FT) / IN); if (inch >= 12) { ft++; inch -= 12; } return [ft, inch]; };
function renderVehicle() {
  const v = settings.vehicle;
  [['height', v.heightM], ['width', v.widthM]].forEach(([k, m]) => { [$(k + 'Ft').value, $(k + 'In').value] = m > 0 ? ftIn(m) : ['', '']; });
  $('lengthFt').value = v.lengthM > 0 ? Math.round(v.lengthM / FT) : '';
  $('weightLb').value = v.weightT > 0 ? Math.round(v.weightT * LB_PER_T / 10) * 10 : '';
  if (!(v.heightM > 0 && v.lengthM > 0 && v.widthM > 0 && v.weightT > 0)) {
    $('vehMetric').textContent = 'Dimensions à inscrire : seules celles inscrites servent au calcul poids lourd et aux passages bas.';
    return;
  }
  $('vehMetric').textContent = `Envoyé au calcul poids lourd : ${v.heightM.toFixed(2).replace('.', ',')} m de haut · ${v.lengthM.toFixed(1).replace('.', ',')} m de long · ${v.widthM.toFixed(2).replace('.', ',')} m de large · ${v.weightT.toFixed(1).replace('.', ',')} t`;
}
document.querySelectorAll('[data-veh]').forEach(inp => inp.onchange = () => {
  const k = inp.dataset.veh, n = id => Math.max(0, parseFloat($(id).value) || 0);
  const x = k === 'heightM' ? n('heightFt') * FT + n('heightIn') * IN
    : k === 'widthM' ? n('widthFt') * FT + n('widthIn') * IN
    : k === 'lengthM' ? n('lengthFt') * FT
    : n('weightLb') / LB_PER_T;
  settings.vehicle[k] = x > 0 ? +x.toFixed(3) : 0;   // v1.98 : champ vidé = dimension non inscrite
  saveSettings(); rigTouched(); renderVehicle(); renderClearances();
  if (hgvOn()) recompute();
});
renderVehicle();
// v2.45 : fiche Équipement + dimensions sauvegardées dans le compte (sync.js, métadonnées de l'utilisateur)
function rigTouched() { try { localStorage.setItem('capouest.rig.at', String(Date.now())); } catch {} }
const vehChanged = () => { renderVehicle(); renderClearances(); if (hgvOn()) recompute(); };

// Export GPX : étapes (waypoints + route) et tracé calculé (track), pour une appli de navigation VR
const xml = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function exportGpx(days) {
  const steps = trip.steps;
  let from = 0, to = steps.length - 1;
  if (days) {
    // Avant le départ : les 7 premiers jours du voyage
    const now = parseIso(toIso(new Date())), start = parseIso(trip.startIso);
    const today = now < start ? start : now, until = addDays(today, days);
    // Étape où l'on dort ce soir (ou le départ si le voyage n'est pas commencé), jusqu'à J+days
    from = now < start ? 0 : Math.max(0, steps.findIndex((s, i) => addDays(arrival(i), s.nights) > today));
    to = steps.findIndex((s, i) => i > from && arrival(i) > until);
    to = to < 0 ? steps.length - 1 : Math.max(from + 1, to);
  }
  const sel = steps.slice(from, to + 1);
  const desc = (s, i) => [`Arrivée ${toIso(arrival(i))}`, isNight(s) ? `${s.nights} nuit${s.nights > 1 ? 's' : ''} (${TYPE_LABEL[s.type]})` : '',
    s.extra?.addr || '', s.extra?.resName ? 'Réservation : ' + s.extra.resName : ''].filter(Boolean).join(' · ');
  const pt = (tag, s, i) => `<${tag} lat="${s.lat.toFixed(6)}" lon="${s.lng.toFixed(6)}"><name>${xml(s.name)}</name><desc>${xml(desc(s, i))}</desc></${tag}>`;
  const trk = legs.slice(from, to).filter(l => l.provider !== 'ferry').map(l => {
    let last = null;
    const kept = l.coords.filter((p, k) => { if (k && k < l.coords.length - 1 && last && hav(last, p) < 0.3) return false; last = p; return true; });
    return `<trkseg>${kept.map(p => `<trkpt lat="${p[0].toFixed(5)}" lon="${p[1].toFixed(5)}"/>`).join('')}</trkseg>`;
  }).join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="CapRoute RV" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${xml(`CapRoute RV : ${sel[0].name.split(',')[0]} → ${sel[sel.length - 1].name.split(',')[0]}`)}</name></metadata>
${sel.map((s, k) => pt('wpt', s, from + k)).join('\n')}
<rte><name>${xml('CapRoute RV – étapes')}</name>
${sel.map((s, k) => pt('rtept', s, from + k)).join('\n')}
</rte>
<trk><name>${xml('CapRoute RV – trajet calculé')}</name>
${trk}
</trk>
</gpx>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
  a.download = `cap-ouest-${days ? days + '-jours-' : ''}${toIso(new Date())}.gpx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('dataMsg').textContent = `✔ GPX créé : ${sel.length} étapes (${sel[0].name.split(',')[0]} → ${sel[sel.length - 1].name.split(',')[0]}).`;
}
$('gpxWeek').onclick = () => exportGpx(7);
$('gpxAll').onclick = () => exportGpx(0);

// v1.68 : export avec choix de l'emplacement (Partager → Drive sur mobile, « Enregistrer sous » sur ordinateur)
$('exportBtn').onclick = async () => {
  const name = `cap-ouest-itineraire-${toIso(new Date())}.json`, json = exportTrip(), msg = $('dataMsg');
  const ok = where => { msg.textContent = `✔ Itinéraire exporté (${trip.steps.length} étapes) : ${name}${where ? ' · ' + where : ''}`; };
  if (window.showSaveFilePicker) {                       // Chrome / Edge sur ordinateur : choisir le dossier
    try {
      const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'Itinéraire CapRoute RV', accept: { 'application/json': ['.json'] } }] });
      const w = await h.createWritable(); await w.write(json); await w.close();
      return ok('à l’endroit choisi');
    } catch (e) { if (e.name === 'AbortError') { msg.textContent = 'Export annulé.'; return; } }
  }
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {        // téléphone / tablette : feuille Partager → Drive, Fichiers…
    try { await navigator.share({ files: [file], title: name }); return ok('envoyé à l’application choisie'); }
    catch (e) { if (e.name === 'AbortError') { msg.textContent = 'Export annulé.'; return; } }
  }
  const a = document.createElement('a');               // autres cas : téléchargement normal
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  ok('dans le dossier Téléchargements');
};
$('importFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  await importText(await file.text(), `« ${file.name} »`);
  e.target.value = '';
};
// v3.06 : import commun au fichier et au texte collé (réponse d'une IA)
async function importText(text, label, asked = false) {
  try {
    // v2.38 : l'import remplace le voyage ouvert : avertir, et garder d'abord une copie 📱 de celui-ci
    let data; try { data = JSON.parse(text); } catch { throw new Error('Ce fichier n’est pas un itinéraire CapRoute RV.'); }
    const t = data.trip || data;
    if (!Array.isArray(t.steps) || t.steps.length < 2) throw new Error('Fichier invalide : aucune étape.');
    const bad = t.steps.findIndex(s => !s || !s.name || !isFinite(+s.lat) || !isFinite(+s.lng) || Math.abs(+s.lat) > 90 || Math.abs(+s.lng) > 180);
    if (bad >= 0) throw new Error(`Étape ${bad + 1} sans nom ou sans position GPS valable : rien n’a été importé.`);
    const backup = 'Avant import du ' + new Date().toLocaleString('fr-CA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (!asked && !confirm(`Importer ${label} dans votre voyage ouvert « ${trip.name} » ?\n\nLes étapes viennent du fichier, mais vos ajouts sur les étapes communes sont GARDÉS (choix de rechange, notes, adresses).\n\nUne copie de votre voyage actuel sera aussi gardée sous le nom :\n« ${backup} » (🗺 Gestion des voyages).\n\nContinuer ?`)) return false;
    layersFor(addTrip('copy', backup), { copy: true });
    const r = importTrip(text);   // v2.39 : fusion
    renderMarkers(); recompute(); fitRoute(); renderTrips();
    const kept = [r.alts && `${r.alts} choix de rechange`, r.notes && `${r.notes} note${r.notes > 1 ? 's' : ''}`, r.fields && `${r.fields} adresse${r.fields > 1 ? 's' : ''} ou détail${r.fields > 1 ? 's' : ''}`].filter(Boolean);
    $('dataMsg').textContent = `✔ Itinéraire importé (${trip.steps.length} étapes).`
      + (kept.length ? ` Vos ajouts gardés : ${kept.join(', ')}.` : ' Aucun ajout à reprendre de votre voyage d’avant.')
      + (r.missing.length ? ` Pas dans le fichier, donc retirée${r.missing.length > 1 ? 's' : ''} : ${r.missing.join(' · ')}. ${r.missing.length > 1 ? 'Elles sont' : 'Elle est'} dans la copie « ${backup} » si vous en avez besoin.` : ` Copie de votre voyage d’avant : « ${backup} ».`);
    return true;
  } catch (err) {
    $('dataMsg').textContent = `✖ ${err.message}`;
    return false;
  }
}

// ---------- v3.06 : 🤖 Planifier avec une IA (ChatGPT, Claude, Gemini…) ----------
// Rien n'est envoyé par l'appli : l'utilisateur copie un texte (demande + règles + voyage), le colle dans
// l'IA de son choix, puis colle la réponse ici. Montants payés, noms de réservation et journal retirés.
function aiPrompt() {
  const t = JSON.parse(exportTrip());
  (t.trip.steps || []).forEach(s => {
    if (!s.extra) return;
    // v3.10 : notes retirées (texte 4 fois plus court : Gemini coupait les longs voyages) ; l'import les remet
    ['paid', 'ferryPaid', 'resName', 'journal', 'note'].forEach(k => delete s.extra[k]);
    if (!Object.keys(s.extra).length) delete s.extra;
  });
  (t.trip.steps || []).forEach(s => { s.lat = Math.round(s.lat * 1e5) / 1e5; s.lng = Math.round(s.lng * 1e5) / 1e5; });
  const v = settings.vehicle || {}, f = fiche();
  const ft = m => { const [a, b] = ftIn(m); return `${a}′ ${b}″ (${String(m).replace('.', ',')} m)`; };
  const rig = { '5w': 'camion + caravane à sellette (fifth wheel)', A: 'autocaravane classe A', B: 'fourgonnette aménagée (classe B)', C: 'autocaravane classe C' }[f.rigType] || 'VR';
  const vr = [rig, v.lengthM > 0 && 'longueur totale ' + ft(v.lengthM), v.heightM > 0 && 'hauteur ' + ft(v.heightM),
    v.weightT > 0 && `poids ${fmt(Math.round(v.weightT * LB_PER_T))} lb`, isGas() ? 'essence' : 'diesel', 'propane à bord (tunnels interdits aux matières dangereuses à éviter)'].filter(Boolean).join(' · ');
  let stops = '';
  if ($('aiStops').checked) {
    const near = (chainsNear(legs, trip.steps) || []).filter(x => x[2] === 'p' || x[2] === 'k').slice(0, 600);
    stops = near.length ? `\nLIEUX DE NUIT PRÈS DU TRAJET (positions exactes, à utiliser de préférence aux villes ; « places VR » = stationnement de nuit pour VR ; Cracker Barrel = places autobus / VR à l’arrière, nuit souvent permise si on le demande) :\n` + near.map(x => x[2] === 'p'
      ? `- ${x[3]} | ${x[0]}, ${x[1]} | ${x[4] || '?'} voie(s) VR${x[6] ? `, ${x[6]} places VR` : ', places VR : aucune ou inconnue'}${x[5]?.includes('d') ? ', vidange' : ''}${x[5]?.includes('p') ? ', propane' : ''}${x[7] ? ' | ' + x[7] : ''}`
      : `- ${x[3]} | ${x[0]}, ${x[1]} | Cracker Barrel`).join('\n') + '\n' : '';
  }
  return `Tu m’aides à planifier mon voyage en VR. Mon itinéraire vient de l’application CapRoute RV (fichier JSON plus bas). Ma demande est À LA FIN de ce message.

MON VR : ${vr}. Distance maximale souhaitée par jour : ${maxKm()} km.

RÈGLES DU FICHIER (à respecter exactement, sinon l’application refusera la réponse) :
1. Réponds avec le fichier JSON COMPLET dans un seul bloc de code, même format que le mien : {"app":"cap-ouest","version":2,"trip":{…}}.
2. Garde le "id" du voyage et le "id" de chaque étape existante, même si tu la déplaces. Une nouvelle étape n’a pas de "id".
3. Ne change pas la première ni la dernière étape (départ et arrivée), ni "startIso" (date de départ), sauf si je le demande.
4. "type" : "c" = camping, "b" = nuit hors camping (relais, stationnement, boondock). "nights" = nombre de nuits ; 0 = arrêt de visite sans nuit.
5. Chaque "name" se termine par « , XX », le code de la province ou de l’État (ex. « , ON », « , TX ») : l’application s’en sert pour compter les jours passés aux États-Unis.
6. "lat" et "lng" en degrés décimaux. N’invente jamais une position : si tu n’es pas sûr, garde la ville et dis-le.
7. Garde tout ce qui est dans "extra". Mes notes sur les étapes ont été retirées pour raccourcir ce message : l’application les remettra, n’en invente pas. Les étapes avec "extra.reserved" sont réservées : ne les déplace pas. Tu peux expliquer un choix dans "extra.note" et garder l’ancien endroit dans "extra.alts" : [{"name": "…", "lat": …, "lng": …}].
8. Après le JSON, explique en quelques lignes ce que tu as changé et ce que je dois vérifier.
${stops}
MON VOYAGE :
\`\`\`json
${JSON.stringify(t)}
\`\`\`

MA DEMANDE (par exemple : « Corrige l’ordre des étapes, journées de ${maxKm()} km au plus, nuits de passage dans des Flying J avec places VR ou des Cracker Barrel. ») :
`;
}
const aiShow = (help, text, go, fn) => {
  $('aiBox').hidden = false; $('aiHelp').innerHTML = help; $('aiText').value = text;
  $('aiGo').textContent = go; $('aiGo').onclick = fn; $('aiGo').hidden = !go;
};
$('aiCancel').onclick = () => { $('aiBox').hidden = true; $('aiText').value = ''; };
const aiOkText = () => `✔ Copié (${trip.steps.length} étapes). Ouvrez ChatGPT, Claude ou Gemini, collez (Ctrl+V ou appui long › Coller), écrivez votre demande à la fin (après « MA DEMANDE »), puis envoyez. Revenez ensuite toucher 📥 Coller la réponse de l’IA.`;
$('aiPrep').onclick = async () => {
  const text = aiPrompt(), msg = $('dataMsg');
  try {
    await navigator.clipboard.writeText(text);
    $('aiBox').hidden = true;
    msg.textContent = aiOkText();
  } catch {
    aiShow('Copie automatique refusée par le navigateur : sélectionnez tout le texte ci-dessous (Ctrl+A ou appui long), copiez-le, puis collez-le dans votre IA.', text, '', null);
    $('aiText').focus(); $('aiText').select();
    msg.textContent = '';
  }
};
$('aiPaste').onclick = () => aiDlgOpen();
// v3.07 : bouton 🤖 IA de l'en-tête (à côté de ☁ Sauvegardé) : petit menu qui mène aux mêmes boutons de 💾 Données
const aiGoto = el => { openView('params', true); openParam('dataBox'); setTimeout(() => $(el).scrollIntoView({ behavior: 'smooth', block: 'center' }), 80); };
// v3.08 : « Préparer » depuis le menu : on reste sur l'écran ouvert, message vert en bulle sous le bouton 🤖
const aiTip = document.createElement('div');
aiTip.id = 'aiTip'; aiTip.hidden = true; aiTip.setAttribute('role', 'status');
document.body.appendChild(aiTip);
let aiTipTimer = 0;
function showAiTip(text) {
  aiTip.innerHTML = `<button class="x" aria-label="Fermer" onclick="this.parentElement.hidden=true">✕</button>${esc(text)}`;
  aiTip.hidden = false;
  const r = $('aiBtn').getBoundingClientRect(), w = aiTip.offsetWidth;
  aiTip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
  aiTip.style.top = (r.bottom + 8) + 'px';
  aiTip.style.setProperty('--ax', (r.left + r.width / 2 - parseFloat(aiTip.style.left)) + 'px');   // pointe de la bulle sous le bouton
  clearTimeout(aiTipTimer); aiTipTimer = setTimeout(() => { aiTip.hidden = true; }, 20000);
}
window.aiMenu = async what => {
  hideStepCtx();
  if (what === 'help') { window.open('guide.html#ia', '_blank', 'noopener'); return; }
  if (what === 'prep') {
    try { await navigator.clipboard.writeText(aiPrompt()); showAiTip(aiOkText()); return; }
    catch {}   // copie refusée : zone de texte à copier dans 💾 Données
  }
  if (what === 'paste') { aiDlgOpen(); return; }
  aiGoto('aiPrep'); $('aiPrep').click();
};
// v3.11 : fenêtre « Coller la réponse de l'IA » : bouton Coller, aperçu des changements, ✔ Appliquer
function aiBody(raw) {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  return m ? m[1] : raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
}
function aiDiff(steps) {
  const key = s => String(s.name || '').trim().toLowerCase();
  const left = trip.steps.slice(), pairs = [];
  steps.forEach((s, i) => {
    let k = left.findIndex(c => s.id && c.id === s.id);
    if (k < 0) k = left.findIndex(c => key(c) === key(s));
    pairs.push(k < 0 ? null : left.splice(k, 1)[0]);
    void i;
  });
  const added = [], nightsCh = [], renamed = [], posCh = [], moved = [];
  steps.forEach((s, i) => {
    const o = pairs[i];
    if (!o) { added.push(`${s.name}${i ? ` <small>(après ${esc(steps[i - 1].name)})</small>` : ''}`.replace(s.name, esc(s.name))); return; }
    if ((+s.nights || 0) !== (o.nights || 0)) nightsCh.push(`${esc(s.name)} : ${o.nights || 0} → ${+s.nights || 0}`);
    if (s.name !== o.name) renamed.push(`${esc(o.name)} → ${esc(s.name)}`);
    else if (hav({ lat: +s.lat, lng: +s.lng }, o) > 0.5) posCh.push(esc(s.name));
  });
  // déplacées : hors de la plus longue sous-suite commune (ordre d'avant / ordre de l'IA)
  const seq = pairs.map(o => o ? trip.steps.indexOf(o) : -1), idx = seq.map((v, i) => i).filter(i => seq[i] >= 0);
  const L = idx.map(() => 1), P = idx.map(() => -1);
  for (let a = 0; a < idx.length; a++) for (let b = 0; b < a; b++) if (seq[idx[b]] < seq[idx[a]] && L[b] + 1 > L[a]) { L[a] = L[b] + 1; P[a] = b; }
  const keep = new Set(); let e = L.indexOf(Math.max(0, ...L)); while (e >= 0) { keep.add(idx[e]); e = P[e]; }
  idx.forEach(i => { if (!keep.has(i)) moved.push(esc(steps[i].name)); });
  const removed = left.map(o => esc(o.name));
  const list = (icon, title, a) => a.length ? `<div><b>${icon} ${title} (${a.length})</b><ul style="margin:2px 0 6px;padding-left:20px">${a.slice(0, 8).map(x => `<li>${x}</li>`).join('')}${a.length > 8 ? `<li>… et ${a.length - 8} autre(s)</li>` : ''}</ul></div>` : '';
  const html = list('➕', 'Étape ajoutée', added) + list('➖', 'Étape retirée', removed) + list('↕', 'Étape déplacée', moved)
    + list('🌙', 'Nuits changées', nightsCh) + list('✏', 'Renommée', renamed) + list('📍', 'Position changée', posCh);
  return { html, n: added.length + removed.length + moved.length + nightsCh.length + renamed.length + posCh.length };
}
const aiDlgShow = (ok, html) => { const d = $('aiDlgDiff'); d.hidden = false; d.className = 'mt ' + (ok ? 'aiOk' : 'aiErr'); d.innerHTML = html; };
function aiDlgCheck() {
  const raw = $('aiDlgText').value.trim();
  $('aiDlgGo').disabled = true;
  if (!raw) { $('aiDlgDiff').hidden = true; return; }
  try {
    const body = aiBody(raw);
    if (!body.trim() && raw.includes('{')) throw new Error('La réponse copiée est incomplète (coupée avant la fin). Dans l’IA, utilisez l’icône ⧉ copier du bloc de code, puis réessayez.');
    if (!body.trim()) throw new Error('Aucun itinéraire dans ce texte : copiez le bloc de code (JSON) de la réponse de l’IA.');
    let data; try { data = JSON.parse(body); } catch { throw new Error('Le bloc copié est incomplet ou abîmé. Dans l’IA, utilisez l’icône ⧉ copier du bloc de code, puis réessayez.'); }
    const t = data.trip || data;
    if (!Array.isArray(t.steps) || t.steps.length < 2) throw new Error('Aucune étape dans la réponse de l’IA.');
    const bad = t.steps.findIndex(s => !s || !s.name || !isFinite(+s.lat) || !isFinite(+s.lng) || Math.abs(+s.lat) > 90 || Math.abs(+s.lng) > 180);
    if (bad >= 0) throw new Error(`Étape ${bad + 1} sans nom ou sans position GPS valable : demandez à l’IA de la corriger.`);
    const d = aiDiff(t.steps);
    aiDlgShow(true, `<div>✔ Réponse lue : <b>${t.steps.length} étapes</b>.${d.n ? ' Changements :' : ' <b>Aucun changement</b> par rapport à votre voyage.'}</div>${d.html}`
      + `<div class="src">Vos notes, choix de rechange et adresses sont gardés. Une copie de votre voyage actuel est faite avant (🗺 Gestion des voyages).</div>`);
    $('aiDlgGo').disabled = !d.n;
  } catch (err) { aiDlgShow(false, '✖ ' + esc(err.message)); }
}
function aiDlgOpen() {
  $('aiDlgText').value = ''; $('aiDlgDiff').hidden = true; $('aiDlgGo').disabled = true;
  $('aiDlg').showModal();
}
$('aiDlgText').addEventListener('input', aiDlgCheck);
$('aiDlgPaste').onclick = async () => {
  try { $('aiDlgText').value = await navigator.clipboard.readText(); aiDlgCheck(); }
  catch { $('aiDlgText').focus(); aiDlgShow(false, '✖ Le navigateur ne permet pas de lire le presse-papiers ici : faites Ctrl+V (ou appui long › Coller) dans la zone ci-dessus.'); }
};
$('aiDlgCancel').onclick = () => $('aiDlg').close();
$('aiDlgGo').onclick = async () => {
  const ok = await importText(aiBody($('aiDlgText').value), 'la réponse de l’IA', true);
  if (ok) { $('aiDlg').close(); undoToast($('dataMsg').textContent, false); }
  else aiDlgShow(false, esc($('dataMsg').textContent));
};
$('aiBtn').onclick = e => {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  showCtxMenu(`<div class="mh">🤖 Planifier avec une IA</div>
    <div class="mi" onclick="aiMenu('prep')" title="Copie votre voyage, votre VR et les règles du fichier, prêts à coller dans ChatGPT, Claude ou Gemini">📋 Préparer pour une IA <small>(copier)</small></div>
    <div class="mi" onclick="aiMenu('paste')">📥 Coller la réponse de l’IA <small>(ajouter des étapes)</small></div>
    <div class="sep"></div>
    <div class="mi" onclick="aiMenu('help')">❔ Comment faire</div>`, r.left, r.bottom + 4);
};
$('clearRoutes').onclick = () => {
  clearRouteCache();
  clearStationCache();
  clearClearanceCache();
  clearPoiCache();
  $('dataMsg').textContent = 'Cache vidé. Recalcul du trajet, des stations et des découvertes…';
  recompute();
};

// ---------- ☁ Mon compte (sauvegarde) — v1.99 ----------
const SYNC_LABEL = {
  init: ['☁ …', 'Démarrage…', ''],
  signedout: ['☁ Pas de sauvegarde', '', 'b'],
  syncing: ['☁ Sauvegarde…', 'Sauvegarde en cours…', ''],
  hold: ['☁ En attente', 'Choisissez d’abord votre mot de passe : la sauvegarde commencera ensuite.', 'b'],
  synced: ['☁ Sauvegardé', '', 'c'],
  offline: ['☁ Hors ligne', 'Hors ligne : la sauvegarde partira au retour du réseau.', 'b'],
  error: ['☁ Erreur de sauvegarde', 'La dernière sauvegarde a échoué.', 'x'],
  unavailable: ['☁ Indisponible', 'Sauvegarde indisponible (hors ligne au démarrage).', 'b'],
};
const ago = ts => {
  if (!ts) return 'jamais';
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return new Date(ts).toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' });
};
let syncUserNow = null, syncStatusNow = 'init';
function renderSyncLast() {
  $('syncLast').textContent = trip.local ? 'ce voyage reste sur cet appareil (📱)' : ago(trip.syncedAt);
}
let relayUser = null;
onStatus((status, detail, user) => {
  syncUserNow = user; syncStatusNow = status;
  // v2.50 : connexion / déconnexion → le calcul poids lourd (relais) s'active ou s'arrête
  if ((user?.id || null) !== relayUser) { relayUser = user?.id || null; if (!settings.orsKey) recompute(); }
  let [chip, text, cls] = SYNC_LABEL[status] || SYNC_LABEL.init;
  if (user && trip.local && status === 'synced') { chip = '☁ Ce voyage : appareil seulement'; cls = 'b'; }
  $('syncChip').textContent = chip;
  $('syncChip').className = 'chip ' + cls;
  $('syncState').textContent = text;
  if (detail && status !== 'synced') $('syncMsg').textContent = detail;
  $('syncSignedOut').hidden = !!user;
  $('syncSignedIn').hidden = !user;
  $('syncUser').textContent = user?.email || '—';
  renderSyncLast();
});
setInterval(() => { if (syncUserNow) renderSyncLast(); }, 60000);
onRemoteChange(() => { renderMarkers(); recompute(); });
$('syncChip').addEventListener('click', () => { openParam('syncBox'); setTimeout(() => $('syncBox').scrollIntoView({ behavior: 'smooth', block: 'start' }), 100); });

// Créer mon compte / J'ai déjà un compte
let acctMode = '';
function acctShow(mode) {
  acctMode = mode;
  $('acctForm').hidden = false;
  $('acctNewRow').hidden = mode !== 'new';
  $('acctPassRow').hidden = mode !== 'have';
  $('syncCodeRow').hidden = true;
  $('acctNew').classList.toggle('pri', mode === 'new');
  $('acctHave').classList.toggle('pri', mode === 'have');
  $('syncMsg').textContent = '';
  $('syncEmail').focus();
}
$('acctNew').onclick = () => acctShow('new');
$('acctHave').onclick = () => acctShow('have');

async function sendCode() {
  const email = $('syncEmail').value.trim();
  // v2.08 (Loi 25) : consentement obligatoire pour créer un compte
  if (acctMode === 'new' && !$('acctConsent').checked) { $('syncMsg').textContent = '✖ Cochez d’abord la case : j’ai lu la politique de confidentialité.'; return; }
  if (!/^\S+@\S+\.\S+$/.test(email)) { $('syncMsg').textContent = '✖ Entrez un courriel valide.'; $('syncEmail').focus(); return; }
  $('syncMsg').textContent = '⏳ Envoi du courriel…';
  try {
    // v2.69 : le lien du courriel ramène aux Premiers pas, même dans un autre navigateur ;
    // v2.95 : seulement si le guide est ouvert en ce moment (pas pour un simple « mot de passe oublié »)
    await signIn(email, $('ppDlg')?.open ? '?pp=2' : '');
    // v2.11 : sans SMTP perso, Supabase envoie un lien (pas de code) ; au retour, l'appli ouvre « mot de passe »
    if (EMAIL_CODE) {   // v2.96 : code à 6 chiffres, tapé ici (pas de nouvelle page)
      window.ppFromCode = !!$('ppDlg')?.open;
      $('syncCodeRow').hidden = false;
      $('syncMsg').textContent = `✔ Courriel envoyé à ${email} (regardez aussi dans les indésirables). Entrez ci-dessous le code à 6 chiffres du courriel « CapRoute RV ».`;
      setTimeout(() => $('syncCode').focus(), 100);
    } else
    $('syncMsg').textContent = `✔ Courriel envoyé à ${email} (regardez aussi dans les indésirables). Ouvrez le courriel « Supabase Auth » et cliquez « Sign in » : CapRoute RV s’ouvrira, connecté. Vous pourrez alors choisir votre mot de passe.`;
  } catch (e) {
    // v2.34 : inscriptions fermées dans Supabase (comptes sur invitation seulement)
    const closed = /signup|sign-up|not allowed|otp_disabled/i.test((e.code || '') + ' ' + e.message);
    $('syncMsg').textContent = closed
      ? (acctMode === 'new'
          ? '✖ Pour l’instant, les comptes sont créés sur invitation seulement. Pour en recevoir une, écrivez à commentaires@caprouterv.com. En attendant, l’application fonctionne sans compte : votre voyage reste dans ce navigateur (pensez à l’exporter).'
          : '✖ Aucun compte n’existe pour ce courriel. Vérifiez l’adresse (aucune faute de frappe ?). Les comptes sont créés sur invitation : écrivez à commentaires@caprouterv.com.')
      : /rate|limit/i.test(e.message) ? '✖ Trop de courriels envoyés. Réessayez dans une heure.' : `✖ ${e.message}`;
  }
}
// v2.96 : true quand les courriels de Supabase (serveur Resend, modèles bilingues de supabase/courriels) ont le code à 6 chiffres
// (gardé ici et non dans config.js : un ancien config.js en cache bloquerait l'appli)
var EMAIL_CODE = true;
$('syncSignIn').onclick = sendCode;
if (EMAIL_CODE) {
  $('acctNewHelp').innerHTML = 'Vous recevrez un courriel de <b>CapRoute RV</b> avec un <b>code à 6 chiffres</b> à taper ici. Vous choisirez ensuite votre mot de passe.';
  $('acctForgotHelp').innerHTML = 'Entrez votre courriel ci-dessus, puis touchez « Mot de passe oublié ? ». Vous recevrez un <b>code à 6 chiffres</b> à taper ici, puis vous choisirez un nouveau mot de passe.';
}
$('acctForgot').onclick = e => { e.preventDefault(); if (!$('syncEmail').value.trim()) { $('syncMsg').textContent = '✖ Entrez d’abord votre courriel ci-dessus.'; $('syncEmail').focus(); return; } sendCode(); };
$('syncVerify').onclick = async () => {
  const email = $('syncEmail').value.trim();
  const code = $('syncCode').value.replace(/\D/g, '');
  if (code.length < 6) { $('syncMsg').textContent = '✖ Entrez le code à 6 chiffres.'; return; }
  $('syncMsg').textContent = 'Vérification…';
  try {
    await verifyCode(email, code);
    $('syncCode').value = '';
    $('syncCodeRow').hidden = true;
    // Après un code (nouveau compte ou mot de passe oublié) : choisir le mot de passe
    $('syncMsg').textContent = '✔ Connecté.';
    askPassword(window.ppFromCode);
  } catch (e) {
    $('syncMsg').textContent = /expired|invalid/i.test(e.message) ? '✖ Code invalide ou expiré. Demandez un nouveau code.' : `✖ ${e.message}`;
  }
};
$('syncCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('syncVerify').click(); });

$('syncPassIn').onclick = async () => {
  const email = $('syncEmail').value.trim(), pass = $('syncPass').value;
  if (!/^\S+@\S+\.\S+$/.test(email) || !pass) { $('syncMsg').textContent = '✖ Entrez votre courriel et votre mot de passe.'; return; }
  $('syncMsg').textContent = 'Connexion…';
  try {
    await signInPassword(email, pass);
    $('syncPass').value = '';
    $('syncMsg').textContent = '✔ Connecté.';
  } catch (e) {
    $('syncMsg').textContent = /invalid/i.test(e.message)
      ? '✖ Courriel ou mot de passe incorrect. Touchez 👁 pour vérifier ce que vous avez tapé (majuscules, espaces). Mot de passe oublié ou jamais choisi ? Touchez « 🔑 Mot de passe oublié ? » : vous recevrez un lien par courriel.'
      : `✖ ${e.message}`;
  }
};
$('syncPass').addEventListener('keydown', e => { if (e.key === 'Enter') $('syncPassIn').click(); });
// v2.30 : 👁 afficher / cacher le mot de passe ; message du compte en couleur (✖ rouge, ✔ vert) et toujours visible
document.querySelectorAll('[data-eye]').forEach(b => b.onclick = () => {
  const inp = $(b.dataset.eye), show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  b.textContent = show ? '🙈' : '👁';
  b.title = show ? 'Cacher le mot de passe' : 'Afficher le mot de passe';
});
new MutationObserver(() => {
  const m = $('syncMsg'), t = m.textContent.trim();
  m.classList.toggle('err', t.startsWith('✖'));
  m.classList.toggle('ok', t.startsWith('✔'));
  if (t) {   // v2.73 : tout message (aussi « Envoi… ») ramené à l'écran, sinon « rien ne se passe »
    // v2.73 : dans les Premiers pas, le message est caché au bas de la fenêtre (ppBody défile) ;
    // « nearest » défile aussi ce conteneur, et le délai passe après le focus() du courriel
    setTimeout(() => m.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  }
}).observe($('syncMsg'), { childList: true, characterData: true, subtree: true });
// v2.38 : messages de ⚙ › 💾 Données aussi en couleur
new MutationObserver(() => {
  const m = $('dataMsg'), t = m.textContent.trim();
  m.classList.toggle('err', t.startsWith('✖'));
  m.classList.toggle('ok', t.startsWith('✔'));
}).observe($('dataMsg'), { childList: true, characterData: true, subtree: true });

$('syncSetPass').onclick = async () => {
  const pass = $('syncNewPass').value;
  if (pass.length < 8) { $('syncMsg').textContent = '✖ Le mot de passe doit avoir au moins 8 caractères.'; return; }
  try {
    await setPassword(pass);
    $('syncNewPass').value = '';
    $('acctPassBox').open = false;
    $('syncMsg').textContent = '✔ Mot de passe enregistré. Sur vos autres appareils : « J’ai déjà un compte », courriel + ce mot de passe.';
  } catch (e) {
    $('syncMsg').textContent = /same|different/i.test(e.message) ? '✔ C’est déjà votre mot de passe.' : `✖ ${e.message}`;
  }
};
$('syncNowBtn').onclick = () => syncNow();
// v2.08 (Loi 25) : supprimer mon compte (double confirmation), puis effacer ou garder les données de l'appareil
$('acctDelete').onclick = async () => {
  if (!confirm('Supprimer définitivement votre compte et toutes vos données sauvegardées dans le nuage ?\nCette action est irréversible.')) return;
  if ((prompt('Pour confirmer, tapez SUPPRIMER') || '').trim().toUpperCase() !== 'SUPPRIMER') { $('syncMsg').textContent = 'Suppression annulée.'; return; }
  $('syncMsg').textContent = 'Suppression…';
  try {
    await deleteAccount();
    $('syncMsg').textContent = '✔ Compte et données du nuage supprimés.';
    if (confirm('Votre compte est supprimé.\nEffacer aussi le voyage et les réglages gardés sur CET appareil ?\n(OK = tout effacer · Annuler = les garder sur l’appareil)')) {
      try { localStorage.clear(); } catch {}
      try { indexedDB.deleteDatabase('capouest'); } catch {}
      setTimeout(() => location.reload(), 300);
    }
  } catch (e) {
    $('syncMsg').textContent = /delete_my_account|function|404|PGRST202/i.test(e.message || e.code || '')
      ? '✖ La suppression n’est pas encore activée sur le serveur. Écrivez à commentaires@caprouterv.com : votre compte sera supprimé à la main.'
      : `✖ ${e.message}`;
  }
};
$('syncOut').onclick = () => { if (confirm('Se déconnecter ? Le voyage reste sur cet appareil, mais n’est plus sauvegardé.')) signOut(); };

// ---------- Chemin parcouru (trace GPS gardée sur cet appareil) ----------
// Redessiné au plus toutes les 10 s (la trace peut compter des dizaines de milliers de points)
const trailRenderer = L.canvas({ padding: 0.3 });
let trailTimer = null, trailDrawn = false;
function renderTrail() {
  trailTimer = null; trailDrawn = true;
  layers.trail.clearLayers();
  trailSegments().forEach(seg => L.polyline(seg, { renderer: trailRenderer, color: '#8e44ad', weight: 5, opacity: .75, interactive: false }).addTo(layers.trail));
  const tk = trailKm();
  $('trailInfo').textContent = tk.total ? `${fmt(tk.total)} km enregistrés sur cet appareil (aujourd'hui : ${fmt(tk.today)} km).` : 'Aucun trajet enregistré pour l’instant.';
}
onTrailChange(() => { if (!trailTimer) trailTimer = setTimeout(renderTrail, trailDrawn ? 10000 : 0); });
$('trailClear').onclick = () => {
  if (!confirm('Effacer tout le chemin parcouru enregistré sur cet appareil ?')) return;
  clearTrail().then(renderTrail);
};

// ---------- Mode nuit de la carte ----------
// Automatique : au coucher du soleil là où on est (position GPS, sinon centre de la carte)
function applyNight() {
  const c = lastPos || (map._loaded ? map.getCenter() : trip.steps[0]);
  const night = settings.night === 'on' || (settings.night === 'auto' && sunDown(Date.now(), c.lat, c.lng));
  $('stage').classList.toggle('night', night);
  $('stage').classList.toggle('sat', settings.baseMap === 'sat');
}
document.querySelectorAll('[name=night]').forEach(r => {
  r.checked = r.value === settings.night;
  r.onchange = () => { settings.night = r.value; saveSettings(); applyNight(); };
});
document.querySelectorAll('[name=base]').forEach(r => r.addEventListener('change', applyNight));
applyNight();
setInterval(applyNight, 60000);

// ---------- Installer l'application (sans la barre de Chrome) ----------
// Le bouton n'apparaît que si Chrome permet l'installation (pas déjà installée)
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
// iPad (se présente comme un Mac avec écran tactile), iPhone : installation par Partager › Sur l'écran d'accueil
const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('installIos').hidden = !ios || standalone;
$('installAndroid').hidden = ios || standalone;
const showInstall = () => {
  const can = !!window.installPrompt && !standalone;
  $('installBtn').hidden = $('installBtn2').hidden = !can;
  $('appState').textContent = standalone ? '✔ Vous utilisez l’application installée.'
    : can ? 'CapRoute RV peut être installée sur cet appareil.' : 'CapRoute RV est ouverte dans le navigateur.';
};
const install = async () => {
  const p = window.installPrompt;
  if (!p) return;
  p.prompt();
  const { outcome } = await p.userChoice;
  if (outcome === 'accepted') window.installPrompt = null;
  showInstall();
};
$('installBtn').onclick = $('installBtn2').onclick = install;
document.addEventListener('installable', showInstall);
addEventListener('appinstalled', () => { window.installPrompt = null; showInstall(); });
showInstall();

// ---------- Démarrage ----------
map.setView([47, -92], 4);
// Une erreur d'affichage (donnée inattendue) ne doit jamais empêcher la synchronisation de démarrer
for (const [label, fn] of [['étapes', renderMarkers], ['trajet', recompute], ['guides', renderGuides], ['iOverlander', renderIo]]) {
  try { fn(); } catch (e) { window.showStartError?.(`Affichage des ${label} : ${e.message}`, e); }
}
// v2.10 : retour du lien « Confirm your mail » (Supabase). On lit l'adresse AVANT initSync (qui l'efface)
// pour ouvrir ☁ Mon compte et dire clairement si le compte est confirmé ou si le lien a expiré.
const authBack = (() => {
  const p = new URLSearchParams((location.hash || '').replace(/^#/, '') + '&' + (location.search || '').replace(/^\?/, ''));
  if (p.get('error_description') || p.get('error_code')) return { err: p.get('error_code') || '', desc: p.get('error_description') || '' };
  if (p.get('access_token') || p.get('code')) return { ok: true };
  return null;
})();
// v2.70 : le lien du courriel ouvre souvent un NOUVEL onglet. Les onglets de CapRoute RV se parlent :
// le nouvel onglet dit « connecté », l'ancien affiche « continuez dans l'autre onglet » et répond « je suis là »,
// et le nouvel onglet ajoute « vous pouvez fermer l'ancien onglet ».
const ppBC = 'BroadcastChannel' in window ? new BroadcastChannel('capouest-pp') : null;
ppBC?.addEventListener('message', ({ data }) => {
  if (data?.t === 'signedin') {
    const txt = '✔ Votre compte est activé dans l’autre onglet CapRoute RV (ouvert par le lien du courriel). Continuez le guide dans cet autre onglet : vous pouvez fermer celui-ci.';
    $('syncMsg').textContent = txt;
    if ($('ppDlg').open) { $('ppBody').querySelector('.ppOther')?.remove(); $('ppBody').insertAdjacentHTML('afterbegin', `<div class="acctMsg ok ppOther">${txt}</div>`); }
    else undoToast(txt, false);
    ppBC.postMessage({ t: 'here' });
  } else if (data?.t === 'here' && !$('syncMsg').textContent.includes('ancien onglet')) {
    $('syncMsg').textContent += ' Le guide était aussi ouvert dans un autre onglet CapRoute RV : vous pouvez fermer cet ancien onglet et continuer ici.';
  }
});
// v2.31 : retour d'un lien « Sign in » réussi → fenêtre « Choisissez votre mot de passe » ; la synchro attend
if (authBack?.ok) holdSync(true);
initSync().then(() => loadLieux());
setInterval(() => { if (document.visibilityState === 'visible') loadLieux(); }, 10 * 60e3);
// v2.96 : fenêtre « Choisissez votre mot de passe » : au retour du lien du courriel, ou après le code à 6 chiffres
let passDlgReady = false;
function askPassword(toGuide = window.ppFromLink) {
  holdSync(true);
  window.ppFromLink = toGuide;
  const dlg = $('passDlg'), msg = $('passDlgMsg');
  msg.textContent = ''; msg.className = 'acctMsg';
  setTimeout(() => { try { dlg.showModal(); $('passDlgPass').focus(); } catch {} }, 600);
  if (passDlgReady) return;
  passDlgReady = true;
  const done = text => { try { dlg.close(); } catch {} holdSync(false); history.replaceState(null, '', location.pathname + location.hash);
    try { ppBC?.postMessage({ t: 'signedin' }); } catch {}   // v2.70 : prévient l'ancien onglet (où le guide était ouvert)
    // v2.69 : pendant les Premiers pas, on revient au guide (étape 2, message vert visible) au lieu de laisser l'utilisateur seul
    if (window.ppFromLink && window.ppOpen) { if (text) $('syncMsg').textContent = text; window.ppOpen(1); return; }
    if (text) { openView('params'); openParam('syncBox'); $('syncMsg').textContent = text; } };
  $('passDlgSave').onclick = async () => {
    const pass = $('passDlgPass').value;
    if (pass.length < 8) { msg.className = 'acctMsg err'; msg.textContent = '✖ Le mot de passe doit avoir au moins 8 caractères.'; return; }
    msg.className = 'acctMsg'; msg.textContent = 'Enregistrement…';
    for (let i = 0; i < 10; i++) {   // la session du lien peut prendre une seconde à s'installer
      try { await setPassword(pass); $('passDlgPass').value = ''; done('✔ Mot de passe enregistré. Votre voyage se synchronise maintenant. Sur vos autres appareils : « J’ai déjà un compte », courriel + ce mot de passe.'); return; }
      catch (e) {
        if (/same|different/i.test(e.message)) { done('✔ C’est déjà votre mot de passe. Votre voyage se synchronise maintenant.'); return; }
        if (!/Connectez-vous/.test(e.message) || i === 9) { msg.className = 'acctMsg err'; msg.textContent = '✖ ' + e.message; return; }
        await new Promise(r => setTimeout(r, 500));
      }
    }
  };
  $('passDlgPass').addEventListener('keydown', e => { if (e.key === 'Enter') $('passDlgSave').click(); });
  $('passDlgLater').onclick = () => done('Vous êtes connecté. Vous pourrez choisir votre mot de passe plus tard ici : 🔑 Choisir ou changer mon mot de passe.');
  dlg.addEventListener('cancel', e => e.preventDefault());   // Échap ne ferme pas : choisir ou « Plus tard »
}
if (authBack?.ok) askPassword();
if (authBack?.err) {
  if (authBack.err) history.replaceState(null, '', location.pathname);
  const showAcct = msg => {
    try { openView('params'); openParam('syncBox'); if (!authBack.err) $('acctPassBox').open = true; } catch {}
    $('syncMsg').textContent = msg;
    setTimeout(() => $('syncBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  };
  setTimeout(() => showAcct(/expired/i.test(authBack.err + authBack.desc)
        ? '✖ Ce lien a expiré ou a déjà servi (chaque nouveau courriel annule les liens précédents). Choisissez « J’ai déjà un compte », entrez votre courriel, touchez « 🔑 Mot de passe oublié ? », puis cliquez « Sign in » dans le courriel le PLUS RÉCENT, une seule fois.'
        : `✖ Lien refusé : ${authBack.desc || authBack.err}. Choisissez « J’ai déjà un compte », entrez votre courriel et touchez « 🔑 Mot de passe oublié ? ».`), 1200);
}
// La carte n'a sa taille réelle qu'après la mise en page (et parfois plus tard si l'onglet est caché) :
// on suit sa taille et on cadre le trajet dès qu'elle est connue.
let framed = false;
new ResizeObserver(([entry]) => {
  map.invalidateSize();
  if (!framed && entry.contentRect.width > 0 && entry.contentRect.height > 0) { framed = true; fitRoute(); }
}).observe($('map'));
if (settings.follow) $('locate').click();

// Écran toujours allumé tant que l'appli est affichée (sinon la tablette se met en veille et le GPS
// de la page s'arrête). Le navigateur libère le verrou quand on quitte l'appli : on le reprend au retour,
// et au premier appui si le navigateur exige un geste de l'utilisateur.
let wakeLock = null;
const keepAwake = async () => {
  if (!('wakeLock' in navigator) || document.hidden || (wakeLock && !wakeLock.released)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { console.warn('Écran allumé', e); }
};
keepAwake();
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', keepAwake);


// ---------- 👁 Vues de la carte : ensembles de calques prêts à choisir (menu Calques) ----------
// Chaque case à cocher du menu a une clé ; une vue dit lesquelles sont ouvertes (les autres sont fermées).
// Les cases cochées à la main sont retenues sur l'appareil (localStorage) et remises au démarrage.
// Voyage principal : clé d'origine ; voyage 📱 (Mes voyages) : ses propres cases, épurées au départ
const lyrKeyOf = id => id === trip.id && !trip.local ? 'capouest.layers.v1' : 'capouest.layers.v1.' + id;
const LYR_KEY = lyrKeyOf(trip.id);
// Nouveau voyage : vue épurée ; copie : mêmes cases que le voyage ouvert
function layersFor(id, { clean, copy }) {
  try {
    if (copy) localStorage.setItem('capouest.layers.v1.' + id, localStorage.getItem(LYR_KEY) || 'null');
    if (clean) localStorage.setItem('capouest.layers.v1.' + id, JSON.stringify({ __view: 'clean' }));
  } catch {}
}
const lyrBoxes = () => [...document.querySelectorAll('.layers input[type=checkbox]')].filter(cb => lyrKey(cb));
const lyrKey = cb => cb.id === 'publicLands' || cb.id === 'favShow' || cb.id === 'coeShow' || cb.id === 'bcrShow' ? cb.id
  : cb.dataset.lyr ? 'lyr:' + cb.dataset.lyr : cb.dataset.poi ? 'poi:' + cb.dataset.poi
  : cb.dataset.io ? 'io:' + cb.dataset.io : cb.dataset.chain ? 'chain:' + cb.dataset.chain
  : cb.dataset.camp ? 'camp:' + cb.dataset.camp : '';
const BASE = ['lyr:lines', 'lyr:b', 'lyr:c', 'favShow'];
const MAP_VIEWS = [
  ['clean', '🧹 Épurée', 'Trajet et étapes seulement', ['lyr:lines', 'lyr:b', 'lyr:c']],
  ['plan', '🗺 Planifier', 'Étapes, trajet et favoris seulement', [...BASE, 'lyr:trail', 'lyr:tolls', 'lyr:grades']],
  ['boon', '🏜 Boondock', 'Terres publiques, nuits iOverlander, Walmart et relais routiers',
    [...BASE, 'publicLands', 'bcrShow', 'lyr:lieux', 'io:night', 'io:warn', 'chain:w', 'chain:t', 'chain:c', 'chain:p']],
  ['camp', '🏕 Camping', 'Campings, parcs VR, Corps of Engineers et sites BC Rec', [...BASE, 'coeShow', 'bcrShow', 'lyr:lieux', 'camp:v', 'camp:c', 'io:night']],
  ['drive', '🚚 Conduite', 'Route, carburant, ponts bas et avertissements',
    [...BASE, 'lyr:fuel', 'lyr:stations', 'lyr:clear', 'lyr:tolls', 'lyr:grades', 'lyr:trail', 'io:warn', 'io:serv', 'chain:t', 'chain:p']],
  ['disc', '🧭 Découvertes', 'Sentiers, points de vue, musées, histoire et mes guides',
    [...BASE, 'poi:trail', 'poi:view', 'poi:museum', 'poi:history', 'lyr:guides']],
  ['all', '☰ Tout', 'Tous les calques', null],
];
let lyrApplying = false;
function lyrSave() {
  if (lyrApplying) return;
  const st = {}; lyrBoxes().forEach(cb => st[lyrKey(cb)] = cb.checked);
  try { localStorage.setItem(LYR_KEY, JSON.stringify(st)); } catch {}
  lyrMark();
}
function lyrSet(st) {
  lyrApplying = true;
  lyrBoxes().forEach(cb => {
    const k = lyrKey(cb);
    if (k in st && cb.checked !== st[k]) { cb.checked = st[k]; cb.dispatchEvent(new Event('change')); }
  });
  lyrApplying = false;
  lyrSave();
}
// Vue actuelle : celle dont les cases correspondent exactement, sinon « Personnalisée »
function lyrCurrent() {
  const on = new Set(lyrBoxes().filter(cb => cb.checked).map(lyrKey)), keys = lyrBoxes().map(lyrKey);
  return MAP_VIEWS.find(([, , , list]) => keys.every(k => (list ? list.includes(k) : k !== 'publicLands') === on.has(k)));
}
function lyrMark() {
  const v = lyrCurrent();
  document.querySelectorAll('#mapViews button').forEach(b => b.classList.toggle('on', b.dataset.v === v?.[0]));
  $('mapViewName').textContent = v ? '· ' + v[1] : '· vue personnalisée';
}
window.mapView = id => {
  const v = MAP_VIEWS.find(x => x[0] === id); if (!v) return;
  const st = {}; lyrBoxes().forEach(cb => { const k = lyrKey(cb); st[k] = v[3] ? v[3].includes(k) : k !== 'publicLands'; });
  lyrSet(st);
};
$('mapViews').innerHTML = MAP_VIEWS.map(([id, t, tip]) => `<button type="button" data-v="${id}" title="${esc(tip)}" onclick="mapView('${id}')">${t}</button>`).join('');
lyrBoxes().forEach(cb => cb.addEventListener('change', lyrSave));
// Au démarrage : remettre les cases comme la dernière fois (après le chargement des calques)
setTimeout(() => {
  let st = null; try { st = JSON.parse(localStorage.getItem(LYR_KEY)); } catch {}
  if (st?.__view) mapView(st.__view);
  else if (st) lyrSet(st);
  else if (trip.local) mapView('clean');
  else lyrMark();
}, 0);

// v3.00 : téléphone (< 600 px) : le contenu de la fiche est déplacé dans un tiroir en bas de la carte.
// La fiche Leaflet reste ouverte mais invisible : ses boutons et ses mises à jour (setContent) continuent de marcher.
let sheetPop = null, sheetHome = null;
const sheetHide = () => {
  if (sheetPop && sheetHome) sheetHome.appendChild(sheetPop._contentNode);
  sheetPop = sheetHome = null;
  $('sheet').hidden = true; $('sheet').classList.remove('big');
};
function sheetOpen(p) {
  const node = p._contentNode, c = p.getElement(); if (!node || !c) return false;
  if (sheetPop && sheetPop !== p) sheetHide();
  c.classList.add('popSheet');
  sheetPop = p; sheetHome = node.parentNode;
  node.style.maxHeight = ''; node.style.height = ''; node.style.overflowY = '';
  $('sheetBody').replaceChildren(node); $('sheetBody').scrollTop = 0;
  $('sheet').hidden = false;
  // Le point de la fiche reste visible au-dessus du tiroir
  requestAnimationFrame(() => {
    const ll = p.getLatLng(); if (!ll) return;
    const pt = map.latLngToContainerPoint(ll), sz = map.getSize(), sh = $('sheet').offsetHeight;
    const top = sz.y - sh, want = L.point(sz.x / 2, Math.max(60, top / 2));
    if (pt.y > top - 30 || pt.y < 50 || pt.x < 20 || pt.x > sz.x - 20) map.panBy(pt.subtract(want), { animate: true });
  });
  return true;
}
{
  // Pas de déplacement automatique de la carte vers la fiche invisible (téléphone)
  const adj = L.Popup.prototype._adjustPan;
  L.Popup.prototype._adjustPan = function (...a) { if (this._map && this._map.getSize().x < 600) return; return adj.apply(this, a); };
}
map.on('popupclose', e => { if (e.popup === sheetPop) sheetHide(); });
$('sheetClose').onclick = () => map.closePopup();
$('sheetGrab').onclick = () => $('sheet').classList.toggle('big');

// ---------- Fiches (popups) : défilement si trop hautes + poignée pour les déplacer à l'écran ----------
const POP_SIZE_KEY = 'capouest.popsize.v1';
map.on('popupopen', e => {
  const c = e.popup.getElement(); if (!c) return;
  const wrap = c.querySelector('.leaflet-popup-content-wrapper'), body = c.querySelector('.leaflet-popup-content');
  const close = c.querySelector('.leaflet-popup-close-button'), tip = c.querySelector('.leaflet-popup-tip-container');
  // Hauteur limitée à l'écran visible : la fiche défile au lieu de dépasser
  const phone = map.getSize().x < 600;   // v2.81 : téléphone : fiche plus petite, hors des boutons de droite
  if (phone && sheetOpen(e.popup)) return;   // v3.00 : téléphone : la fiche monte du bas (tiroir)
  const maxH = Math.max(phone ? 160 : 200, map.getSize().y - (phone ? 230 : 150));
  if (phone) {
    c.classList.add('popPhone');
    const mw = map.getSize().x - 110;   // laisse la colonne de boutons de droite visible
    if (e.popup.options.maxWidth > mw || e.popup.options.minWidth > mw) {
      e.popup.options.maxWidth = mw; e.popup.options.minWidth = Math.min(e.popup.options.minWidth, mw);
    }
    e.popup.options.autoPanPaddingTopLeft = [8, 100]; e.popup.options.autoPanPaddingBottomRight = [62, 80];
    setTimeout(() => e.popup.update(), 0);
  }
  body.style.maxHeight = maxH + 'px';
  body.style.overflowY = 'auto';
  // Fiche d'étape : grandeur choisie par l'utilisateur (poignée ◢ en bas à droite), retenue sur l'appareil
  const isStep = [...markers.values()].includes(e.popup._source);
  if (isStep) {
    let sz = null; try { sz = JSON.parse(localStorage.getItem(POP_SIZE_KEY)); } catch {}
    if (sz?.w) { e.popup.options.minWidth = e.popup.options.maxWidth = Math.min(sz.w, map.getSize().x - (phone ? 110 : 60)); }
    if (sz?.h) body.style.height = Math.min(sz.h, maxH) + 'px';
    if (!wrap.querySelector('.pop-resize')) {
      const g = document.createElement('div');
      g.className = 'pop-resize'; g.title = 'Glisser pour changer la grandeur (toucher deux fois : grandeur normale)';
      wrap.appendChild(g);
    }
    const g = wrap.querySelector('.pop-resize');
    g.onpointerdown = ev => {
      ev.preventDefault(); ev.stopPropagation();
      g.setPointerCapture(ev.pointerId);
      const sx = ev.clientX, sy = ev.clientY, w0 = body.offsetWidth, h0 = body.offsetHeight;
      let w = w0, h = h0;
      g.onpointermove = m => {
        w = Math.max(220, Math.min(map.getSize().x - 60, w0 + m.clientX - sx));
        h = Math.max(160, Math.min(maxH, h0 + m.clientY - sy));
        body.style.width = w + 'px'; body.style.height = h + 'px';
      };
      g.onpointerup = g.onpointercancel = () => {
        g.onpointermove = null;
        try { localStorage.setItem(POP_SIZE_KEY, JSON.stringify({ w: Math.round(w), h: Math.round(h) })); } catch {}
        e.popup.options.minWidth = e.popup.options.maxWidth = Math.round(w);
        e.popup.update();
        setTimeout(fit, 50);
      };
    };
    g.ondblclick = () => {
      try { localStorage.removeItem(POP_SIZE_KEY); } catch {}
      e.popup.options.minWidth = 230; e.popup.options.maxWidth = 300; body.style.height = '';
      e.popup.update();
    };
  }
  let dx = 0, dy = 0;
  const place = () => {
    const t = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
    wrap.style.transform = t; if (close) close.style.transform = t;
    if (tip) tip.style.visibility = dx || dy ? 'hidden' : '';
  };
  place();
  if (!wrap.querySelector('.pop-drag')) {
    const h = document.createElement('div');
    h.className = 'pop-drag'; h.textContent = '⠿ glisser ici pour déplacer la fiche';
    wrap.insertBefore(h, wrap.firstChild);
  }
  const h = wrap.querySelector('.pop-drag');
  h.onpointerdown = ev => {
    ev.preventDefault(); ev.stopPropagation();
    const sx = ev.clientX - dx, sy = ev.clientY - dy;
    h.setPointerCapture(ev.pointerId);
    h.onpointermove = m => { dx = m.clientX - sx; dy = m.clientY - sy; place(); };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
  };
  h.ondblclick = () => { dx = dy = 0; place(); };
  e.popup.update();
  // Fiche coupée en haut (sous la barre) ou en bas : déplacer la carte pour la montrer en entier
  const fit = () => {
    if (!c.isConnected || dx || dy) return;
    const m = map.getContainer().getBoundingClientRect(), w = wrap.getBoundingClientRect();
    // v2.81 : téléphone : sous « Calques / Étapes », au-dessus des pastilles, à gauche des boutons
    const T = phone ? 100 : 10, B = phone ? 80 : 10;
    const up = m.top + T - w.top, down = w.bottom - (m.bottom - B);
    const right = phone ? w.right - (m.right - 62) : 0, left = phone ? m.left + 8 - w.left : 0;
    const px = right > 1 ? right : left > 1 ? -left : 0;
    const py = up > 1 ? -up : down > 1 ? Math.min(down, -up) : 0;
    if (px || py) map.panBy([px, py], { animate: false });
  };
  setTimeout(fit, 700); setTimeout(fit, 1500);
});

// Application installable et utilisable hors ligne (seulement servie en http/https)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service worker', e));
}

// 🕑🌡️ Heure et température locales (bande de l’en-tête)
initMeteo($('meteo'), stepToday, nextLeg, $('meteoBox'), tankAlerts);
const outils = initOutils({ checks: $('ckBox'), tanksNode: $('tkBox'), conv: $('cvBox'), getRate: () => settings.usdCad, onTanks: meteoRender });
$('meteo').onclick = () => { openView('outils', true); window.openParam?.('meteoSec'); if (tankAlerts().length) window.openParam?.('tanksSec'); meteoRefresh(); };
$('meteoGps').onclick = () => meteoRefresh();
document.querySelector('nav [data-t=outils]').addEventListener('click', () => { outils.refreshTanks(); outils.refreshConv(); });

// Profil de l'appareil : fiche d'équipement d'origine (perso) ou vierge (ami)
function renderProfile() {
  const perso = profile === 'perso';
  $('phase2Hint').hidden = !perso || !!trip.local; $('alertsMine').hidden = !perso;
}
renderProfile();

// v2.14 : fiche d'équipement modifiable, vide pour tout nouvel utilisateur (gardée sur cet appareil).
// v2.26 : plus de pré-remplissage ; les anciennes valeurs pré-remplies de l'auteur (v2.14) sont retirées une fois.
const EQUIP_KEY = 'capouest.equip.v1';
const OLD_PREFILL = {
  truckModel: 'Ram 3500 2023', truckEngine: 'Cummins 6.7 L diesel', truckWheels: 'Simples (SRW)', truckTank: '189 L',
  rvModel: 'Coachmen Chaparral 298RLS 2019', rvLength: "~34'–35'", rvHeight: "12' 4\"", rvWeight: '~9 575 / 12 000 lb', rvPin: '~1 935 lb',
  rvFresh: '48 gal · 182 L', rvGrey: '90 gal · 341 L', rvBlack: '45 gal · 170 L',
  batteries: '300 Ah lithium', inverter: 'Victron MultiPlus 12 V / 120 V · 70 A', generator: '30 A', solar: 'Aucun',
  totLength: "~55'", totHeight: "12' 4\"",
};
let equip = null;
try { equip = JSON.parse(localStorage.getItem(EQUIP_KEY) || 'null'); } catch { equip = null; }
if (!equip || typeof equip !== 'object') equip = {};
const saveEquip = (touch = true) => { try { localStorage.setItem(EQUIP_KEY, JSON.stringify(equip)); } catch {} if (touch) rigTouched(); };
if (!equip.clean26) {
  Object.entries(OLD_PREFILL).forEach(([k, v]) => { if (equip[k] === v) delete equip[k]; });
  if (!Object.keys(equip).some(k => k !== 'rigType' && k !== 'fuelType' && equip[k])) delete equip.rigType;   // fiche vide : type à choisir
  equip.clean26 = 1; saveEquip(false);
}
// v2.24 : type de VR (roulotte / caravane à sellette, Classe A, Classe C) : affiche les cases qui s'appliquent.
// v2.26 : aucun type au départ (« — Choisissez le type d'équipement — ») : aucune case affichée.
function renderRigType() {
  const t = equip.rigType || '', mh = t === 'A' || t === 'B' || t === 'C';   // v2.28 : + Classe B (fourgonnette)
  $('rigType').value = t;
  $('rigMine').hidden = !t; $('rigPick').hidden = !!t;
  document.querySelectorAll('[data-rig]').forEach(el => { el.hidden = (el.dataset.rig === 'mh') !== mh; });
  document.querySelectorAll('.rigCls').forEach(el => { el.textContent = mh ? 'Classe ' + t + (t === 'B' ? ' (fourgonnette)' : '') : ''; });
  // v2.76 : ⛽ Carburant rangé dans la carte du véhicule qui roule (🛻 Camion, ou 🚌 Autocaravane A / B / C), juste avant le réservoir
  const tank = document.querySelector(`[data-eq="${mh ? 'mhTank' : 'truckTank'}"]`)?.closest('.field');
  if (tank && $('fuelTypeRow').nextElementSibling !== tank) tank.before($('fuelTypeRow'));
}
// v2.25 : changer de type vide toute la fiche (Énergie et Ensemble compris), après confirmation s'il y a des valeurs
$('rigType').onchange = () => {
  const t = $('rigType').value;
  const filled = Object.entries(equip).some(([k, v]) => k !== 'rigType' && k !== 'clean26' && v);
  if (filled && !confirm('Changer le type de VR vide toute la fiche Équipement (y compris Énergie, Ensemble et les dimensions 🚛).\nContinuer ?')) { $('rigType').value = equip.rigType || ''; return; }
  const hadType = !!equip.rigType;
  equip = { clean26: 1, ...(t ? { rigType: t } : {}), ...(equip.fuelType ? { fuelType: equip.fuelType } : {}) };   // v2.63 : garder le carburant
  document.querySelectorAll('input.eq').forEach(inp => { inp.value = ''; });
  // v2.45 : les dimensions du trajet font partie de la fiche : vidées aussi (sauf au tout premier choix du type)
  if (hadType) { settings.vehicle = { heightM: 0, lengthM: 0, widthM: 0, weightT: 0 }; saveSettings(); vehChanged(); }
  saveEquip();
  renderRigType();
  $('vehFillMsg').textContent = '';
};
renderRigType();
const fillEquipInputs = () => document.querySelectorAll('input.eq').forEach(inp => { inp.value = equip[inp.dataset.eq] || ''; });
fillEquipInputs();
document.querySelectorAll('input.eq').forEach(inp => {
  inp.onchange = () => { equip[inp.dataset.eq] = inp.value.trim(); saveEquip(); };
});
// v2.45 : fiche reçue du compte (autre appareil) : tout réafficher
addEventListener('capouest-rig', () => {
  try { equip = JSON.parse(localStorage.getItem(EQUIP_KEY) || '{}') || {}; } catch { equip = {}; }
  fillEquipInputs(); renderRigType(); fillResv(); vehChanged(); fuelTypeChanged();
});
// v2.63 : ⛽ Diesel ou essence : prix et consommation par défaut, stations proposées, textes
function fuelTypeChanged() {
  $('fuelType').value = isGas() ? 'essence' : 'diesel';
  setGas(isGas());
  try { renderStations(); renderKpis(); renderFuelTable(); renderFuelLog(); renderStatus(); } catch {}
}
$('fuelType').onchange = () => {
  if ($('fuelType').value === 'essence') equip.fuelType = 'essence'; else delete equip.fuelType;
  saveEquip();
  fuelTypeChanged();
};
fuelTypeChanged();
document.querySelectorAll('input.eq[data-eq$="Tank"]').forEach(inp => inp.addEventListener('change', () => { try { renderKpis(); renderFuelTable(); renderFuelLog(); } catch {} }));

// v2.45 : 🧮 Calculer les 4 dimensions du trajet à partir des autres cases de la fiche (texte libre)
// « 12' 4" », « 12 pi 4 po », « ~34'–35' » (on prend le plus grand), « 3,76 m » ; poids : dernier nombre (« 9 575 / 12 000 lb » → GVWR)
function parseLen(s) {
  s = String(s || '').replace(/,/g, '.').replace(/[’′]/g, "'").replace(/[”″]/g, '"');
  if (!s.trim()) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)\s*m(?![a-z])/i);
  if (m && !/'|pi/i.test(s)) return +m[1];
  let best = 0;
  for (const x of s.matchAll(/(\d+(?:\.\d+)?)\s*(?:'|pi|ft|pieds?)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|po|in)?)?/gi)) best = Math.max(best, +x[1] * FT + (+x[2] || 0) * IN);
  if (!best) { const n = s.match(/\d+(?:\.\d+)?/g); if (n) best = Math.max(...n.map(Number)) * FT; }
  return best;
}
function parseLb(s) {
  s = String(s || '').replace(/(\d)[\s\u00a0\u202f](?=\d{3}\b)/g, '$1').replace(/,/g, '.');
  const n = s.match(/\d+(?:\.\d+)?/g);
  if (!n) return 0;
  const v = +n[n.length - 1];
  return /kg/i.test(s) ? v * 2.20462 : /\bt\b|tonne/i.test(s) && v < 100 ? v * 2204.62 : v;
}
$('vehFill').onclick = () => {
  const e = equip, t = e.rigType || '', msg = $('vehFillMsg'), miss = [];
  const v = { ...settings.vehicle };
  const take = (k, val, label) => { if (val > 0) v[k] = +val.toFixed(3); else miss.push(label); };
  if (t === '5w') {
    take('heightM', parseLen(e.rvHeight), 'hauteur de la caravane');
    const rl = parseLen(e.rvLength);
    take('lengthM', rl ? rl + 20 * FT : 0, 'longueur de la caravane');
    const w = parseLb(e.rvWeight) + parseLb(e.truckWeight);
    if (parseLb(e.rvWeight) && parseLb(e.truckWeight)) v.weightT = +(w / LB_PER_T).toFixed(3); else miss.push(!parseLb(e.rvWeight) ? 'poids (GVWR) de la caravane' : 'poids du camion');
  } else if (t) {
    take('heightM', parseLen(e.mhHeight), 'hauteur de l’autocaravane');
    const ml = parseLen(e.mhLength), tl = parseLen(e.towLength);
    take('lengthM', ml ? ml + (tl ? tl + 4 * FT : 0) : 0, 'longueur de l’autocaravane');
    if (parseLen(e.mhWidth)) v.widthM = +parseLen(e.mhWidth).toFixed(3);
    const mw = parseLb(e.mhWeight);
    if (mw) v.weightT = +((mw + parseLb(e.towWeight)) / LB_PER_T).toFixed(3); else miss.push('poids total (GVWR) de l’autocaravane');
  } else { msg.className = 'acctMsg err'; msg.textContent = '✖ Choisissez d’abord le type de VR en haut de la fiche.'; return; }
  if (!(v.widthM > 0)) v.widthM = +(8 * FT + 6 * IN).toFixed(3);   // largeur standard d'un VR : 8 pi 6 po
  settings.vehicle = v; saveSettings(); rigTouched(); vehChanged();
  msg.className = miss.length ? 'acctMsg err' : 'acctMsg ok';
  msg.textContent = (miss.length ? `✖ Manque : ${miss.join(', ')}. Remplissez ces cases plus haut, ou inscrivez la dimension directement ici. ` : '✔ Dimensions calculées. ')
    + (t === '5w' ? 'Longueur totale = caravane + 20 pi pour le camion (estimation : mesurez si possible). ' : '')
    + 'Vérifiez-les : la hauteur est la plus importante (ponts bas).';
};

// v2.14 : 🧹 Tout effacer sur cet appareil (le compte et le nuage restent)
$('wipeAll').onclick = async () => {
  if (!confirm('Tout effacer sur CET appareil ?\nVoyages, équipement, réglages, clé ORS, favoris, carnet, guides, lieux importés, chemin parcouru.\n\nVotre compte et sa sauvegarde dans le nuage ne sont pas touchés.')) return;
  if ((prompt('Pour confirmer, tapez EFFACER') || '').trim().toUpperCase() !== 'EFFACER') { alert('Rien n’a été effacé.'); return; }
  try { await signOut(); } catch {}
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  await new Promise(res => { try { const r = indexedDB.deleteDatabase('capouest'); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch { res(); } setTimeout(res, 3000); });
  try { localStorage.setItem('capouest.profile', 'vierge'); } catch {}
  location.replace(location.pathname);
};

// ---------- 🧰 Outils : journées de route qui dépassent la limite (⚙ Distance maximale par jour) ----------
// Une journée = les tronçons depuis la dernière nuit jusqu'à la prochaine étape où l'on dort (traversiers exclus).
function drivingDays() {
  const st = trip.steps, days = [];
  let from = 0, km = 0, pending = false, ferry = false;
  for (let i = 1; i < st.length; i++) {
    const leg = legs[i - 1];
    if (leg) {
      if (leg.provider === 'ferry') ferry = true; else km += leg.km || 0;
      if (leg.pending || leg.provider === 'estimate') pending = true;
    }
    if (st[i].nights > 0 || i === st.length - 1) {
      days.push({ from, to: i, km, pending, ferry, ok: !!st[i].extra?.longOk });
      from = i; km = 0; pending = false; ferry = false;
    }
  }
  return days.filter(d => d.km > 0);
}
function renderLongDays() {
  const box = $('longBox'); if (!box) return;
  const max = maxKm(), days = drivingDays(), st = trip.steps;
  const over = days.filter(d => d.km > max);
  const longest = days.reduce((m, d) => Math.max(m, d.km), 0);
  const name = i => esc(st[i].name.split(',')[0]);
  let html = `<div class="field"><span>Limite par jour</span><b>${fmt(max)} km</b></div>
    <div class="field"><span>Journées de route</span><b>${days.length}</b></div>
    <div class="field"><span>Plus longue journée</span><b>${fmt(longest)} km</b></div>`;
  html += over.length
    ? `<div class="warn mt">⚠ ${over.length} journée${over.length > 1 ? 's dépassent' : ' dépasse'} ${fmt(max)} km :</div>` + over.map(d => `
      <div class="field${d.ok ? '' : ' warnRow'}"><span>${shortDate(arrival(d.to))} · ${name(d.from)} → ${name(d.to)}${d.ferry ? ' (+ ⛴)' : ''}${d.ok ? ' · accepté ✔' : ''}</span>
        <b>${fmt(d.km)} km <button class="btn sm" onclick="openView('map'); focusStep(${d.to})">Voir</button></b></div>`).join('')
    : `<div class="mt">✔ Aucune journée ne dépasse ${fmt(max)} km.</div>`;
  if (days.some(d => d.pending)) html += '<div class="src mt">⏳ Certains tronçons sont encore estimés ou en calcul : touchez « Calculer » de nouveau dans un moment.</div>';
  html += '<div class="src mt">Pour accepter une longue journée sur une route facile : cochez « Tronçon long accepté » dans la fiche de l’étape d’arrivée. La limite se change dans ⚙ Paramètres.</div>';
  box.innerHTML = html;
}
$('longCalc').onclick = renderLongDays;
document.querySelector('nav [data-t=outils]').addEventListener('click', renderLongDays);

// Option : clignotement des alertes (vent, gel, vidange…). Décoché = rouge fixe.
const BLINK_KEY = 'capouest.blink';
function applyBlink() {
  let on = true; try { on = localStorage.getItem(BLINK_KEY) !== '0'; } catch {}
  document.documentElement.classList.toggle('noBlink', !on); $('blinkOn').checked = on;
}
$('blinkOn').onchange = e => { try { localStorage.setItem(BLINK_KEY, e.target.checked ? '1' : '0'); } catch {} applyBlink(); };
applyBlink();

// v1.62 : les compteurs de séjour s'affichent après un « J'ai compris » (une fois par appareil).
const DAYS_ACK_KEY = 'capouest.daysAck';
function applyDaysAck() {
  let ok = false; try { ok = localStorage.getItem(DAYS_ACK_KEY) === '1'; } catch {}
  $('daysBox').classList.toggle('locked', !ok);
}
$('daysAckBtn').onclick = () => { try { localStorage.setItem(DAYS_ACK_KEY, '1'); } catch {} applyDaysAck(); };
applyDaysAck();

// ---------- v1.66 : 🧭 Organiser le voyage (🧰 Outils) ----------
// 🔀 Remettre en ordre (v1.67) : garde l'ordre général du voyage (sens, saisons) et déplace seulement les
// étapes mal placées, une à la fois, quand les mettre ailleurs évite un vrai détour (≥ 40 km à vol d'oiseau).
// v1.66 réordonnait tout (2-opt) : un voyage en boucle pouvait être parcouru à l'envers.
const ORDER_MIN_KM = 40;
function pathKm(order, a, z) {
  let km = 0, prev = a;
  for (const s of order) { km += hav(prev, s); prev = s; }
  return km + hav(prev, z);
}
function relocate(mid, a, z) {
  const r = mid.slice(), moves = [];
  const P = (arr, i) => (i < 0 ? a : i >= arr.length ? z : arr[i]);
  for (let pass = 0; pass < 200; pass++) {
    let best = null;
    r.forEach((s, i) => {
      if (s.extra?.reserved || s.extra?.by || s.extra?.from) return;   // une étape réservée ou datée ne bouge jamais
      const gain = hav(P(r, i - 1), s) + hav(s, P(r, i + 1)) - hav(P(r, i - 1), P(r, i + 1));
      const rest = r.filter((_, k) => k !== i);
      for (let j = 0; j <= rest.length; j++) {
        if (j === i) continue;
        const cost = hav(P(rest, j - 1), s) + hav(s, P(rest, j)) - hav(P(rest, j - 1), P(rest, j));
        const save = gain - cost;
        if (save >= ORDER_MIN_KM && (!best || save > best.save)) best = { i, j, save, s, after: P(rest, j - 1) };
      }
    });
    if (!best) break;
    r.splice(best.i, 1); r.splice(best.j, 0, best.s);
    moves.push(best);
  }
  return { order: r, moves };
}
$('orgOrder').onclick = () => {
  const box = $('orgBox'), st = trip.steps;
  if (st.length < 4) { box.innerHTML = '<div>Il faut au moins deux étapes entre le départ et la destination.</div>'; return; }
  const a = st[0], z = st[st.length - 1], mid = st.slice(1, -1);
  const { order: next, moves } = relocate(mid, a, z);
  const before = pathKm(mid, a, z) * 1.2, after = pathKm(next, a, z) * 1.2;
  if (!moves.length) { box.innerHTML = '<div>✔ Aucune étape ne fait de gros détour : l’ordre est gardé tel quel.</div>'; return; }
  const nm = s => s.name.split(',')[0];
  const list = moves.map(m => `• ${nm(m.s)} → après ${nm(m.after)}`).join('\n');
  if (!confirm(`Déplacer ${moves.length} étape(s) mal placée(s) ?

${list}

Distance estimée : ${fmt(before)} km → ${fmt(after)} km (${fmt(before - after)} km de moins).
Le sens du voyage, les étapes réservées et celles qui ont une date visée ne bougent pas.
Si un de ces déplacements est voulu (saison, événement), touchez Annuler.

↶ Annuler remet l’ancien ordre.`)) return;
  st.splice(1, mid.length, ...next);
  refresh(true);
  undoToast('Étapes remises en ordre');
  box.innerHTML = `<div>✔ ${moves.length} étape(s) déplacée(s), environ ${fmt(before - after)} km de moins :</div>
    <div class="src">${moves.map(m => esc(`${nm(m.s)} → après ${nm(m.after)}`)).join('<br>')}</div>`;
};

// 🌙 Proposer les nuits de passage : pour chaque journée plus longue que la limite (sans « long accepté »),
// coupe en journées égales et propose, près de chaque point de coupe, des lieux déjà connus de l'appli.
const ORG_R = 30;   // km autour du point de coupe
let orgState = [];
function pointAtKm(from, to, target) {
  let total = 0, last = null;
  for (let li = from; li < to; li++) {
    const leg = legs[li];
    if (!leg || leg.provider === 'ferry' || !leg.coords?.length) continue;
    const scale = leg.km / (lineKm(leg.coords) || 1);
    for (let i = 1; i < leg.coords.length; i++) {
      const p = leg.coords[i - 1], q = leg.coords[i], seg = hav(p, q) * scale;
      if (total + seg >= target) {
        const t = seg ? (target - total) / seg : 0;
        return { lat: p[0] + (q[0] - p[0]) * t, lng: p[1] + (q[1] - p[1]) * t, leg: li };
      }
      total += seg;
    }
    last = { lat: leg.coords.at(-1)[0], lng: leg.coords.at(-1)[1], leg: li };
  }
  return last;
}
function orgCandidates(p) {
  const near = (lat, lng) => hav(p, { lat, lng });
  const out = [];
  const push = (lat, lng, o) => { const d = near(lat, lng); if (d <= ORG_R) out.push({ lat, lng, d, ...o }); };
  getFavs().forEach(f => push(f.lat, f.lng, { name: f.name, kind: '⭐ Favori', type: 'c', note: f.note || '', bonus: 15 }));
  (campsList() || []).forEach(x => push(x[0], x[1], { name: x[3] || 'Camping sans nom', kind: `${CAMP_KINDS[x[2]]?.icon || '🏕'} ${CAMP_KINDS[x[2]]?.label || 'Camping'}`, type: 'c',
    note: [x[4] && 'Tél. ' + x[4], x[5], x[7] && 'Longueur max. ' + x[7]].filter(Boolean).join(' · ') }));
  (coeAll() || []).forEach(x => push(x[0], x[1], { name: x[2], kind: '🏛 Corps of Engineers', type: 'c',
    note: `Camping du Corps of Engineers (${x[3] || ''}, ${x[4] || ''}), recreation.gov/camping/campgrounds/${x[5]}${x[6] ? ` · ${x[6]}–${x[7]} $ US` : ''}. Vérifier la saison.` }));
  (bcrAll() || []).forEach(x => push(x[0], x[1], { name: x[2], kind: '🌲 BC Rec', type: 'b', note: `Site de loisirs de la C.-B. (${x[3] || ''}), sitesandtrailsbc.ca/resource/${x[11]}` }));
  (chainsAll() || []).forEach(x => { const c = CHAINS[x[2]]; if (c) push(x[0], x[1], { name: x[3] || c.label, kind: `${c.icon} ${c.label}`, type: 'b', note: c.tip }); });
  ioNear(p, ORG_R, c => c?.g === 'night').forEach(({ x, d }) => out.push({ lat: x[0], lng: x[1], d, name: x[2], kind: `${BY_K[x[3]]?.icon || '⛺'} iOverlander`, type: 'b',
    note: `Lieu iOverlander${x[4] === 1 ? ' (gros équipement)' : ''} : lire les commentaires récents avant d’y aller.` }));
  const seen = [];
  return out.filter(x => !/homeless|encampment|shelter|refuge pour sans/i.test(x.name))
    .sort((a, b) => (a.d - (a.bonus || 0)) - (b.d - (b.bonus || 0)))
    .filter(x => { const dup = seen.some(y => y.name === x.name && hav(x, y) < 2); seen.push(x); return !dup; })
    .slice(0, 6);
}
async function proposeNights() {
  const box = $('orgBox');
  box.innerHTML = '<div>⏳ Recherche des lieux près des points de coupe…</div>';
  await Promise.allSettled([loadCamps(), loadChains(), loadCoe(), loadBcr()]);
  const max = maxKm(), st = trip.steps;
  const over = drivingDays().filter(d => d.km > max && !d.ok);
  if (!over.length) { box.innerHTML = `<div>✔ Aucune journée ne dépasse ${fmt(max)} km (limite de ⚙ Paramètres).</div>`; orgState = []; return; }
  orgState = over.map(d => {
    const n = Math.ceil(d.km / max), each = d.km / n, cuts = [];
    for (let k = 1; k < n; k++) { const p = pointAtKm(d.from, d.to, each * k); if (p) cuts.push({ p, km: each * k, cands: orgCandidates(p) }); }
    return { d, n, each, cuts };
  });
  const nm = i => esc(st[i].name.split(',')[0]);
  let html = `<div class="warn">🌙 ${over.length} journée${over.length > 1 ? 's' : ''} de plus de ${fmt(max)} km. Chaque nuit ajoutée allonge le voyage d’un jour : les dates suivantes reculent.</div>`;
  orgState.forEach((b, bi) => {
    html += `<div class="mt"><b>${shortDate(arrival(b.d.to))} · ${nm(b.d.from)} → ${nm(b.d.to)} : ${fmt(b.d.km)} km</b>
      <div class="src">${b.n} journées d’environ ${fmt(b.each)} km${b.d.pending ? ' · ⏳ trajet encore estimé : points approximatifs' : ''}</div>`;
    b.cuts.forEach((c, ci) => {
      html += `<div class="src mt">Nuit ${ci + 1} : vers le km ${fmt(c.km)} de la journée
        <button class="btn sm" onclick="orgSee(${bi}, ${ci})">Voir</button></div>`;
      html += c.cands.length ? c.cands.map((x, xi) => `<div class="field"><span>${x.kind} · ${esc(x.name)} <i>(${fmt(x.d)} km)</i></span>
          <b><button class="btn sm pri" onclick="orgAdd(${bi}, ${ci}, ${xi})">Ajouter</button></b></div>`).join('')
        : `<div class="src">Aucun lieu connu à moins de ${ORG_R} km.</div>`;
      html += `<div class="field"><span><i>Ou une nuit à choisir plus tard, au point de coupe</i></span><b><button class="btn sm" onclick="orgAdd(${bi}, ${ci}, -1)">Ajouter</button></b></div>`;
    });
    html += '</div>';
  });
  html += '<div class="src mt">Vérifiez toujours sur place ou par téléphone : permission de dormir, longueur des emplacements, saison. Les journées acceptées (« Tronçon long accepté ») ne sont pas proposées.</div>';
  box.innerHTML = html;
}
async function regionCode(p) {
  try {
    const u = 'https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat: p.lat, lon: p.lng, format: 'json', zoom: 10, 'accept-language': 'fr' });
    const a = (await (await fetch(u)).json()).address || {};
    const code = (a['ISO3166-2-lvl4'] || '').split('-')[1];
    return { town: a.city || a.town || a.village || a.county || '', code: code || '' };
  } catch { return { town: '', code: '' }; }
}
window.orgAdd = async (bi, ci, xi) => {
  const b = orgState[bi], c = b?.cuts[ci]; if (!c) return;
  const x = xi >= 0 ? c.cands[xi] : null;
  const pos = x ? { lat: x.lat, lng: x.lng } : { lat: c.p.lat, lng: c.p.lng };
  const st = trip.steps, at = c.p.leg + 1;
  if (at <= 0 || at >= st.length) return;
  $('orgBox').innerHTML = '<div>⏳ Ajout de la nuit…</div>';
  const r = await regionCode(pos);
  const base = x ? x.name : 'Nuit de passage (à choisir)';
  const name = `${base}${r.town && !base.includes(r.town) ? ' (' + r.town + ')' : ''}${r.code ? ', ' + r.code : ''}`;
  const note = x ? `${x.kind} · proposé par « Nuits de passage ». ${x.note || ''}`.trim() : 'Point de coupe d’une longue journée : choisir un endroit pour dormir près d’ici.';
  const s = newStep({ name, lat: pos.lat, lng: pos.lng, type: x ? x.type : 'b', nights: 1, extra: { note } });
  st.splice(at, 0, s);
  refresh(true);
  undoToast(`Nuit ajoutée : ${base}`);
  $('orgBox').innerHTML = '<div>✔ Nuit ajoutée. Nouveau calcul dans un instant…</div>';
  setTimeout(proposeNights, 2500);
};
window.orgSee = (bi, ci) => { const c = orgState[bi]?.cuts[ci]; if (c) { openView('map'); map.setView([c.p.lat, c.p.lng], 10); } };
$('orgNights').onclick = proposeNights;

// v1.63 : fin du démarrage, on retire l'écran de chargement
{ const s = document.getElementById('splash'); if (s) { s.classList.add('gone'); setTimeout(() => s.remove(), 400); } }

// v2.60 : 👋 accueil au premier démarrage (voyage encore vide) → guide 🚀 Premiers pas.
// « Plus tard » : revient au prochain démarrage ; « Je connais déjà » ou ouvrir le guide : ne revient plus.
{
  const WK = 'capouest.welcome.v1';
  const done = () => { try { localStorage.setItem(WK, '1'); } catch {} };
  let seen = false; try { seen = !!localStorage.getItem(WK); } catch {}
  $('welcomeGo').onclick = () => { done(); $('welcomeDlg').close(); window.ppOpen(0); };
  $('welcomeLater').onclick = () => $('welcomeDlg').close();
  $('welcomeNo').onclick = () => { done(); $('welcomeDlg').close(); };
  // Petit délai : un voyage synchronisé peut arriver juste après le démarrage
  if (!seen) setTimeout(() => { if (isBlankTrip() && !document.querySelector('dialog[open]') && !ppStarted()) $('welcomeDlg').showModal(); }, 2500);
}

// v2.61 : 🚀 Premiers pas DANS l'application (commentaire d'un pilote : ne pas chercher dans les menus).
// Chaque étape déplace dans la fenêtre les vrais panneaux de réglage (mêmes cases, mêmes boutons) et les remet
// à leur place quand on change d'étape ou qu'on ferme. L'étape en cours est retenue : 🚀 en bas à gauche y ramène.
function ppStarted() { try { return localStorage.getItem('capouest.pp.v1') !== null; } catch { return false; } }
{
  const PK = 'capouest.pp.v1';
  const S = [
    { t: '👋 Bienvenue', ids: ['installBox'], html: `<p>Ces 6 étapes (environ 30 minutes) préparent CapRoute RV pour votre VR. <b>Tout se fait dans cette fenêtre</b> : remplissez les cases, puis touchez <b>Suivant ▶</b>.</p>
      <p>Vous pouvez fermer et revenir quand vous voulez : le bouton <b>🚀 Revenir aux Premiers pas</b>, en bas à gauche, vous ramène à l’étape où vous étiez.</p>
      <p class="src">Facultatif : installez l’application pour l’avoir en plein écran, avec une icône.</p>` },
    { t: '☁ Créer votre compte', ids: ['syncBox'], html: `<ol style="margin:0;padding-left:22px">
      <li>Touchez <b>Créer mon compte</b>, entrez votre courriel, cochez la case, puis <b>Créer mon compte</b>.</li>
      <li>Ouvrez le courriel de <b>CapRoute RV</b> (regardez aussi dans les indésirables) et tapez le <b>code à 6 chiffres</b> dans la case qui apparaît ici.</li>
      <li>Vous êtes connecté : choisissez votre <b>mot de passe</b> 🔑 (8 caractères ou plus).</li></ol>
      <p class="src">Déjà un compte ? Touchez « J’ai déjà un compte ».</p>` },
    { t: '🚛 Le trajet poids lourd', ids: ['routeBox'], html: `<p>Une fois connecté, vos trajets sont calculés <b>pour votre VR</b> : ponts bas, poids, longueur, tunnels interdits au propane, péages. Les pentes raides sont signalées (⛰), pas évitées. <b>Aucune clé à créer.</b></p>
      <p>Touchez <b>Tester</b> ci-dessous : le message doit être vert.</p>` },
    { t: '🚐 Décrire votre VR', ids: ['rigTypeRow', 'rigPick', 'rigMine', 'rythmeBox'], html: `<p>Choisissez d’abord votre <b>type de VR</b>, puis votre <b>carburant</b> (diesel ou essence, dans 🛻 Camion ou 🚌 Autocaravane), et remplissez ce que vous savez. Le plus important : <b>📏 Ensemble › 🚛 Dimensions pour le trajet</b> (surtout la hauteur, pour les ponts bas), ou touchez <b>🧮 Calculer à partir de ma fiche</b>.</p>
      <p>Tout en bas : vos <b>kilomètres maximum par jour</b>.</p>` },
    { t: '🗺 Planifier un premier trajet', ids: ['ppTrip', 'orgSec'], on: ppTripFill, html: `<p>Entrez votre départ et votre destination, puis touchez <b>✔ Placer sur la carte</b>.</p>
      <p>Pour ajouter des arrêts : <b>🗺 Voir la carte</b>, puis <b>+ Étape</b> et touchez la carte ; revenez ensuite avec <b>🚀</b> en bas à gauche. Enfin, les deux aides ci-dessous remettent les étapes en ordre et proposent les nuits.</p>` },
    { t: '💬 Vos commentaires', ids: ['ppFeed'], html: `<p>Merci d’essayer CapRoute RV ! Votre avis aide à l’améliorer.</p>` },
  ];
  let cur = 0, mini = false;
  try { cur = Math.min(S.length - 1, Math.max(0, +localStorage.getItem(PK) || 0)); } catch {}
  const moved = [];
  const putBack = () => {
    moved.forEach(({ el, ph, ds, open }) => { ph.replaceWith(el); ds.forEach((d, k) => { d.open = open[k]; }); });
    moved.length = 0;
  };
  const show = i => {
    putBack();
    cur = Math.max(0, Math.min(S.length - 1, i));
    try { localStorage.setItem(PK, String(cur)); } catch {}
    const st = S[cur], body = $('ppBody');
    $('ppTitle').textContent = `🚀 Étape ${cur + 1} sur ${S.length} : ${st.t}`;
    body.innerHTML = `<div class="ppIntro">${st.html}</div>`;
    st.ids.forEach(id => {
      const el = $(id); if (!el) return;
      const ph = document.createComment('pp:' + id); el.before(ph);
      const ds = [...el.querySelectorAll('details.pSec')];
      moved.push({ el, ph, ds, open: ds.map(d => d.open) });
      ds.forEach(d => { d.open = true; });
      body.appendChild(el);
    });
    $('ppDots').innerHTML = S.map((s, k) => `<button type="button" class="${k === cur ? 'on' : ''}" data-k="${k}">${k + 1}. ${s.t.replace(/^\S+\s/, '')}</button>`).join('');
    $('ppPrev').disabled = !cur;
    $('ppNext').textContent = cur === S.length - 1 ? '✔ Terminer' : 'Suivant ▶';
    body.scrollTop = 0;
    st.on?.();
  };
  const open = (i = cur) => { $('ppBack').hidden = true; if (!$('ppDlg').open) $('ppDlg').showModal(); show(i); };
  window.ppOpen = open;
  $('ppDots').onclick = e => { const b = e.target.closest('button[data-k]'); if (b) show(+b.dataset.k); };
  $('ppPrev').onclick = () => show(cur - 1);
  $('ppNext').onclick = () => {
    if (cur < S.length - 1) { show(cur + 1); return; }
    try { localStorage.removeItem(PK); localStorage.setItem('capouest.welcome.v1', '1'); } catch {}
    $('ppDlg').close();
    openView('map');
  };
  $('ppMap').onclick = () => { mini = true; $('ppDlg').close(); openView('map'); };
  $('ppClose').onclick = () => $('ppDlg').close();
  // Fermeture (✕, Échap, carte) : panneaux remis en place ; 🚀 reste offert tant que ce n'est pas terminé
  $('ppDlg').addEventListener('close', () => { putBack(); $('ppBack').hidden = !ppStarted(); mini = false; });
  $('ppBack').onclick = () => open(cur);
  $('ppParam').onclick = () => open(ppStarted() ? cur : 0);
  $('ppFeedBtn').onclick = () => $('feedbackBtn').click();
  const say = (t, ok) => { const m = $('ppTripMsg'); m.textContent = t; m.className = 'acctMsg ' + (ok ? 'ok' : ok === false ? 'err' : ''); };
  // v2.71 : chaque endroit est vérifié en quittant la case (✔ vert / ✖ rouge sous la case) ; quand les deux
  // sont trouvés, le voyage est placé et la carte s'affiche avec le trajet (🚀 pour revenir au guide).
  // ppPicked garde l'endroit trouvé : un nom affiché (« Lévis, QC (secteur G6W) ») n'est jamais recherché de nouveau.
  const ppPicked = { From: null, To: null };
  const lbl = K => K === 'From' ? 'Départ' : 'Destination';
  const fieldMsg = (K, t, ok) => { const m = $('pp' + K + 'Ok'); m.textContent = t; m.className = 'acctMsg ' + (ok ? 'ok' : ok === false ? 'err' : ''); };
  const setPicked = (K, pl) => {
    ppPicked[K] = pl; $('pp' + K).value = pl.name;
    fieldMsg(K, `✔ ${lbl(K)} trouvé : ${pl.name} (GPS ${pl.lat.toFixed(4)}, ${pl.lng.toFixed(4)})`, true);
  };
  const ppSeq = { From: 0, To: 0 };
  async function ppCheck(K) {
    const v = $('pp' + K).value.trim();
    if (!v) { ppPicked[K] = null; fieldMsg(K, ''); return null; }
    if (ppPicked[K] && ppPicked[K].name === v) return ppPicked[K];
    const n = ++ppSeq[K];
    fieldMsg(K, 'Recherche…');
    let pl = null;
    try { pl = await placeFromText(v); }
    catch { if (n === ppSeq[K]) fieldMsg(K, '✖ Recherche impossible (Internet ?). Réessayez dans un moment.', false); return null; }
    if (n !== ppSeq[K]) return ppPicked[K];   // une recherche plus récente a pris le relais
    if (!pl) {
      ppPicked[K] = null;
      fieldMsg(K, isPostal(v) ? `✖ Code postal introuvable : « ${v} ». Tapez plutôt la ville (ex. « Joliette, QC »), ou touchez « 📍 Sur la carte ».` : `✖ Endroit introuvable : « ${v} ». Ajoutez la province ou l’État (ex. « Joliette, QC »), ou touchez « 📍 Sur la carte ».`, false);
      return null;
    }
    setPicked(K, pl);
    return pl;
  }
  // Place le départ et la destination dans le voyage, puis montre la carte
  function ppApply(showMap = true) {
    const a = ppPicked.From, b = ppPicked.To;
    if (!a || !b) return false;
    const s0 = trip.steps[0], sN = trip.steps[trip.steps.length - 1];
    Object.assign(s0, { name: a.name, lat: a.lat, lng: a.lng });
    Object.assign(sN, { name: b.name, lat: b.lat, lng: b.lng });
    if ($('ppDate').value) trip.startIso = $('ppDate').value;
    refresh(true); renderList();
    say(`✔ Placé sur la carte : ${a.name} → ${b.name}. Le trajet se calcule.`, true);
    if (showMap) {
      mini = true; $('ppDlg').close(); openView('map');
      setTimeout(() => { try { fitRoute(); } catch {} }, 300);
      undoToast(`✔ Trajet placé : ${a.name} → ${b.name}. Vérifiez sur la carte, puis touchez « 🚀 Revenir aux Premiers pas » en bas à gauche.`, false);
    }
    return true;
  }
  const bothThenMap = () => { if (ppPicked.From && ppPicked.To) ppApply(true); };
  ['From', 'To'].forEach(K => {
    const inp = $('pp' + K);
    inp.addEventListener('input', () => { ppPicked[K] = null; fieldMsg(K, ''); say(''); });
    inp.addEventListener('change', async () => { if (await ppCheck(K)) bothThenMap(); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    $('pp' + K + 'Map').onclick = () => {
      window.ppPick = K; mini = true; $('ppDlg').close(); $('ppBack').hidden = true; openView('map');
      $('pickHintTxt').textContent = `Touchez la carte pour placer ${K === 'From' ? 'le départ' : 'la destination'}`;
      $('pickHint').classList.add('on'); $('map').classList.add('adding');
    };
  });
  $('ppDate').addEventListener('change', () => { if (ppPicked.From && ppPicked.To && $('ppDate').value) { trip.startIso = $('ppDate').value; refresh(false); renderList(); } });
  map.on('click', async e => {
    const K = window.ppPick; if (!K) return;
    window.ppPick = null;
    $('pickHint').classList.remove('on'); $('map').classList.remove('adding');
    open(4);
    fieldMsg(K, 'Recherche du nom de l’endroit…');
    const pl = await placeFromLatLng(e.latlng.lat, e.latlng.lng);
    setPicked(K, pl);
    bothThenMap();
  });
  // Bouton gardé pour ceux qui le cherchent : vérifie les deux cases, puis place et montre la carte
  $('ppPlace').onclick = async () => {
    if (!$('ppFrom').value.trim() || !$('ppTo').value.trim()) { say('Indiquez le départ et la destination (ville, adresse, code postal ou GPS).', false); return; }
    say('Vérification des endroits…');
    const [a, b] = await Promise.all([ppCheck('From'), ppCheck('To')]);
    if (!a || !b) { say(`✖ ${!a ? 'Le départ' : 'La destination'} n’est pas trouvé : voyez le message rouge sous la case.`, false); return; }
    ppApply(true);
  };
  function ppTripFill() {
    const blank = isBlankTrip();
    // v2.62 : ce qui est déjà tapé reste (retour de « 📍 Sur la carte ») ; v2.71 : un voyage déjà placé compte comme trouvé
    [['From', trip.steps[0]], ['To', trip.steps[trip.steps.length - 1]]].forEach(([K, st]) => {
      if ($('pp' + K).value || blank) return;
      setPicked(K, { name: st.name, lat: st.lat, lng: st.lng });
    });
    if (!$('ppDate').value) $('ppDate').value = trip.startIso || '';
  }
  // Lien « ?pp=1 » (page Premiers pas) : ouvre l'assistant ; sinon 🚀 offert si commencé et pas terminé
  if (new URLSearchParams(location.search).has('pp')) {
    // v2.69 : « ?pp=2 » = retour du lien du courriel pendant les Premiers pas (peut-être dans un autre navigateur)
    const n = +new URLSearchParams(location.search).get('pp') || 0;
    window.ppFromLink = n > 1;   // v2.95 : seul un lien envoyé pendant les Premiers pas y ramène
    history.replaceState(null, '', location.pathname + location.hash);
    try { localStorage.setItem('capouest.welcome.v1', '1'); } catch {}
    if (n > 1) { cur = Math.max(cur, Math.min(S.length - 1, n - 1)); try { localStorage.setItem(PK, String(cur)); } catch {} }
    if (authBack?.ok) $('ppBack').hidden = false;   // la fenêtre du mot de passe passe d'abord ; elle rouvre ensuite le guide
    else setTimeout(() => open(ppStarted() ? cur : 0), 600);
  } else $('ppBack').hidden = !ppStarted();
}

// v1.91 : Paramètres en sections déroulantes (titre = menu ; état ouvert retenu sur l'appareil)
const PARAM_KEY = 'capouest.paramsOpen.v1';
const paramOpen = (() => { try { return JSON.parse(localStorage.getItem(PARAM_KEY)) || {}; } catch { return {}; } })();
const paramSave = () => { try { localStorage.setItem(PARAM_KEY, JSON.stringify(paramOpen)); } catch {} };
// v1.96 : même menu pour ⚙ Paramètres et 🧰 Équipement (sectionId = id de la <section>)
function initSections(sectionId, { bar: withBar = true } = {}) {
  const sec = $(sectionId); if (!sec) return;
  const grids = [...sec.querySelectorAll(':scope > .grid')];
  if (!grids.length) return;
  grids.forEach(grid => [...grid.children].filter(b => b.classList.contains('box')).forEach(box => {
    const head = box.querySelector(':scope > h2') || [...box.children].find(c => c.querySelector(':scope > h2'));
    if (!head) return;
    const key = sectionId + ':' + (box.id || head.textContent.trim());
    const d = document.createElement('details'), s = document.createElement('summary');
    d.className = 'pSec'; s.appendChild(head);
    d.appendChild(s);
    while (box.firstChild) d.appendChild(box.firstChild);
    box.appendChild(d); box.classList.add('pBox');
    d.open = !!(paramOpen[key] ?? paramOpen[box.id || head.textContent.trim()]);
    d.ontoggle = () => { paramOpen[key] = d.open; paramSave(); };
  }));
  const bar = document.createElement('div');
  bar.className = 'pBar';
  bar.innerHTML = '<button class="btn sm">▾ Tout ouvrir</button> <button class="btn sm">▸ Tout fermer</button>';
  if (withBar) grids[0].before(bar);   // v2.27 : pas de « Tout ouvrir / Tout fermer » dans Équipement
  const all = v => sec.querySelectorAll('details.pSec').forEach(d => { d.open = v; });
  bar.children[0].onclick = () => all(true);
  bar.children[1].onclick = () => all(false);
}
window.openParam = id => { const d = $(id)?.querySelector('details.pSec'); if (d) d.open = true; };
initSections('params');
initSections('outils');   // v2.58 : 🧰 Outils en sections déroulantes, comme ⚙ Paramètres
initSections('equip', { bar: false });

// v2.20 : 💬 Commentaire : courriel prêt à écrire, avec la version, l'écran et l'appareil (aucune donnée du voyage)
$('feedbackBtn').onclick = () => {
  const ver = document.querySelector('.logo small')?.textContent || '';
  const screen = (document.querySelector('nav button.on')?.textContent || '').trim();
  const ua = navigator.userAgent;
  const dev = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? 'tablette' : /Mobile|iPhone|Android/i.test(ua) ? 'téléphone' : 'ordinateur';
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'autre';
  const body = `Mon commentaire :



(Une capture d’écran aide beaucoup : joignez-la à ce courriel.)

---
CapRoute RV ${ver} · écran : ${screen} · ${dev} · ${nav}`;
  location.href = 'mailto:commentaires@caprouterv.com?subject=' + encodeURIComponent(`CapRoute RV ${ver} – commentaire`) + '&body=' + encodeURIComponent(body);
};
