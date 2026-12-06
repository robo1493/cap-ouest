// CapRoute RV — relais du calcul « route poids lourd » (Cloudflare Worker)
// Rôle : l'appli envoie la demande de trajet ici ; le relais vérifie que la personne est
// connectée à son compte CapRoute (Supabase), puis demande le trajet à HeiGIT avec la clé
// de CapRoute, gardée dans le secret ORS_KEY du Worker (jamais dans ce code ni dans GitHub).
// Ce fichier est une copie de référence : le code actif est celui collé dans Cloudflare.

const SUPABASE_URL = 'https://tnzipnlkuteuzmlaxizk.supabase.co';
const SUPABASE_KEY = 'sb_publishable_g5sc71ISJ-9n26U8gQe4Tw_X5IYHI1z';   // clé publique (comme js/config.js)
const ORIGINS = ['https://app.caprouterv.com', 'http://localhost:5173', 'http://localhost:5175'];
const PROFILES = ['driving-hgv', 'driving-car'];
const PER_MIN = 30;          // demandes par utilisateur et par minute (compteur approximatif, par instance)

const users = new Map();     // jeton → { id, exp } : évite de redemander à Supabase à chaque tronçon
const hits = new Map();      // id → { t, n }

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    };
    const out = (status, message) => new Response(JSON.stringify({ error: { message } }),
      { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!ORIGINS.includes(origin)) return out(403, 'Origine refusée');
    if (req.method !== 'POST') return out(405, 'POST seulement');
    if (!env.ORS_KEY) return out(500, 'Relais sans clé (secret ORS_KEY manquant)');

    const profile = new URL(req.url).pathname.split('/').filter(Boolean).pop();
    if (!PROFILES.includes(profile)) return out(404, 'Profil inconnu');

    // 1) La personne est-elle connectée à son compte CapRoute ?
    const auth = req.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ')) return out(401, 'Connexion au compte CapRoute requise');
    let u = users.get(auth);
    if (!u || u.exp < Date.now()) {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: auth } });
      if (!r.ok) return out(401, 'Session expirée : reconnectez-vous à votre compte');
      u = { id: (await r.json()).id, exp: Date.now() + 5 * 60e3 };
      users.set(auth, u);
      if (users.size > 500) users.delete(users.keys().next().value);
    }

    // 2) Limite par personne
    const now = Date.now(), h = hits.get(u.id);
    if (h && now - h.t < 60e3) { if (++h.n > PER_MIN) return out(429, 'Trop de demandes : attendez une minute'); }
    else hits.set(u.id, { t: now, n: 1 });

    // 3) Demande à HeiGIT avec la clé de CapRoute
    const body = await req.text();
    if (body.length > 20000) return out(413, 'Demande trop grosse');
    const r = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${profile}/json`, {
      method: 'POST',
      headers: { Authorization: env.ORS_KEY, 'Content-Type': 'application/json' },
      body,
    });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } });
  },
};
