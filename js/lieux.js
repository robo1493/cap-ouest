// 📍 Lieux CapRoute (v2.54) : lieux partagés par la communauté (table Supabase « lieux », voir supabase/lieux.sql).
// Lecture pour tous, même sans compte ; partager, modifier ou retirer ses propres lieux : compte requis.
// Copie locale (localStorage) pour voir les lieux hors ligne. Licence des contributions : ODbL.

import { getSb, currentUser } from './sync.js';

const KEY = 'capouest.lieux.v1', PSEUDO = 'capouest.pseudo';
const COLS = 'id,owner,pseudo,kind,name,descr,lat,lng,big_rig,services,price,visited,updated_at';

export const LIEU_KINDS = {
  libre: ['🏜', 'Camping sauvage / gratuit'],
  camping: ['🏕', 'Camping'],
  stationnement: ['🅿', 'Stationnement de nuit'],
  service: ['💧', 'Service (eau, vidange, propane)'],
  autre: ['📍', 'Autre'],
};
export const LIEU_SVC = {
  eau: '💧 Eau', vidange: '🚽 Vidange', elec: '🔌 Électricité', toilettes: '🚻 Toilettes',
  propane: '🔥 Propane', cell: '📶 Cellulaire', feu: '🪵 Feux permis', chiens: '🐕 Chiens permis',
};

let all = [];
try { all = JSON.parse(localStorage.getItem(KEY)) || []; } catch { all = []; }
const listeners = [];
export const onLieuxChange = cb => listeners.push(cb);
function store(list) {
  all = list;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
  listeners.forEach(cb => cb());
}

export const getLieux = () => all;
export const isMine = l => !!currentUser() && l.owner === currentUser().id;
export const getPseudo = () => { try { return localStorage.getItem(PSEUDO) || ''; } catch { return ''; } };

// Message clair si la table n'existe pas encore (SQL pas exécuté)
const why = e => /PGRST205|42P01|does not exist|schema cache/i.test((e?.code || '') + ' ' + (e?.message || '')) ? 'Le partage de lieux n’est pas encore activé sur le serveur.' : (e?.message || String(e));

export async function loadLieux() {
  const sb = getSb();
  if (!sb || !navigator.onLine) return;
  const { data, error } = await sb.from('lieux').select(COLS).limit(10000);
  if (error) { console.warn('Lieux CapRoute :', why(error)); return; }
  store(data || []);
}

export async function saveLieu(l) {
  const sb = getSb();
  if (!sb || !currentUser()) throw new Error('Connectez-vous à votre compte CapRoute pour partager un lieu.');
  const row = {
    pseudo: String(l.pseudo || '').trim().slice(0, 30), kind: l.kind, name: String(l.name || '').trim().slice(0, 80),
    descr: String(l.descr || '').trim().slice(0, 1000), lat: +l.lat, lng: +l.lng,
    big_rig: l.big_rig ?? null, services: (l.services || []).map(s => String(s).slice(0, 30)).slice(0, 10),
    price: String(l.price || '').trim().slice(0, 40), visited: l.visited || null,
  };
  if (row.pseudo.length < 2) throw new Error('Choisissez un pseudonyme (2 caractères ou plus).');
  if (row.name.length < 2) throw new Error('Donnez un nom au lieu.');
  if (!isFinite(row.lat) || !isFinite(row.lng)) throw new Error('Position GPS non reconnue.');
  const q = l.id ? sb.from('lieux').update(row).eq('id', l.id) : sb.from('lieux').insert(row);
  const { data, error } = await q.select(COLS).single();
  if (error) throw new Error(why(error));
  try { localStorage.setItem(PSEUDO, row.pseudo); } catch {}
  store([...all.filter(x => x.id !== data.id), data]);
  return data;
}

export async function delLieu(id) {
  const sb = getSb();
  if (!sb || !currentUser()) throw new Error('Connectez-vous à votre compte CapRoute.');
  const { error } = await sb.from('lieux').delete().eq('id', id);
  if (error) throw new Error(why(error));
  store(all.filter(x => x.id !== id));
}
