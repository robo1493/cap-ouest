// Données de l'application, gardées sur l'appareil.
// La synchronisation Supabase (sync.js) s'abonne aux enregistrements via onTripSaved.

import { DEFAULT_STEPS, DEFAULT_START, DEFAULT_VEHICLE } from './data.js';
import { RESV_DEFAULT } from './resv.js';

const TRIP_KEY = 'capouest.trip.v2';
const BACKUP_KEY = 'capouest.trip.backup';
const SETTINGS_KEY = 'capouest.settings.v1';

const uid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = Math.random() * 16 | 0;
  return (c === 'x' ? r : (r & 3) | 8).toString(16);
});
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s || '');
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };

export const newStep = fields => ({ id: uid(), ...fields });

// Profil de l'appareil : « perso » = appareil qui avait déjà un voyage (itinéraire d'origine et fiche Ram / Chaparral) ;
// « vierge » = nouvel appareil (un ami) : voyage vide à 2 étapes, sans les données personnelles.
const PROFILE_KEY = 'capouest.profile';
export let profile = localStorage.getItem(PROFILE_KEY);
if (profile !== 'perso' && profile !== 'vierge') {
  profile = localStorage.getItem(TRIP_KEY) || localStorage.getItem('capouest.steps.v1') ? 'perso' : 'vierge';
  try { localStorage.setItem(PROFILE_KEY, profile); } catch {}
}
export const setProfile = v => { profile = v; try { localStorage.setItem(PROFILE_KEY, v); } catch {} };

function blankSteps() {
  return [
    { name: 'Départ (à changer)', lat: 45.50, lng: -73.57, type: 'start', nights: 0 },
    { name: 'Destination (à changer)', lat: 33.66, lng: -114.21, type: 'dest', nights: 0 },
  ];
}
function inDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

function freshTrip() {
  return profile === 'perso'
    ? { id: uid(), name: 'Voyage Ouest', startIso: DEFAULT_START, steps: DEFAULT_STEPS.map(newStep), updatedAt: Date.now(), syncedAt: 0 }
    : { id: uid(), name: 'Mon voyage', startIso: inDays(30), steps: blankSteps().map(newStep), updatedAt: Date.now(), syncedAt: 0 };
}

function loadTrip() {
  let t = read(TRIP_KEY);
  if (!(Array.isArray(t?.steps) && t.steps.length >= 2)) {
    // Reprise des données du wireframe, s'il y en a
    const old = read('capouest.steps.v1');
    t = Array.isArray(old) && old.length >= 2
      ? { startIso: localStorage.getItem('capouest.start.v1') || DEFAULT_START, steps: old.map(newStep), updatedAt: Date.now() }
      : freshTrip();
  }
  // Identifiants compatibles avec la base (uuid)
  if (!isUuid(t.id)) t.id = uid();
  t.steps.forEach(s => { if (!isUuid(s.id)) s.id = uid(); });
  t.name ||= profile === 'perso' ? 'Voyage Ouest' : 'Mon voyage';
  t.syncedAt ||= 0;
  return t;
}

