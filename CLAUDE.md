# Cap Ouest — consignes pour Claude

Application web de planification d'un long voyage en fifth wheel (Québec → Ouest canadien et américain → hiver en Arizona → retour au Québec). Interface **en français**, montants **en $ CA**. L'utilisateur n'est pas développeur : lui répondre en français, simplement, et lui dire quoi faire concrètement (fermer et rouvrir l'appli, Ctrl+F5, etc.).

## Ce dépôt est PUBLIC
- Ne jamais commiter de clé ou de secret : la clé OpenRouteService est saisie par appareil dans l'appli (localStorage), jamais dans un fichier. Supabase : seule la clé *publishable* est dans `js/config.js` (jamais `service_role` ni la clé secrète).
- Ne jamais commiter de données personnelles : le dossier `Data/` (guides PDF, export iOverlander, exports d'itinéraire) est dans `.gitignore` et n'existe que sur le portable de l'utilisateur. Les données personnelles passent par les boutons d'import de l'appli puis la synchro Supabase privée (RLS par utilisateur).
- Avant chaque push : `git ls-files | grep -ci '^data/'` doit donner 0.

## Deux postes de travail : portable et tablette
L'utilisateur travaille avec Claude tantôt sur son portable, tantôt depuis sa tablette (session dans le nuage). GitHub (`main`) est la seule source commune.
- **Avant toute modification** : `git pull --rebase origin main` (une session ouverte depuis longtemps n'a pas les changements de l'autre poste).
- **Après chaque version** : publier tout de suite (push), ne pas garder de changements non publiés.
- Si le push est refusé : `git pull --rebase`, régler les conflits en gardant le travail des deux côtés, retester, puis pousser. Jamais de `push --force`.
- Tenir à jour la liste « À faire » ci-dessous (cocher ce qui est publié) : c'est le plan commun aux deux postes.

## À faire (liste acceptée par l'utilisateur, 2026-10-30)
- [ ] Cartes hors réseau : bouton dans ⚙ Paramètres pour télécharger d'avance la carte du corridor du trajet (respecter les conditions du fournisseur de tuiles)
  - Constat (2026-10-30) : les tuiles Esri actuelles ne permettent pas le téléchargement en masse. Piste : OpenFreeMap (vectoriel, téléchargement hors ligne permis jusqu'à 3 000 tuiles / 50 Mo par téléchargement, 4 requêtes parallèles) → afficher avec MapLibre GL dans Leaflet, télécharger « 7 prochains jours » (corridor), mise en cache par le service worker. Change l'apparence du plan ; pas de satellite hors ligne. En attente de l'accord de l'utilisateur.
- [x] Journal des pleins réels (v1.8) : odomètre, litres ou gallons US, $ CA ou $ US, lieu GPS → conso réelle, prix moyen, pleins prévus recomptés depuis le dernier plein complet, diesel payé au tableau de bord
- [x] Budget complet (v1.9) : 💲 dans la fiche (`extra.price` prévu/nuit, `extra.paid`, `extra.ferryCost`, `extra.ferryPaid`), tableau au tableau de bord ; `settings.campRate` / `ferryRate` par défaut
- [x] Export GPX (v1.10) : ⚙ Paramètres › Données, « 7 prochains jours » ou « tout le voyage » (wpt + rte des étapes, trk du tracé calculé)
- [x] Journal de voyage (v1.11) : 📔 dans la fiche (`extra.journal`), liste et export texte au tableau de bord
- [ ] Page « Suivez-nous » pour la famille (idée validée, à reprendre quand l'utilisateur le demande) : page séparée en lecture seule sur GitHub Pages (`suivi.html`), carte du trajet, position, journal et photos ; photos ajoutées depuis la fiche (réduites ~300 Ko) dans Supabase Storage (gratuit 1 Go) ; SQL à fournir à l'utilisateur. Proposé le 2026-11-16 : un seul lien secret pour toute la famille (`suivi.html#k=<clé longue>`, sans mot de passe, bouton « Changer le lien » qui invalide l’ancien, lecture seule via fonction Supabase security definer sur la clé), rien de privé (prix, réservations, notes, favoris, courriel). Reste à choisir : position A = étape du soir seulement (recommandé) ou B = en direct avec ~15 min de délai ; textes « Ma journée » du carnet des nuits visibles ou non. L’utilisateur attend avant de lancer.
- [x] Fiabilité (v1.12) : caches trajets / stations / découvertes / passages bas / histoire dans IndexedDB (`kv.js`, `ready` attendu par main.js au démarrage ; reprise automatique de l'ancien localStorage)
- [ ] Tronçon Theodore Roosevelt → Badlands (520 km) ; position exacte de Charlevoix
- [ ] Autres guides (Arizona, FQCC, NPS, boucle des parcs, reste d'Authentik) — fichiers dans `Data/`, donc sur le portable seulement
- [ ] Découvertes OpenStreetMap (en pause : serveur Overpass public trop lent)
- [ ] Découper `main.js` en modules
- [x] Écran toujours allumé et GPS fiable en mode conduite (v1.6.3 à v1.7.1)
- [x] « ↩ Retour au trajet » (v1.77) : rejoint le trajet prévu (point le plus proche devant le dernier point suivi, + 1 km, `rejoinPoint`) au lieu d'aller à l'étape par une autre route ; recalcul sur bouton seulement (choix de l'utilisateur)
- [x] 🗺 Mes voyages (v1.79) : plusieurs itinéraires par appareil ; le principal (sans `local`) est le seul synchronisé, les voyages créés / copiés (`local: true`) restent sur l'appareil (store.js `listTrips`/`openTrip`/`addTrip`/`renameTrip`/`deleteTrip`, localStorage `capouest.trips.v1` = voyages non ouverts ; sync.js saute le voyage si `trip.local`). Changer de voyage recharge la page. Boîte `#tripsBox` de ⚙ Paramètres, ouverte aussi en touchant `#tripTitle`. v1.80 : menu `#tripMenu` (« 🗺 Voyages ▾ », en-tête) ; nouveau voyage = nom + départ + destination géocodés (`placeFromText`, Nominatim avec « , XX »), départ aujourd'hui ; calques par voyage (`capouest.layers.v1.<id>` pour les voyages 📱 ; `{ __view }` = vue à appliquer) ; nouvelle vue 🧹 Épurée (`clean`) par défaut d'un nouveau voyage, la copie reprend les calques du voyage ouvert ; boîtes « Suite proposée » cachées dans un voyage 📱. v1.81 : « 🗑 Supprimer ce voyage » (menu et boîte) pour le voyage 📱 ouvert → `deleteActiveTrip` ouvre le principal (sinon un autre) ; ses calques `capouest.layers.v1.<id>` sont effacés. v1.82 : nouveau voyage = fenêtre `#ntDlg` (nom, départ, destination) ; chaque endroit tapé (`placeFromText`) ou touché sur la carte (« 📍 Sur la carte », bandeau `#pickHint`, `placeFromLatLng` = Nominatim reverse avec « , XX »). v1.83 : carte vierge pendant la création (`blankMap`, classe `.stage.drafting` qui cache étapes, calendrier, HUD et les volets Leaflet overlay/marker/popup ; le point choisi est dans le volet `pickPane`), titre « Nouveau voyage en préparation… » ; Annuler / Échap remettent tout.
- [ ] 📍 Lieux CapRoute (après le pilote, accepté le 2026-12-05) : base de lieux partagée gratuitement, alternative ouverte à iOverlander (dont les conditions interdisent la redistribution : chaque utilisateur garde son propre import). Phase 1 : table Supabase (SQL exécuté par l'utilisateur), calque visible sans compte, « ➕ Partager ce lieu » avec compte (type, nom, description, gros VR, services, prix, date), modifier/supprimer ses lieux. Phase 2 : visites/commentaires, 🚩 Signaler, modération (l'utilisateur). Phase 3 : photos. À décider : licence ODbL recommandée, pseudonyme (jamais le courriel), mise à jour confidentialité (Loi 25) et conditions ; amorçage possible avec OSM / BLM.
- [x] Application installable (v1.13) : icônes PNG 192/512/maskable dans le manifeste (Chrome Android n'installe pas avec la seule icône SVG), bouton « 📲 Installer l'application » (en-tête et ⚙ Paramètres) sur `beforeinstallprompt` ; iPad (v1.13.1) : pas de bouton chez Apple, aide Partager › Sur l'écran d'accueil (l'appli installée sur iPad a sa propre mémoire : resynchroniser, ressaisir la clé ORS)

## Architecture
- Statique, **sans compilation** ni Node : HTML + modules ES. Leaflet 1.9.4 (cdnjs) + leaflet-rotate 0.2.8 (jsdelivr ; carte « route devant » en mode conduite, bouton 🧭). Fonds de carte Esri (OSM/CARTO refusent les requêtes sans Referer).
- Hébergement : GitHub Pages, branche `main`, racine → https://app.caprouterv.com/ (domaine perso depuis v2.29, fichier `CNAME` ; DNS Cloudflare CNAME app → robo1493.github.io, nuage gris). L’ancienne adresse robo1493.github.io/cap-ouest/ redirige.
- PWA : `sw.js` réseau d'abord (`cache: 'no-cache'`), `manifest.webmanifest`.
- Serveur local de test : `python -m http.server 5173` dans ce dossier.

### Modules (`js/`)
- `main.js` : toute l'interface (carte, fiches d'étape `popupHtml`, liste, calendrier, tableau de bord `renderKpis`, jalons, rattrapage, mode conduite `renderDrive`, handler global `act(what, i, v)`).
- `store.js` : `trip` (étapes), `settings` (clé ORS, gabarit, `maxKmDay`, `lPer100`, etc.), sauvegarde localStorage.
- `sync.js` : Supabase (client chargé depuis jsdelivr), connexion courriel + mot de passe ; `syncNow` = trajet (le plus récent gagne) puis `syncPlaces` puis `syncIo`.
- `routing.js` : OSRM (sans clé) ou ORS `driving-hgv` avec gabarit (clé), repli « route la plus proche » puis profil auto (`ors-car`) ; cache des polylignes ; `routeOnce` pour le retour au trajet.
- `data.js` : étapes par défaut, `PHASE2` (suite du voyage), `FUEL`, `DEFAULT_VEHICLE`.
- `stations.js` / `overpass.js` : stations diesel via Overpass (file d'attente, serveur public lent).
- `pois.js` / `history.js` : découvertes OSM (en pause : `POI_OSM_ENABLED=false`) et histoire des villes (Wikipédia FR).
- `places.js` : « Mes guides » (lieux importés d'un JSON privé, synchronisés dans la table `places`).
- `ioverlander.js` : import CSV iOverlander (corridor de 40 km), stocké dans **IndexedDB** (base `capouest`, magasin `kv`), synchronisé comme une seule ligne `places` d'id `__ioverlander__`. Catégorie « Overnight Prohibited » exclue. Élément `[lat, lng, nom, code, 1 si big rig friendly]` (colonne « Big Rig Friendly » ou case « fichier filtré Big Rig » à l'import) ; calque « 🚛 gros équipement seulement » (`settings.ioBigOnly`).
- `chains.js` + `chaines.json` : nuits possibles chez Walmart, relais routiers (Pilot / Flying J, Love's, TA, Petro), Cabela's / Bass Pro, Cracker Barrel, Camping World, Canadian Tire. Données publiques OpenStreetMap (ODbL) extraites une fois (`[lat, lng, code, nom]`, États-Unis + Canada) ; affichées à 15 km du trajet (`corridorTest` d'ioverlander.js), zoom 7 et plus. Pour rafraîchir : requêtes Overpass par marque (`brand=…`), une à la fois.
- `camps.js` + `campings.json` : campings et parcs VR privés et publics (OSM `tourism=camp_site|caravan_site`, ~31 000 lieux É.-U. + Canada) : `[lat, lng, k ('v' parc VR / 'c' camping), nom, tél., site, services (e w d r p x), longueur max, adresse approx. des « sans nom »]`, à 20 km du trajet, zoom 8+, filtre Tous / Privés / Publics. Rafraîchir par tuiles Overpass (8°×10°, plus petites dans le Sud dense) ; tuile 36–40° N / 90–85° O (Tennessee, Kentucky) manquante. Sans nom (v1.27) : doublons à < 300 m d'un camping nommé retirés, nom « Parc VR – domaine » si site web, adresse (Nominatim reverse) gardée en [8] pour ceux à 30 km du trajet, sinon demandée à l'ouverture de la fiche (`campName` / `nnCheck` dans main.js).
- `coe.js` + `coe.json` : 🏛 campings du Corps of Engineers (liste publique recreation.gov, 756 campings, abris / aires de jour / sites en bateau retirés) : `[lat, lng, nom, lac, État, id recreation.gov, prix min, prix max]`, à 40 km du trajet, zoom 6+, case `#coeShow` ; aussi dans la recherche. Rafraîchir : `/api/search?fq=org_id:130&fq=entity_type:campground` (pages de 100).
- `resv.js` : 📅 aide à la réservation dans la fiche d'étape (nuitées) et, avec dates à choisir (proposées d'après l'étape la plus proche, `resvPlaceHtml`), dans les fiches 🏛 Corps of Engineers et ⭐ favoris : dates de l'itinéraire, paramètres `settings.resv` (⚙ Paramètres › « 📅 Paramètres de réservation » : équipement, longueur fifth wheel / totale, ampérage, branchements, personnes, animaux, véhicules, extensions, site traversant, note), texte FR + EN à copier, liens vers le bon site (recreation.gov si camping du Corps à ~1 km ou parc national / forêt ; portail des parcs d'État / provinciaux selon le code « , XX » ; Parcs Canada ; Sépaq ; Google). La réservation et le paiement restent faits par l'utilisateur.
- Recherche 🔍 (main.js, `localHits(q, cat)` / `geoSearch`) : étapes, favoris, guides, iOverlander, Corps of Engineers, `campings.json` entier, villes et adresses (Nominatim, États-Unis + Canada), position GPS. Puces de catégorie (`SEARCH_CATS` : Tout, Étapes, Favoris, Corps, Publics, Parcs VR privés, iOverlander, Guides, Villes) ; une catégorie sans texte liste les plus proches du centre de la carte.
- `favs.js` : ⭐ Mes campings favoris (`{ id, u, name, lat, lng, note, web, tel }`, localStorage `capouest.favs.v1`), synchronisés dans la ligne `places` d'id `__favs__` (fusion par id comme les pleins). Toujours visibles (étoile), ajout par le bouton ☆ des fiches camping / iOverlander, par GPS dans le menu des couches, ou par lien `#fav=Nom|lat,lng|note`.
- `notes.js` : 📒 Carnet (onglet « 📒 Carnet ») : notes `{ id, u, title, text, date, step, done }` (localStorage `capouest.notes.v1`), synchronisées dans la ligne `places` d'id `__notes__` (fusion par id comme les favoris) ; état « fait » des éléments automatiques en entrées `{ id: 'done:<clé>', flag }`. Calendrier (main.js `calItems`) : ouverture des réservations de chaque étape « Camping » (`resvWindow` de resv.js : délai par système, recreation.gov 6 mois, BC Parks 4 mois, etc. ; inconnu = 6 mois « à vérifier ») + notes datées ; bouton « Ajouter à Google Agenda » (lien calendar.google.com) et export `.ics` (rappels la veille et le matin). Notes d'une étape dans sa fiche. Lien d'ajout `#note=Titre|AAAA-MM-JJ|texte` (ex. envoyé par Claude) ; plusieurs notes dans un lien, séparées par `;;` (v1.50).
- Vues de la carte (main.js, `MAP_VIEWS`, v1.29) : puces en haut du menu Calques (Planifier, Boondock, Camping, Conduite, Découvertes, Tout) qui cochent / décochent les cases du menu (clé `lyrKey` : `publicLands`, `favShow`, `coeShow`, `lyr:`, `poi:`, `io:`, `chain:`, `camp:`) ; l'état des cases est retenu sur l'appareil (localStorage `capouest.layers.v1`) et remis au démarrage. Une nouvelle case du menu doit recevoir une clé dans `lyrKey` et être ajoutée aux vues voulues.
- `days.js` : compteurs de jours (États-Unis 182 j sur 12 mois glissants ; absence du Québec / RAMQ 183 j par année civile).
- `nights.js` (v1.44) : 🌙 carnet des nuits, onglet « Nuitées » (main.js `tripNights`, `renderNights`, `nightCard`, handler `nt(what, id, v)`) : une entrée par date `{ id: 'AAAA-MM-JJ', u, as, name, lat, lng, reg ('US' ou province), kind (c/b/w/h), paid, cur, cad, svc, stars, verdict, day, odo }`, localStorage `capouest.nights.v1`, ligne `places` d'id `__nights__` (fusion par id). Le `cad` d'une étape remplace son « Payé » de fiche au budget ; `reg` remplace la région prévue dans `dayLog(steps, startIso, actual)` (compteurs 182 / 183 jours). « Nuitée → » de la fiche ouvre la bonne nuit.
- `fuel.js` : journal des pleins (localStorage `capouest.fuel.v1`), synchronisé dans la ligne `places` d'id `__fuel__` (fusion par id, la modification la plus récente gagne, suppressions en pierres tombales). `places.js` ne doit jamais effacer les lignes réservées (`__ioverlander__`, `__fuel__`, `__favs__`, `__notes__`, `__nights__`).
- `catchup.js` : propositions pour rattraper un retard (sauter un arrêt de transit, raccourcir un séjour non réservé).
- `clearances.js` : ponts et passages bas (`maxheight` OSM via Overpass) sur la route même (≤ 60 m et même orientation : la route qui passe sous notre pont est ignorée), signalés sous la hauteur du rig + 1' 6" ; cache par tronçon.
- `trail.js` : chemin parcouru (GPS du mode conduite, un point / ~50 m), IndexedDB clé `trail`, par jour ; sur l'appareil seulement (pas synchronisé).
- `night.js` : hauteur du soleil ; mode nuit de la carte (`settings.night` auto / on / off, filtre CSS sur les tuiles).

### Données d'une étape
`{ id, name, lat, lng, type: 'start'|'b'(boondock)|'c'(camping)|'dest', nights, leaveRig, extra }`. `extra` (jsonb côté Supabase) : `by`/`from` (jalons de date), `label`, `ferry` (+ `ferryFrom`/`ferryTo` = quais `{ name, lat, lng }` : tronçon = route + traversée + route, `composeFerry` de routing.js ; choix « ⛴ Pour arriver ici » de la fiche, `FERRY_PORTS` / `FERRY_ROUTES` de routing.js ; sans quais choisis, `ferryTerminals(b, a)` prend la traversée connue la plus courte à moins de 250 km, sinon ligne droite, v1.48), `note`, `longOk`, `reserved`/`resName`/`resNights` (réservation : date et nuits fixes), `addr` (adresse, bouton « Y aller » Google Maps), `alts` (choix de rechange : `[{ name, lat?, lng?, addr? }]`, bouton ⇄ pour en faire l'endroit prévu ; ajout aussi depuis un lieu iOverlander). Position GPS modifiable dans la fiche et la liste (`parseGps` : décimal, DMS, lien Google Maps). La région (États-Unis ou non) se déduit du code « , XX » à la fin du nom.

## Publier une version
1. Augmenter `VERSION` dans `sw.js` **et** l'étiquette `<small>vX.Y</small>` de `index.html` (l'utilisateur vérifie la version à l'écran).
2. Tester localement (vider caches et service worker avant de recharger).
3. Commit en français (« vX.Y : … »), push sur `main`, puis vérifier que `sw.js` en ligne porte la nouvelle version et que `/Data/...` renvoie 404.
4. Dire à l'utilisateur de fermer et rouvrir l'appli (tablette) ou Ctrl+F5 (portable).

## Ajouts v1.31 à v1.39 (résumé)
- Fiches (popups) : poignée « glisser » pour déplacer, coin pour redimensionner (taille gardée dans `capouest.popsize.v1`), défilement interne.
- Routage (`js/routing.js`) : `endsOk` rejette un tracé (ou un tronçon en cache) qui n'arrive pas à moins de 5 km des étapes ; dernier repli OSRM.
- Choix de rechange sans GPS : géocodé (favori du même nom, sinon Nominatim) — `altLocate`.
- Fiche iOverlander : boutons « Copier le nom / le GPS » (le CSV n'a pas l'identifiant du lieu, donc pas de lien direct).
- Trajet de comparaison : lien `#cmp=Nom|Ville@lat,lng;Ville@lat,lng;…`, tracé rose `#d6338a`, puce dans le HUD, gardé dans `capouest.compare.v1` (par appareil), ne modifie pas le voyage.
- v1.40 : « Vue satellite » temporaire (`settings.baseMapTemp`), la carte rouvre en plan.
- v1.41 : code « p » dans `chaines.json` = Pilot / Flying J avec voies VR (202 stations, liste publique pilotcompany.com/locations/directory, offre 298 « RV Fuel Lanes ») : `[lat, lng, 'p', nom, nb voies VR, 'd' vidange / 'p' propane, places VR, sortie]`.
- v1.43 : lien `#fav=` accepte plusieurs favoris séparés par `;;`, chacun `Nom|lat,lng|note|site web|téléphone|rouge`.
- v1.49 : ⭐ favori en étoile rouge (`f.color = 'red'`, « à ne pas manquer ») : bouton dans la fiche du favori, 6e champ « rouge » du lien `#fav=`.
- v1.51 : nom du voyage (`trip.name`, celui du fichier importé) affiché en gras au début de `#tripTitle` (en-tête) ; `importTrip` garde maintenant le `name` du fichier.
- v1.52 : `bcrec.js` + `bcrec.json` : 🌲 sites de loisirs de la C.-B. (Recreation Sites and Trails BC, données ouvertes OGL-BC, WFS openmaps.gov.bc.ca `WHSE_FOREST_TENURE.FTEN_REC_SITE_POINTS_SVW`, sans noms ni téléphones des exploitants ; 1 153 sites avec camping) : `[lat, lng, nom, lieu, nb sites, accès v/2/4/t/?, entretien m/u, frais p/g/u/'', avis de fermeture (anglais), équipements FR, activités FR, id REC]`, à 40 km du trajet, zoom 7+, case `#bcrShow` (vues Camping et Boondock), recherche « 🌲 BC Rec », lien `sitesandtrailsbc.ca/resource/<id>`. Le chiffrier complet (descriptions, chemins d'accès) est dans `Data/Sites_BC_Recreation.xlsx`.
- v1.53 : `meteo.js` : bande 🕑🌡️ dans l'en-tête (`#meteo`) : heure locale (fuseau donné par Open-Meteo, nom en français dans `ZONES`), température °C et °F, min / max du jour, ⚠️ gel si ≤ 0 °C d'ici 18 h. Position : GPS si déjà permis (sinon au toucher de la bande), repli sur l'étape prévue aujourd'hui (`stepToday` de main.js). Open-Meteo sans clé, toutes les 30 min ; dernière réponse gardée dans localStorage `capOuest.meteo` (hors ligne : « prise il y a … »).
- v1.54 : onglet « 🧰 Outils » (`#outils`, toucher la bande météo l'ouvre et actualise avec le GPS). `meteo.js` : alertes qui CLIGNOTENT (`.mAlert`, `.blink`, bande `.alert` rouge ; demande de l'utilisateur) : rafales ≥ 50 km/h (`GUST_ALERT`, maintenant ou d'ici 12 h), gel d'ici 18 h, prochain jour de route (`nextLeg` de main.js, ≤ 2 jours dans la bande, ≤ 15 jours dans `#meteoBox`) : `legForecast` = départ, mi-chemin en ligne droite, arrivée (neige, verglas possible, rafales) ; rappels des réservoirs (`tankAlerts`) aussi dans la bande. `outils.js` (localStorage, non synchronisé) : listes de départ / d'arrivée à cocher (`capouest.check.v1`, points ajoutables / retirables), suivi manuel des réservoirs (`capouest.tanks.v1` : vidange, eau, brassées ; rappel après N jours), convertisseur (°C/°F, L/gal, km/mi, km/h/mph, $ CA/$ US au taux `settings.usdCad`, $/L ↔ $ US/gal, L/100 ↔ mpg, m/pi avec pieds-pouces, kg/lb, bar/psi). Open-Meteo répond parfois 503 « overloaded » : la dernière valeur reste affichée.
- v1.55 : 🛣️ « Route directe pour arriver ici » (case de la fiche d'étape, visible avec une clé ORS) : `extra.direct` de l'étape d'arrivée → `legOpts` de routing.js retire la clé ORS pour ce tronçon (calcul OSRM, cache sous la clé `osrm|…`) ; les passages bas restent vérifiés. Cas d'origine : Bandon → Florence (OR), le profil poids lourds d'ORS évitait le pont tournant de Reedsport sur la 101 (14′ 6″, réseau national des camions) et passait par des chemins forestiers avec un pont bas.

## v1.56 — profil « vierge » pour un ami
- store.js : clé `capouest.profile` (« perso » si l'appareil avait déjà un voyage, sinon « vierge »). Profil vierge : voyage « Mon voyage » à 2 étapes (Départ / Destination à changer), départ dans 30 jours.
- Profil vierge : fiche Ram / Chaparral (#rigMine), suite proposée (#phase2Box) et #phase2Hint masquées. Case « 👤 Profil de cet appareil » dans ⚙ Paramètres pour basculer.

## v1.57 — nouveau nom affiché : CapRoute RV
- Nom affiché (titre, logo, manifest, exports GPX/ICS/textes) = « CapRoute RV ». L'URL (robo1493.github.io/cap-ouest), le dépôt, les clés localStorage (capouest.*) et le format d'export (app: 'cap-ouest') NE changent PAS.
- Vérifié le 23 nov. 2026 : caprouterv.com/.ca, caproute.ca et .app libres (RDAP) ; App Store : une app d'aviation « CapRoute » (Valerie Otero) existe ; Google Play : aucune. Marques (OPIC, USPTO) à vérifier officiellement par l'utilisateur.

## v1.58 — 🧰 Outils : « 📏 Journées de route trop longues »
- main.js `drivingDays()` : additionne les tronçons (legs) depuis la dernière nuit jusqu'à la prochaine étape avec nights > 0 (traversiers exclus) ; `renderLongDays()` liste celles qui dépassent maxKm() (⚙ Distance maximale par jour), avec « Voir » (focusStep) et mention « accepté ✔ » si extra.longOk sur l'étape d'arrivée. Recalcul au bouton « Calculer » et à l'ouverture d'Outils.

## v1.59 — ⚙ Paramètres : « 🔔 Alertes », case « Faire clignoter les alertes »
localStorage `capouest.blink` (absent ou 1 = clignote, 0 = rouge fixe). Classe `noBlink` sur <html> coupe l’animation de `.blink` et `.mAlert` (vent, gel, vidange, plein d’eau). Par appareil, non synchronisé.

## v1.60 — 📖 Guide des réglages (guide.html)
Page statique `guide.html` (dans SHELL du SW, donc hors ligne), lien en tête de ⚙ Paramètres. À METTRE À JOUR à chaque ajout ou changement de réglage (Paramètres, Calques, fiche d’étape, tableau de bord, carburant, données).

## v1.61 — Avis officiels 182 jours / RAMQ
Tableau de bord : avis « ne remplacent pas l’information officielle » + liens voyage.gc.ca (vivre-etranger/retraite, destinations/etats-unis) et RAMQ (absence-quebec, exceptions-regle-presence = année septennale, informer la RAMQ avant le départ). Même avis dans guide.html et sur caprouterv.com. Note : days.js compte tout jour hors QC ; la RAMQ exclut les séjours < 21 jours et les jours de départ/retour → l’app surestime (prudent).

## v1.62 — Responsabilité : avis accepté + conditions d’utilisation
`#daysBox.locked` cache les compteurs de séjour tant que « J’ai compris » (`#daysAckBtn`) n’est pas cliqué ; localStorage `capouest.daysAck`=1, par appareil. Phrase « Calcul indicatif seulement… vous êtes responsable… » sous les compteurs. Page `conditions.html` (SHELL du SW), liée depuis le tableau de bord, ⚙ Paramètres (boîte Guide), guide.html et caprouterv.com. Ne pas donner d’avis juridique ; si vente, faire relire par un avocat.

## v1.63 — Écran de chargement (sablier)
`#splash` en tête du body (style inline dans le head), retiré à la fin de main.js. Après 20 s : message « plus long que prévu » + bouton « Continuer quand même ». Leaflet et leaflet-rotate passés en `defer` (l’ordre avant le module main.js est garanti) pour que l’écran s’affiche sans attendre le CDN. Tout code ajouté en fin de main.js doit rester AVANT ce bloc si possible.

## v1.64 — Adresse de commentaires
commentaires@caprouterv.com (Cloudflare Email Routing vers le Gmail de l’utilisateur, réception seulement) : ⚙ Paramètres (boîte Guide), conditions.html (section 7 « Nous joindre »), pied de guide.html, et caprouterv.com.

## v1.65 — Test « appareil neuf » (profil vierge)
Boîte « Alertes » fixe du tableau de bord (Yellowstone, Roosevelt, North Portal, Beartooth : texte de l'auteur) = `#alertsMine`, cachée en profil vierge (renderProfile). Listes de départ/arrivée d'outils.js : « camion » au lieu de « Ram » (valeurs par défaut seulement). guide.html : comment obtenir la clé ORS + avertissement sans clé. À vérifier avant un pilote : Supabase Auth, l'envoi de courriels intégré peut être limité (adresses de l'équipe / quelques courriels par heure) → SMTP personnalisé à prévoir.

## v1.66 — 🧭 Organiser le voyage (🧰 Outils, `#orgBox`)
- 🔀 `#orgOrder` : réordonne les étapes entre le départ et la destination (fixes), à vol d'oiseau : plus proche voisin + 2-opt (`bestOrder`), aperçu et `confirm`, puis `refresh(true)` (↶ Annuler possible). Distance seulement : ni saisons ni réservations (avertissement si étapes avec `reserved`/`by`/`from` déplacées).
- 🌙 `#orgNights` (`proposeNights`) : journées de `drivingDays()` > `maxKm()` sans `longOk` → coupe en n journées égales (`pointAtKm` sur les tracés), 6 lieux à ≤ 30 km (`orgCandidates` : favoris (bonus), campings.json (`campsAll` importé sous le nom `campsList`, car `campsAll` existe déjà dans main.js), coe, bcrec, chaines.json (`chainsAll`), iOverlander nuits), filtre des noms « homeless/encampment/shelter » et des doublons. `orgAdd` insère l'étape (nights 1) après le tronçon, nom + ville + « , XX » (Nominatim reverse, ISO3166-2-lvl4) pour les compteurs de jours.
- v1.67 : 🔀 ne réordonne plus tout (2-opt inversait les voyages en boucle, ex. Ouest canadien en premier au lieu de Detroit) : `relocate` déplace une étape à la fois si le gain ≥ `ORDER_MIN_KM` (40 km à vol d'oiseau), jamais les étapes `reserved`/`by`/`from` ; `confirm` liste les déplacements.

- v1.68 : Exporter l’itinéraire laisse choisir l’emplacement (showSaveFilePicker sur ordinateur, navigator.share avec fichier sur mobile → Drive), sinon téléchargement ; message de confirmation dans #dataMsg.
- v1.69 : avertissement source OpenStreetMap des ponts bas (couche carte + guide) ; site caprouterv.com aussi (carte Ponts bas).
- v1.70 : choix de nationalité (Jours) : ca 182 j / 12 mois glissants ; vwp (ESTA) 90 j par séjour ; b2 date I-94 (settings.nationality, settings.i94). RAMQ cachée hors ca.
- v1.71 : importTrip renumérote les étapes (nouveaux uid) si le fichier vient d’un autre voyage (trip.id différent) : partage par fichier + synchro OK. Sa propre sauvegarde garde les id (liens des notes).
- v1.72 : bandeau « + Étape » avec bouton ✕ Annuler (#hintCancel) ; Échap en phase capture ; addBtn devient « ✕ Annuler » pendant l’ajout.
- v1.73 : clic droit / appui long sur la carte (map contextmenu) → popup « Ajouter une étape ici » (addStepAt) + GPS à copier.
- v1.74 : arrêt de visite = étape b avec nights 0 (pas de nouveau type : contrainte SQL). Icône 📍, pas numéroté, act nights min 0, menu clic droit « Arrêt de visite ici », catchup porte les km à travers.
- v1.75 : addStepAt pose la nouvelle étape sur la route la plus proche (OSRM nearest, si 0,3–80 km) + message ; nearestRoad exporté de routing.js. Pointillés = tronçon non calculé (erreur, réessai auto 65 s) ; ENDS_KM 5 km.
- v1.76 : menu clic droit : carte → ⭐ étoile (addFav via prompt) ; sur étape → ✋ Déplacer (dragging.enable une fois, dragend → snapToRoad + renderMarkers) / 🗑 Supprimer (confirm, sauf départ/destination) ; sur étoile → Déplacer (editFav lat/lng) / Supprimer (confirm). Apostrophes typographiques ’ dans les chaînes JS entre '…'.
- v1.85 : routing.js `road()` : si ORS échoue (sauf « unroutable ») → tracé OSRM de secours en cache avec `fb` (horodatage), recalculé avec ORS après 1 h ; `lastOrsError` exporté, main.js affiche une fois par ouverture « Clé ORS refusée… ». Une clé invalide donne « Failed to fetch » (CORS) : c’était la cause des pointillés Lévis → St-Antoine (sans clé, OK).
- v1.86 : ORS a déménagé : api.openrouteservice.org fermé le 2026-11-24 (410 Gone, sans CORS → « Failed to fetch ») → api.heigit.org/openrouteservice/v2/directions/… ; même clé. Vraie cause des pointillés et du message « Clé ORS refusée ».
- v1.87 : placeFromLatLng (nouveau voyage « 📍 Sur la carte ») : Nominatim zoom 18 → nom « numéro rue, ville, XX » ; GPS exact affiché sous le champ. La position était déjà exacte (ntPick), seul le nom était la ville.
- v1.88 : menu des voyages déplacé à gauche (après le logo), bouton encadré « 🗺 Gestion des voyages ▾ » (.tripMgr) ; la boîte s’ouvre vers la droite si le bouton est dans la moitié gauche.

- v1.89 : l’arrivée ★ peut être supprimée (fiche « 🗑 Supprimer l’arrivée » ou clic droit) s’il reste au moins 3 étapes ; l’arrêt précédent devient l’arrivée (type 'dest', nights 0). Helper `canDel(s)` dans main.js.
- v1.90 : guide — note sur la fenêtre Chrome « Enregistrer le mot de passe ? » (clé ORS en type=password) : cliquer Jamais.
- v1.91 : ⚙ Paramètres en sections déroulantes (`initParamSections` enveloppe chaque .box dans details.pSec ; état retenu dans localStorage `capouest.paramsOpen.v1` ; boutons Tout ouvrir / Tout fermer ; `openParam(id)` ouvre une section avant d’y défiler).
- v1.92 : section « 📅 Paramètres de réservation » renommée « 🚐 Paramètres du RV / VR » (index.html, guide.html).
- v1.93 : section « 🔔 Alertes » renommée « 🔔 Alertes météo ».
- v1.94 : section « 💾 Données » renommée « 💾 Données (export / import) ».
- v1.95 : section « 📲 Application sur la tablette » renommée « 📲 Installer l’application (mode tablette sur PC) » + texte d’intro plein écran.
- v1.96 : 🧰 Équipement aussi en sections déroulantes : `initSections(sectionId)` remplace initParamSections (clé `sectionId:titre`, repli sur l’ancienne clé), barre Tout ouvrir / Tout fermer par section.
- v1.97 : Équipement, section « 🏕 Fifth wheel » renommée « 🏕 Caravane à sellette / Roulotte ».
- v1.98 : nouvel appareil (profil vierge) = gabarit (vehicle 0) et Paramètres du RV / VR vides (RESV_BLANK, listes « — à choisir — ») ; valeurs d’origine restées sur un appareil vierge vidées au chargement (store.js loadSettings). ORS n’envoie que les dimensions > 0 ; passages bas : « inscrire la hauteur » ; textes de réservation omettent les champs vides (resvLine, resvText). Profil perso inchangé.
- v1.99 : « 🔄 Synchronisation » refaite en « ☁ Mon compte (sauvegarde) » (#syncBox) : Créer mon compte (code par courriel → choisir le mot de passe) / J’ai déjà un compte (courriel + mot de passe, « Recevoir un code » si oublié) ; connecté : dernière sauvegarde (trip.syncedAt), Sauvegarder maintenant, mot de passe dans un details. Pastille : ☁ Pas de sauvegarde (orange) / ☁ Sauvegardé (vert), ouvre la section.
- v2.00 : 💲 péages. ORS : extra_info tollways → leg.tolls [{km, c}] (tollSeg, ≥ 0,3 km), avoid_features tollways si settings.avoidTolls (clé de cache |nt). OSRM public ne donne ni classes toll ni exclude → tolls: null (inconnu). Entrées ORS du cache sans tolls recalculées une fois. Carte : calque layers.tolls (ligne or + 💲), pastille #hudToll (zoom), liste « 💲 péage ~X km », case #avoidTolls dans 🛣 Calcul du trajet (#routeBox).
- v2.01 : guide — péages (calque, premier recalcul), clic droit sur une étape ; phrase mal placée de la v1.89 corrigée.
- v2.02 : 💲 coût estimé des péages = km × settings.tollRate ($ CA/km, défaut 0,20, champ #tollRate au tableau de bord › Budget), fourchette ×0,55–×1,65 (TOLL_LOW/HIGH) ; pastille, fiche du péage, ligne « 💲 Péages (estimé) » du budget (tollKm).
- v2.03 : pastille « 💲 N routes à péage · X km » (au lieu de « péage(s) »).
- v2.04 : pastilles du bas de la carte (.hud .chip) plus petites : 10 px, marges réduites.
- v2.05 : pastilles du bas encore plus petites (9 px) et collées au bas de la carte, juste au-dessus du calendrier (.hud bottom 2px).
- v2.06 : fiche du passage bas : tronçon (c.li), moteur (c.provider) et verdict (clearWhy) : rouge = calculé sans gabarit (direct / ors-car / osrm), orange = marge serrée (ORS passe), vert = plus bas que le rig sur un tronçon ORS → probablement pas sur la route (bretelle à > 25 m).
- v2.07 : MARGIN_M 0,30 m (~1′, avant 1′ 6″) ; clearLevel (red/orange/green) : les verts (plus bas que le rig sur un tronçon ORS) en gris pâle (.clr.ok), exclus de la pastille et de l’alerte du mode conduite.
- v2.08 (Loi 25) : confidentialite.html (responsable = commentaires@caprouterv.com, données, services externes, Supabase hors Québec possible, droits, CAI, incidents) liée partout (Paramètres, compte, conditions, guide, caprouterv.com, SHELL du SW) ; case de consentement #acctConsent obligatoire pour « Créer mon compte » ; « 🗑 Supprimer mon compte » (#acctDelete, double confirmation) → rpc delete_my_account (supabase/delete_my_account.sql, exécuté par l’utilisateur dans Supabase le 2026-12-02 : « Success ») puis choix d’effacer l’appareil.
- v2.09 : nouveau compte = Supabase envoie un LIEN (« Confirm your email address », modèle non modifiable sans SMTP perso), pas de code : messages et guide disent d’ouvrir le lien dans le même navigateur (copier l’adresse du lien).

- v2.10 : retour du lien de confirmation Supabase — main.js lit `#error_code`/`#access_token`/`?code` AVANT initSync, ouvre ☁ Mon compte et affiche « lien expiré » ou « courriel confirmé ». (Cas réel : ocebl45 resté « Waiting for verification ».)

- v2.11 : Mon compte sans code à 6 chiffres (Supabase sans SMTP n’envoie que des liens) : bouton « Créer mon compte », bouton « 🔑 Mot de passe oublié ? » (lien Sign in), au retour du lien on ouvre 🔑 mot de passe.

- v2.13 : page premiers-pas.html (pilote, 6 étapes) liée du guide et dans le SHELL du SW. Courriel d’invitation : D:\Claude\pilote-invitation.txt (hors dépôt).

- v2.14 : Équipement = fiche modifiable (capouest.equip.v1), vide pour un nouvel utilisateur ; profil perso pré-rempli une fois. Case « Profil de cet appareil » retirée (exposait la fiche de l’auteur). 💾 Données › 🧹 Tout effacer sur cet appareil (signOut, localStorage/sessionStorage, IndexedDB capouest ; compte et nuage intacts).

- v2.15 : voyage vierge (2 étapes « (à changer) » aux positions de blankSteps) : aucun tracé, aucune recherche Overpass ; statut « Choisissez votre départ et votre destination ». Bouton Réinitialiser : texte « Vider ce voyage ? ».

- v2.16 : 🗑 Vider ce voyage (menu Voyages, Gérer mes voyages, bouton sous les étapes) = resetTrip, toujours 2 étapes « à changer » (même profil perso), garde le nom.

- v2.17 : voyage vidé = stations, attraits, passages bas, pleins, péages, chaînes, campings, COE, BC Rec retirés de la carte (render* sortent si isBlankTrip). Favoris, guides et iOverlander restent (données de l’utilisateur ; Tout effacer les retire).

- v2.18 : voyage vidé = aucun marqueur de départ/destination (renderMarkers ne les ajoute pas ; renderLines redessine quand l’état vidé change).

- v2.20 : Checklists/Entretien (Équipement) cachés (maquettes). Bouton 💬 Commentaire (barre du voyage) : mailto commentaires@caprouterv.com avec version, écran, type d’appareil, navigateur.
- v2.21 : ⧉ Enregistrer une copie range la copie 📱 dans Mes voyages sans l'ouvrir (addTrip('copy') n'active plus) ; le voyage ouvert reste ouvert.
- v2.22 : 3e couleur d'étoile favori « Nathalie » (color:'nath', .fav-ico.nath or brillant 38 px, zIndex 1200) ; lien #fav=…|nathalie.
- v2.23 : étoile « Nathalie » blanche (contour noir) au lieu d'or.
- v2.24 : Équipement, menu #rigType (equip.rigType '5w' / 'A' / 'C') : [data-rig="5w"] Camion + Caravane, [data-rig="mh"] Autocaravane (mh*) + véhicule remorqué (tow*) dans Ensemble ; Énergie et Ensemble communs (renderRigType).
- v2.25 : changer #rigType vide toute la fiche Équipement (equip = { rigType }), confirm si des cases sont remplies ; Annuler remet l'ancien type.
- v2.26 : #rigType commence vide (option « — Choisissez le type d’équipement — », #rigMine caché, note #rigPick). Plus de pré-remplissage perso ; une fois (equip.clean26), retrait des valeurs identiques à l’ancien pré-remplissage (OLD_PREFILL) et du type si la fiche est vide.
- v2.27 : Équipement sans « Tout ouvrir / Tout fermer » (initSections(id, { bar: false })) ; Paramètres les gardent.
- v2.28 : #rigType + Classe B (fourgonnette aménagée) : mêmes cases que A / C (data-rig="mh").
- v2.29 : adresse app.caprouterv.com (fichier CNAME). Données du navigateur par adresse : sur la nouvelle adresse, se reconnecter (resynchro) ; clé ORS, équipement, iOverlander à refaire. Supabase : Site URL et Redirect URLs à app.caprouterv.com.
- v2.30 : Mon compte : boutons 👁 (data-eye) pour afficher le mot de passe ; #syncMsg en .acctMsg coloré (✖ rouge .err, ✔ vert .ok, MutationObserver) et défilé à l’écran ; message « incorrect » renvoie à 👁 et à 🔑 Mot de passe oublié.
- v2.31 : retour d’un lien « Sign in » réussi (authBack.ok) → fenêtre #passDlg « Choisissez votre mot de passe » (👁, Enregistrer / Plus tard, Échap bloqué) ; sync.js holdSync(true) met la synchro en attente (statut hold « ☁ En attente ») jusqu’à Enregistrer ou Plus tard.
- v2.32 : champs de mot de passe (#syncPass, #syncNewPass, #passDlgPass) min 18ch, 16 px.
- v2.33 : premiers-pas.html, étape 4 : choisir le type de VR dans Équipement.
- v2.34 : inscriptions sur invitation (Supabase « Allow new users to sign up » décoché) : message rouge clair si quelqu’un tente de créer un compte ou entre un courriel sans compte. Inviter : Authentication › Users › Invite user.
- v2.35 : premiers-pas étape 2 = activer le compte par le courriel d’invitation (« Accept the invite »).
- v2.36 : inscriptions ROUVERTES pour le pilote (décision de l’auteur : tester « Créer mon compte » ; surveiller Authentication › Users chaque semaine). Étape 2 revenue à « Créer mon compte » + astuce pour les invités. Refermer avant/au lancement si voulu (le message rouge v2.34 reste prêt).
- v2.37 : premiers-pas étape 1 : note Mac (Chrome/Edge conseillés ; Safari : Fichier › Ajouter au Dock, sinon effacement possible après ~7 jours).
- v2.38 : Importer un itinéraire demande confirmation et garde d’abord une copie 📱 « Avant import du … » du voyage ouvert (l’utilisateur avait perdu des choix de rechange). Messages de 💾 Données en couleur.
- v2.39 : Importer FUSIONNE (store.js importTrip) : étapes du fichier, mais sur les étapes communes (même id, sinon même nom) on garde les choix de rechange de l’utilisateur (réunis), les champs extra absents du fichier, et sa note si elle diffère (ajoutée sous « Votre note d’avant l’import »). Étapes absentes du fichier : non remises, nommées dans le message. Copie « Avant import » gardée aussi.
- v2.40 : trajet poids lourd ORS avec restrictions.hazmat=true (propane) : évite les routes OSM hazmat=no (tunnel L.-H.-La Fontaine, etc.). Clé de cache ORS « |hz » → tronçons ORS recalculés une fois. OSRM (sans clé) ne sait pas l’éviter.
- v2.41 : hazmat seul ne suffisait pas (OSM marque une partie du tunnel La Fontaine seulement) → routing.js PROPANE_ZONES envoyées en avoid_polygons ORS (La Fontaine, Ville-Marie/Viger) ; cache « |hz2 ». Ajouter d’autres tunnels (US) au besoin.
- v2.42 : avoid_polygons abandonné (ORS refuse les tronçons longs avec zones → repli OSRM par le tunnel). Maintenant : si le tracé ORS hgv traverse une PROPANE_ZONE, recalcul avec un point de passage (A-30, 45.35,-73.73). Cache « |hz3 » (ORS et OSRM : OSRM contourne aussi).
- v2.43 : sw.js install avec Request(u, {cache:'reload'}) : une nouvelle version ne garde plus un ancien JS du cache HTTP (GitHub Pages max-age=600) — cause du « v2.42 affiché mais passe encore par le tunnel ».
- v2.44 : nuits d’une étape jusqu’à 365 (au lieu de 30 : la case ramenait 77 nuits d’Imperial Dam à 30).
- v2.45 : Gabarit retiré de ⚙ Paramètres → Équipement › Ensemble « 🚛 Dimensions pour le trajet » (mêmes ids heightFt… et settings.vehicle). Bouton 🧮 Calculer à partir de ma fiche (parseLen/parseLb ; 5w : rvLength + 20 pi, PNBV + truckWeight ; mh : + towLength + 4 pi, mhWeight + towWeight ; largeur 8'6" par défaut). Nouvelles cases truckWeight, towLength ; totLength/totHeight/totWeight retirées. Changer de type vide aussi les dimensions (sauf au 1er choix). Fiche + dimensions synchronisées dans user_metadata.rig {at, equip, vehicle} (sync.js syncRig ; localStorage capouest.rig.at ; événement « capouest-rig »). Clé ORS non synchronisée.
- v2.46 : boîte « Paramètres du RV / VR » retirée de ⚙ Paramètres → Équipement « 📅 Pour les réservations » (id resvBox ; électricité, branchements, personnes, animaux, véhicules, extensions, pull-through, note). Type et longueurs tirés de la fiche (resvP() : 5w→fifth, B→van, A/C→motor ; longueur du VR ; longueur totale = dimensions 🚛). settings.resv ajouté à la synchro user_metadata.rig.
- v2.47 : section #routeBox de ⚙ Paramètres renommée « 🔑 Clé d’enregistrement » + explication (ponts bas, poids/longueur/largeur, tunnels propane, péages ; automatique ; pentes raides NON évitées : ORS ne les connaît pas). Guide, premiers pas et message des péages mis à jour.
- v2.48 : titre renommé « 🔑 Clé route poids lourd » (choix de l’utilisateur).
