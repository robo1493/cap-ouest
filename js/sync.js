// Synchronisation du voyage entre appareils via Supabase.
// - Connexion par lien envoyé par courriel (aucun mot de passe)
// - Le voyage complet est la plus petite unité : la version la plus récente gagne
// - Hors ligne, tout continue de fonctionner sur l'appareil ; l'envoi se fait au retour du réseau
// - Si la bibliothèque Supabase n'est pas disponible (hors ligne au 1er lancement), l'app fonctionne sans sync

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { trip, markSynced, replaceTrip, onTripSaved, settings, saveSettings, addTrip } from './store.js';
import { syncPlaces } from './places.js';
import { syncIo } from './ioverlander.js';
import { syncFuel } from './fuel.js';
import { syncFavs } from './favs.js';
import { syncNotes } from './notes.js';
import { syncNights } from './nights.js';

const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
const PUSH_DELAY = 2000;

let sb = null, user = null, busy = false, again = false, pushTimer = null;
// v2.31 : au retour d'un lien « Sign in », la synchro attend que le mot de passe soit choisi (ou « Plus tard »)
let held = false;
export function holdSync(on) { held = !!on; if (!held) syncNow(); else setStatus('hold'); }
let state = { status: 'init', detail: '' };
const statusListeners = [], remoteListeners = [];

function setStatus(status, detail = '') {
  state = { status, detail };
  statusListeners.forEach(cb => cb(status, detail, user));
}
export const onStatus = cb => { statusListeners.push(cb); cb(state.status, state.detail, user); };
export const onRemoteChange = cb => remoteListeners.push(cb);
export const currentUser = () => user;
export const getSb = () => sb;   // v2.54 : Lieux CapRoute (lecture même sans compte)
// v2.50 : jeton de session pour le relais CapRoute (renouvelé par supabase-js)
export const getToken = async () => { try { return (await sb?.auth.getSession())?.data.session?.access_token || ''; } catch { return ''; } };

export async function initSync() {
  try {
    const { createClient } = await import(LIB);
    sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
  } catch (e) {
    setStatus('unavailable', 'Synchronisation indisponible (hors ligne au démarrage)');
    return;
  }
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  sb.auth.onAuthStateChange((_event, session) => {
    const was = user?.id;
    user = session?.user || null;
    if (user && user.id !== was) syncNow();
    if (!user) setStatus('signedout');
  });

  onTripSaved(schedulePush);
  addEventListener('online', () => syncNow());
  addEventListener('offline', () => user && setStatus('offline'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60_000);

  if (user) syncNow(); else setStatus('signedout');
}

export async function signIn(email, back = '') {
  if (!sb) throw new Error('Synchronisation indisponible.');
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + location.pathname + back },   // v2.69 : back = « ?pp=2 » pendant les Premiers pas
  });
  if (error) throw error;
}

// Code à 6 chiffres reçu par courriel : fonctionne aussi dans l'application installée,
// où le lien du courriel s'ouvrirait plutôt dans le navigateur (stockage séparé).
export async function verifyCode(email, code) {
  if (!sb) throw new Error('Synchronisation indisponible.');
  const { error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
  if (error) throw error;
}

// Mot de passe : une fois défini (depuis un appareil déjà connecté), les autres appareils se
// connectent sans courriel. Utile car Supabase gratuit limite les courriels et ne laisse plus
// modifier le modèle de courriel sans serveur d'envoi personnel.
export async function signInPassword(email, password) {
  if (!sb) throw new Error('Synchronisation indisponible.');
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function setPassword(password) {
  if (!sb || !user) throw new Error('Connectez-vous d’abord.');
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}

// v2.08 (Loi 25) : suppression du compte et de toutes ses données (fonction SQL delete_my_account,
// supabase/delete_my_account.sql : efface places, trips (steps en cascade) et l'utilisateur)
export async function deleteAccount() {
  if (!sb || !user) throw new Error('Connectez-vous d’abord.');
  const { error } = await sb.rpc('delete_my_account');
  if (error) throw error;
  await sb.auth.signOut();
}

export async function signOut() {
  if (sb) await sb.auth.signOut();
}

const EQUIP_KEY = 'capouest.equip.v1', RIG_AT = 'capouest.rig.at';
async function syncRig() {
  const { data, error } = await sb.auth.getUser();
  if (error || !data?.user) return;
  const remote = data.user.user_metadata?.rig;
  let equip = {}; try { equip = JSON.parse(localStorage.getItem(EQUIP_KEY) || '{}') || {}; } catch {}
  const v = settings.vehicle || {};
  const hasLocal = Object.entries(equip).some(([k, x]) => k !== 'clean26' && x) || Object.values(v).some(x => x > 0);
  let at = +localStorage.getItem(RIG_AT) || (hasLocal ? 1 : 0);
  if (remote && remote.at > at) {
    localStorage.setItem(EQUIP_KEY, JSON.stringify(remote.equip || {}));
    settings.vehicle = { heightM: 0, lengthM: 0, widthM: 0, weightT: 0, ...(remote.vehicle || {}) };
    if (remote.resv) settings.resv = { ...settings.resv, ...remote.resv };
    saveSettings();
    localStorage.setItem(RIG_AT, String(remote.at));
    dispatchEvent(new Event('capouest-rig'));
  } else if (hasLocal && (!remote || at > remote.at)) {
    if (at === 1) { at = Date.now(); localStorage.setItem(RIG_AT, String(at)); }
    const r = await sb.auth.updateUser({ data: { rig: { at, equip, vehicle: v, resv: settings.resv } } });
    if (r.error) throw r.error;
  }
}

function schedulePush() {
  if (!user) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(syncNow, PUSH_DELAY);
}

export async function syncNow() {
  if (!sb || !user) return;
  if (held) { setStatus('hold'); return; }
  if (!navigator.onLine) { setStatus('offline'); return; }
  if (busy) { again = true; return; }
  busy = true;
  setStatus('syncing');
  try {
    // Un voyage d'essai (🗺 Mes voyages, local) reste sur cet appareil : seul le voyage principal est synchronisé
    if (!trip.local) {
      const { data: rows, error } = await sb.from('trips')
        .select('id, name, start_date, updated_at')
        .order('updated_at', { ascending: false })
        .limit(1);
      if (error) throw error;
      const remote = rows[0];
      const dirty = trip.updatedAt > trip.syncedAt;

      if (!remote) {
        await push();                                   // premier appareil : le compte reçoit ce voyage
      } else {
        const remoteTs = Date.parse(remote.updated_at);
        const firstSyncHere = trip.id !== remote.id;    // cet appareil n'a jamais été synchronisé
        // Le serveur a changé depuis notre dernière synchro si sa date diffère de celle qu'on a notée
        // (comparer avec « plus grand que » échouait quand les horloges des appareils ne sont pas à la même heure)
        const remoteChanged = remoteTs !== trip.syncedAt;
        const remoteNewer = remoteChanged && !(dirty && trip.updatedAt > remoteTs);
        if (firstSyncHere || remoteNewer) await pull(remote, firstSyncHere);
        else if (dirty) await push();
      }
    }
    // v2.45 : fiche Équipement + dimensions du trajet (métadonnées du compte ; la clé ORS reste sur l'appareil)
    try { await syncRig(); } catch (e) { console.warn('Synchronisation équipement', e); }
    // Lieux de « Mes guides » : une erreur ici (table absente) ne bloque pas le voyage
    try {
      await syncPlaces(sb);
      await syncIo(sb);
      await syncFuel(sb);
      await syncFavs(sb);
      await syncNotes(sb);
      await syncNights(sb);
    } catch (e) {
      console.warn('Synchronisation des lieux', e);
      setStatus('synced', 'Lieux des guides non synchronisés : exécuter la mise à jour SQL (table places)');
      return;
    }
    setStatus('synced', (trip.local ? 'Voyage ouvert : sur cet appareil seulement (non synchronisé) · ' : '')
      + 'Dernière synchro : ' + new Date().toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }));
  } catch (e) {
    console.warn('Synchronisation', e);
    setStatus('error', e.message || String(e));
  } finally {
    busy = false;
    if (again) { again = false; syncNow(); }
  }
}