// v1.98 : nouvel appareil (profil vierge) = gabarit et paramètres du RV / VR vides. Les valeurs d'origine
// (Ram / Chaparral) restées enregistrées sur un appareil vierge sont aussi vidées.
const BLANK_VEHICLE = { heightM: 0, lengthM: 0, widthM: 0, weightT: 0 };
const RESV_BLANK = { equip: '', trailerFt: '', totalFt: '', amps: '', hookups: '', adults: '', kids: '', pets: '', vehicles: '', slides: '', pull: false, note: '' };
const sameAs = (o, d) => !!o && Object.keys(d).every(k => o[k] === d[k]);
function loadSettings() {
  const s = read(SETTINGS_KEY) || {};
  if (profile === 'vierge') {
    if (!s.vehicle || sameAs(s.vehicle, DEFAULT_VEHICLE)) s.vehicle = { ...BLANK_VEHICLE };
    if (!s.resv || sameAs(s.resv, RESV_DEFAULT)) s.resv = { ...RESV_BLANK };
  }
  return {
    orsKey: s.orsKey || '',
    vehicle: { ...DEFAULT_VEHICLE, ...s.vehicle },
    widths: { sw: 320, dw: 620, ...read('capouest.widths.v1'), ...s.widths },
    baseMap: (!s.baseMapTemp && s.baseMap) || 'plan',   // satellite temporaire (« Vue satellite ») oublié au redémarrage
    usEntry: s.usEntry || '',
    septennial: !!s.septennial,
    nationality: s.nationality || 'ca',   // v2.75 : gardés au redémarrage (avant : perdus)
    i94: s.i94 || '',
    // v2.75 : province de résidence ; la partie RAMQ ne s'affiche que pour le Québec.
    // Appareil de l'auteur (profil perso) ou année septennale déjà cochée → Québec d'office.
    province: s.province ?? (profile === 'perso' || s.septennial ? 'QC' : ''),
    lPer100: s.lPer100 || 0,
    fuelAuto: s.fuelAuto !== false,   // consommation et prix tirés du journal des pleins quand il y en a assez
    usdCad: s.usdCad || 1.38,
    campRate: s.campRate ?? 60,       // budget : prix moyen d'une nuit de camping (si l'étape n'a pas son prix)
    ferryRate: s.ferryRate ?? 450,    // budget : estimation d'un traversier avec le rig (si non précisé)         // taux de change pour les pleins payés en $ US
    maxKmDay: s.maxKmDay || 0,
    avoidTolls: !!s.avoidTolls,
    tollRate: s.tollRate ?? 0.20,   // v2.02 : 💲 tarif moyen estimé des péages, $ CA par km (4 essieux)   // v2.00 : 💲 éviter les routes à péage
    lockSteps: s.lockSteps === true,   // 🔒 étapes verrouillées sur la carte ; v2.65 : ouvert par défaut (nouvel utilisateur), c’est lui qui verrouille ; cet appareil
    follow: !!s.follow, // suivi GPS relancé à l'ouverture (cet appareil seulement)
    headUp: s.headUp !== false, // en mode conduite, la carte tourne : route devant (sinon nord en haut)
    night: ['auto', 'on', 'off'].includes(s.night) ? s.night : 'auto',
    resv: { ...RESV_DEFAULT, ...s.resv },   // paramètres de réservation (📅 dans la fiche d'étape)   // carte sombre (auto : au coucher du soleil)
  };
}

export const trip = loadTrip();
export const settings = loadSettings();

const savedListeners = [];
export const onTripSaved = cb => savedListeners.push(cb);

// Enregistre une modification faite par l'utilisateur (date de modification mise à jour)
// ---------- Retour arrière (↶ Annuler) ----------
// Avant chaque enregistrement, l'état précédent (nom, date de départ, étapes) est gardé en mémoire.
// Les 30 derniers états sont disponibles jusqu'à la fermeture de l'application.
const UNDO_MAX = 30;
const undoStack = [];
const snap = () => JSON.stringify({ name: trip.name, startIso: trip.startIso, steps: trip.steps });
let lastSnap = snap();
const undoListeners = [];
export const onUndoChange = cb => undoListeners.push(cb);
export const canUndo = () => undoStack.length > 0;
const undoChanged = () => undoListeners.forEach(cb => cb());

function remember() {
  const now = snap();
  if (now === lastSnap) return;
  undoStack.push(lastSnap);
  if (undoStack.length > UNDO_MAX) undoStack.shift();
  lastSnap = now;
  undoChanged();
}

// Remet le voyage comme avant la dernière modification ; renvoie false s'il n'y a rien à annuler
export function undoTrip() {
  const prev = undoStack.pop();
  if (!prev) return false;
  const t = JSON.parse(prev);
  trip.name = t.name; trip.startIso = t.startIso; trip.steps = t.steps;
  lastSnap = prev;
  trip.updatedAt = Date.now();
  write(TRIP_KEY, trip);
  savedListeners.forEach(cb => cb());
  undoChanged();
  return true;
}

export function saveTrip() {
  remember();
  trip.updatedAt = Date.now();
  write(TRIP_KEY, trip);
  savedListeners.forEach(cb => cb());
}

// Après une synchronisation réussie : les deux côtés sont identiques à cette date
export function markSynced(ts) {
  trip.syncedAt = ts;
  write(TRIP_KEY, trip);
}

// Remplace le voyage local par celui reçu du serveur (copie de sécurité de l'ancien)
export function replaceTrip(t) {
  write(BACKUP_KEY, trip);
  Object.keys(trip).forEach(k => delete trip[k]);
  Object.assign(trip, t);
  write(TRIP_KEY, trip);
  // Changement venu d'un autre appareil : le retour arrière repart de ce nouvel état
  undoStack.length = 0; lastSnap = snap(); undoChanged();
}

export function saveSettings() {
  write(SETTINGS_KEY, settings);
}

export function resetTrip() {
  // v2.16 : « Vider ce voyage » = toujours 2 étapes « à changer », même sur l'appareil de l'auteur
  const { id, syncedAt } = trip;
  Object.assign(trip, { startIso: inDays(30), steps: blankSteps().map(newStep), updatedAt: Date.now() }, { id, syncedAt });
  saveTrip();
}

// ---------- 🗺 Mes voyages ----------
// Le voyage ouvert est dans TRIP_KEY ; les autres attendent dans TRIPS_KEY ({ id: voyage }).
// Le voyage principal (sans « local ») est le seul synchronisé avec le compte. Les voyages créés ici
// (local: true) restent sur cet appareil : on y fait des essais sans toucher au voyage principal.
// Après openTrip / addTrip, l'appelant recharge la page.
const TRIPS_KEY = 'capouest.trips.v1';
const otherTrips = () => read(TRIPS_KEY) || {};
const stashActive = o => { o[trip.id] = JSON.parse(JSON.stringify(trip)); };
const activate = (t, o) => { write(TRIPS_KEY, o); write(TRIP_KEY, t); };

export function listTrips() {
  return [{ ...trip, active: true }, ...Object.values(otherTrips())]
    .map(t => ({ id: t.id, name: t.name || 'Sans nom', startIso: t.startIso, steps: t.steps.length,
      from: t.steps[0]?.name || '', to: t.steps[t.steps.length - 1]?.name || '', local: !!t.local, active: !!t.active }))
    .sort((a, b) => (b.active - a.active) || (a.local - b.local) || a.name.localeCompare(b.name, 'fr'));
}

export function openTrip(id) {
  const o = otherTrips(), t = o[id];
  if (!t || id === trip.id) return false;
  delete o[id];
  stashActive(o);
  activate(t, o);
  return true;
}

// kind : 'blank' (départ et destination donnés, départ aujourd'hui) ou 'copy' (copie du voyage ouvert,
// nouvelles étapes) ; ends : [{ name, lat, lng }, { name, lat, lng }]. Renvoie l'id du nouveau voyage.
export function addTrip(kind, name, ends) {
  const o = otherTrips();
  const steps = kind === 'copy'
    ? trip.steps.map(s => ({ ...JSON.parse(JSON.stringify(s)), id: uid() }))
    : ends
      ? [{ ...ends[0], type: 'start', nights: 0 }, { ...ends[1], type: 'dest', nights: 0 }].map(newStep)
      : blankSteps().map(newStep);
  const id = uid();
  const t = { id, name, startIso: kind === 'copy' ? trip.startIso : inDays(0), steps, updatedAt: Date.now(), syncedAt: 0, local: true };
  // v2.21 : une copie est rangée dans Mes voyages ; le voyage ouvert reste ouvert
  if (kind === 'copy') { o[id] = t; write(TRIPS_KEY, o); return id; }
  stashActive(o);
  activate(t, o);
  return id;
}

export function renameTrip(id, name) {
  if (id === trip.id) { trip.name = name; saveTrip(); return; }
  const o = otherTrips();
  if (o[id]) { o[id].name = name; write(TRIPS_KEY, o); }
}

// Supprime le voyage ouvert (voyage 📱 seulement) et ouvre le voyage principal (sinon un autre) ;
// renvoie le nom du voyage ouvert à la place, ou null. L'appelant recharge la page.
export function deleteActiveTrip() {
  if (!trip.local) return null;
  const o = otherTrips(), list = Object.values(o);
  const next = list.find(t => !t.local) || list[0];
  if (!next) return null;
  delete o[next.id];
  activate(next, o);
  return next.name;
}

// v2.91 : le voyage 📱 ouvert devient le voyage principal (synchronisé) ; l'ancien principal est gardé
// en voyage 📱 « (ancien principal) ». Le nouveau prend l'id du principal : la synchro l'envoie au compte.
export function promoteTrip() {
  if (!trip.local) return null;
  const o = otherTrips(), main = Object.values(o).find(t => !t.local);
  const t = JSON.parse(JSON.stringify(trip));
  delete t.local; delete o[trip.id];
  t.updatedAt = Date.now();
  if (main) {
    delete o[main.id];
    const old = { ...main, id: uid(), local: true, syncedAt: 0, name: (main.name || 'Mon voyage') + ' (ancien principal)' };
    o[old.id] = old;
    t.id = main.id; t.syncedAt = main.syncedAt || 0;
  } else t.syncedAt = 0;
  activate(t, o);
  return { old: main ? main.name || 'Mon voyage' : null };
}