// v2.90 : voyage « vierge » (2 étapes, départ et destination « à changer » ou sans nom)
const blankLike = st => st.length <= 2 && st.every(s => !s.name || /\(à changer\)\s*$|^(Départ|Destination)$/.test(s.name.trim()));
async function pull(remote, firstSyncHere = false) {
  const { data: steps, error } = await sb.from('steps')
    .select('*')
    .eq('trip_id', remote.id)
    .order('position');
  if (error) throw error;
  // Voyage distant vide (ou vierge, ex. un 2e appareil connecté avant d'avoir bâti le voyage) et voyage
  // réel ici : on garde celui d'ici et on remplit le compte, au lieu de l'effacer (cas pilote, 2026-12-10)
  if (steps.length < 2 || (blankLike(steps) && !blankLike(trip.steps))) { trip.id = remote.id; trip.updatedAt = Date.now(); await push(); return; }
  // Premier branchement de cet appareil avec un vrai voyage différent : copie 📱 gardée avant de le remplacer
  if (firstSyncHere && !blankLike(trip.steps) && trip.steps.length > 2) {
    try { addTrip('copy', (trip.name || 'Mon voyage') + ' (avant synchro du ' + new Date().toLocaleDateString('fr-CA') + ')'); } catch (e) { console.warn(e); }
  }
  const ts = Date.parse(remote.updated_at);
  replaceTrip({
    id: remote.id,
    name: remote.name,
    startIso: remote.start_date,
    steps: steps.map(s => ({
      id: s.id, name: s.name, lat: s.lat, lng: s.lng, type: s.type, nights: s.nights,
      ...(s.leave_rig == null ? {} : { leaveRig: s.leave_rig }),
      ...(s.extra == null ? {} : { extra: s.extra }),
    })),
    updatedAt: ts,
    syncedAt: ts,
  });
  remoteListeners.forEach(cb => cb());
}

async function push() {
  const ts = trip.updatedAt;
  const iso = new Date(ts).toISOString();
  let { error } = await sb.from('trips').upsert({ id: trip.id, name: trip.name, start_date: trip.startIso, updated_at: iso });
  if (error) throw error;
  const rows = trip.steps.map((s, i) => ({
    id: s.id, trip_id: trip.id, position: i, name: s.name, lat: s.lat, lng: s.lng, type: s.type, nights: s.nights, updated_at: iso,
    leave_rig: s.leaveRig ?? null,
    extra: s.extra ?? null,
  }));
  ({ error } = await sb.from('steps').upsert(rows));
  // Colonnes récentes absentes (schéma pas encore mis à jour) : on envoie sans elles
  if (error && /leave_rig|extra/.test(error.message || '')) {
    console.warn('Colonnes leave_rig / extra absentes dans Supabase : exécuter la mise à jour SQL', error.message);
    ({ error } = await sb.from('steps').upsert(rows.map(({ leave_rig, extra, ...r }) => r)));
  }
  if (error) throw error;
  ({ error } = await sb.from('steps').delete().eq('trip_id', trip.id).not('id', 'in', `(${rows.map(r => r.id).join(',')})`));
  if (error) throw error;
  markSynced(ts);
}