// Seuls les voyages de cet appareil se suppriment, et jamais celui qui est ouvert
export function deleteTrip(id) {
  const o = otherTrips();
  if (!o[id]?.local) return false;
  delete o[id];
  write(TRIPS_KEY, o);
  return true;
}

export function exportTrip() {
  return JSON.stringify({ app: 'cap-ouest', version: 2, trip }, null, 2);
}

export function importTrip(text) {
  const data = JSON.parse(text);
  const t = data.trip || data;
  if (!Array.isArray(t.steps) || t.steps.length < 2) throw new Error('Fichier invalide : aucune étape.');
  trip.startIso = t.startIso || DEFAULT_START;
  if (typeof t.name === 'string' && t.name.trim()) trip.name = t.name.trim();
  // v1.71 : fichier d'un autre voyage (ex. partagé par un ami) → nouveaux numéros d'étapes, sinon la
  // synchronisation échoue (clé déjà prise par l'autre utilisateur). Sa propre sauvegarde garde ses numéros
  // (liens des notes vers les étapes).
  const same = isUuid(t.id) && t.id === trip.id;
  // v2.39 : FUSION. Pour chaque étape du fichier qui existe déjà dans le voyage ouvert (même numéro,
  // sinon même nom), on garde ce que l'utilisateur y avait ajouté : choix de rechange (réunis, sans
  // doublons), champs absents du fichier (adresse, date limite, étiquette…), et sa note si elle diffère.
  // Les étapes absentes du fichier ne sont pas remises (le fichier a pu les retirer exprès) : on les nomme.
  const key = n => String(n || '').trim().toLowerCase();
  const left = trip.steps.slice(), used = new Set();
  const take = s => {
    let k = left.findIndex(c => isUuid(s.id) && c.id === s.id);
    if (k < 0) k = left.findIndex(c => key(c.name) === key(s.name));
    return k < 0 ? null : left.splice(k, 1)[0];
  };
  const sum = { steps: 0, alts: 0, notes: 0, fields: 0, missing: [] };
  trip.steps = t.steps.map(s => {
    const old = take(s);
    let id = old && same ? old.id : same && isUuid(s.id) ? s.id : uid();
    if (used.has(id)) id = uid();
    used.add(id);
    const out = { id, name: s.name, lat: +s.lat, lng: +s.lng, type: s.type, nights: +s.nights || 0 };
    if (typeof s.leaveRig === 'boolean') out.leaveRig = s.leaveRig;
    else if (old && typeof old.leaveRig === 'boolean') out.leaveRig = old.leaveRig;
    const ex = s.extra && typeof s.extra === 'object' ? JSON.parse(JSON.stringify(s.extra)) : {};
    const ox = old?.extra || {};
    let touched = false;
    for (const [k, v] of Object.entries(ox)) {
      if (k === 'alts' || k === 'note' || v == null || v === '') continue;
      if (ex[k] == null || ex[k] === '') { ex[k] = v; sum.fields++; touched = true; }
    }
    if (Array.isArray(ox.alts) && ox.alts.length) {
      const alts = Array.isArray(ex.alts) ? ex.alts : [];
      const seen = new Set(alts.map(a => key(a.name)));
      for (const a of ox.alts) if (!seen.has(key(a.name))) { alts.push(a); seen.add(key(a.name)); sum.alts++; touched = true; }
      if (alts.length) ex.alts = alts;
    }
    const on = String(ox.note || '').trim(), nn = String(ex.note || '').trim();
    if (on && !nn.includes(on)) {
      ex.note = on.includes(nn) ? on : nn + '\n\n— Votre note d’avant l’import :\n' + on;
      sum.notes++; touched = true;
    }
    if (touched) sum.steps++;
    if (Object.keys(ex).length) out.extra = ex;
    return out;
  });
  sum.missing = left.filter(c => c.type !== 'start' && c.type !== 'dest').map(c => c.name);
  saveTrip();
  return sum;
}
