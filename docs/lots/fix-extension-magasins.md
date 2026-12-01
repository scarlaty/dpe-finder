# Lot « fix/extension-magasins » — extension 0.10.0 (recommandations I3, I9, I8 textes, C1 code)

Branche `fix/extension-magasins`. Recommandations du 01/12/2026 (`docs/recommandations-2026-12-01.md`).

## I3 — écart nommé, dispersion, quartier IRIS

- Partout l'écart est nommé : « −12 % vs médiane commune » (badge, texte pour lecteur d'écran, infobulle, panneau) et la moitié
  centrale des ventes (25 % – 75 %) est rappelée avec la position (sous / dans / au-dessus). Le badge ne dit plus « sous le marché ».
- Quartier IRIS (panneau seulement) : **oui, par point**. Solution retenue : WFS de la Géoplateforme de l'IGN
  (`https://data.geopf.fr/wfs/ows`, couche `STATISTICALUNITS.IRIS:contours_iris`, la même que la construction des agrégats v3),
  filtre `CQL_FILTER=INTERSECTS(geometrie,POINT(lat lon))` (EPSG:4326, latitude d'abord — vérifié : l'ordre inverse ne renvoie rien),
  `propertyName=code_insee,code_iris,nom_iris,type_iris` (réponse sans géométrie, ≈ 300 octets), `count=2`.
  - Évaluation : service public sans clé, CORS ouvert (`access-control-allow-origin: *`, sans objet pour un service worker doté de
    l'autorisation d'hôte), Licence Ouverte 2.0 (contours IRIS de l'IGN), volume : une requête par annonce ouverte placée à la rue près
    dans une commune dont le fichier v3 a des quartiers, réponses gardées en mémoire une heure (clé = position arrondie).
  - API Carto « limites administratives » (`apicarto.ign.fr/api/limites-administratives`) : communes, départements, régions
    seulement, pas d'IRIS. Autres services (pyris, API INSEE) : non officiels ou avec jeton ; écartés.
  - Position envoyée **arrondie à 3 décimales (≈ 100 m)**, comme pour la recherche de la vente ; jamais la position précise.
    Conséquence assumée : près d'une limite, le quartier voisin peut être retenu (mention dans le panneau).
  - Fonction **facultative** (autorisation `https://data.geopf.fr/wfs/*`), proposée par un bouton du panneau.
  - Référence du quartier : `medNow` (médiane actualisée) ; `p25` / `p75` (période, prix à la date de la vente) ramenés au niveau
    actualisé par `medNow / med` (approximation documentée) ; sans `medNow`, prix non actualisés signalés. Au moins 5 ventes du type ;
    « référence fragile » sous 30. Ajustement DPE de la commune appliqué au quartier. Code IRIS d'une autre commune que l'annonce
    (position en limite) → repli commune. La commune reste affichée sous le quartier.
  - Badges : **non** (pas de position précise dans les listes, et une requête par carte ferait une rafale) ; toujours « vs médiane
    commune ».
- Lecture v2 et v3 : `mkExtrait` garde `iris` (réduit : code, nom, type, n / med / p25 / p75 / medNow par type) quand il existe ;
  version d'extrait `fx: 2` : un extrait en cache d'une version précédente (sans quartiers) est relu.

## I9 — autorisations

- `https://scarlaty.github.io/*` → `https://scarlaty.github.io/dpe-finder/*` (manifeste, menu, `bgAutorise`) ; CSP `connect-src` avec
  chemins (`https://scarlaty.github.io/dpe-finder/`, `https://data.geopf.fr/wfs/`). Les navigateurs ignorent le chemin d'une
  autorisation d'hôte : la CSP (qui s'applique au service worker) fait la restriction effective. `extLienAutorise` visait déjà
  `/dpe-finder/`.
- `optional_host_permissions` : `tabular-api.data.gouv.fr`, `loyerconforme.com` (Investir), `data.geopf.fr/wfs` (quartier),
  `apicarto.ign.fr`, `app.dvf.etalab.gouv.fr` (vente). Obligatoires : 3 portails, `geo.api.gouv.fr`, `scarlaty.github.io/dpe-finder`.
- Demande : `permissions.request` n'est pas disponible dans un script de contenu et exige un geste → rubrique « Fonctions
  facultatives » du menu (cases ; `request` appelé immédiatement dans le gestionnaire `click`, sans `await` avant ; décocher →
  `permissions.remove`). Le panneau (section Investir, quartier) a un bouton qui fait ouvrir par le service worker le menu dans un
  onglet (`popup.html?onglet=1&demande=investir|iris`), fonction mise en évidence. `permissions.onAdded` / `onRemoved` → message
  `autorisations` aux onglets des portails : le panneau se complète sans rechargement.
- Vérification : `bgFetchJson` refuse toute URL d'un hôte facultatif non accordé (`permissions.contains` avant chaque requête) ;
  `bgiTexte` (Investir) de même ; lot DVF : autorisation et case vérifiées avant le lot et avant chaque annonce.
- Recherche de la vente : **désactivée par défaut** (`prefs.dvf === true` exigé, y compris pour les installations 0.9.0 qui ne
  l'avaient jamais décochée) ; active = case cochée ET autorisation. Retrait des hôtes DVF (menu ou navigateur) → case décochée ; case
  restée cochée sans autorisation (menu fermé pendant la demande, refus) → remise à « désactivée » à l'ouverture suivante du menu.
- Mise à jour depuis une version < 0.10.0 : le navigateur conserverait les autorisations accordées quand ces hôtes étaient
  obligatoires ; `runtime.onInstalled` (`reason: "update"`) les retire (`permissions.remove`, sans geste), pour que chaque fonction
  facultative ne s'active que cochée. Case DVF : la préférence n'est écrite « activée » qu'une fois l'accès accordé.
- Firefox : `optional_host_permissions` pris en charge depuis Firefox 128 (données de compatibilité MDN) ; l'extension exige 140.
  `data_collection_permissions` inchangé (`websiteContent` : les fonctions facultatives envoient le même type de donnée).

## I8 — textes

`_locales/fr/messages.json` (nom « DPE Finder – analyse d'annonces immobilières », description = objectif unique, 130 caractères),
`extension.html` (objectif unique, phrase « lit la page que vous consultez ; aucune donnée envoyée au portail ni à un tiers autre que
les API publiques listées », marques citées sans logo ni affiliation, Nouveautés 0.10.0), `extension/README.md`, `PRIVACY.md`,
`confidentialite.html` (tableaux « toujours » / « seulement si vous activez »), menu (phrase d'objet). Nouveau `extension/STORE.md` :
fiche magasin (nom, descriptions courte et longue, catégories), justification de chaque autorisation, déclaration des données Chrome /
AMO, notes pour les relecteurs, captures à faire, plan de retrait, liste « avant le dépôt ». Exclu des paquets (`pack.js`).

## C1 — adaptateur dégradé (code)

- `extDegrade` (`content/lire.js`) : sur une page **chargée directement** (`inst.initial` : URL = URL du document), la source
  structurée attendue manque ou ne décrit pas l'annonce (Leboncoin `__NEXT_DATA__` → `props.pageProps.ad`, SeLoger
  `__UFRN_LIFECYCLE_SERVERREQUEST__`, PAP JSON-LD `Product`) et l'annonce est lue dans l'affichage / le texte. Après une navigation
  interne, des données intégrées périmées sont normales : pas de signal.
- Panneau : « Lecture partielle : le site a peut-être changé de format (données structurées « … » absentes | inattendues) ».
- Compteur local par portail (`lecturesPartielles` : n, date, 20 dernières clés pour ne compter une annonce qu'une fois), lu par le
  menu (« Lectures partielles … Compteur local, rien n'est envoyé »), effacé par « Tout effacer ». Jamais envoyé.

## Version

0.10.0 (manifeste, `extension.html` : version, liens, boutons, Nouveautés).

## Tests

- `node scripts/extension/sync.js --check` ; `node --test tests/*.test.js` (nouveaux : extrait v3 avec quartiers, verdict IRIS et
  replis, libellés, adaptateur dégradé, service worker : DVF désactivée par défaut, refus sans autorisation sans requête, retrait,
  requête IRIS arrondie et sans géométrie + cache, ouverture des réglages, compteur local).
- Essai Chromium (`scripts/extension/essai-navigateur.js`) : autorisations facultatives accordées d'avance dans la copie (Chromium
  automatisé ne valide pas la boîte de dialogue) ; quartier IRIS réel sur l'annonce PAP de Montreuil ; page Leboncoin sans
  `__NEXT_DATA__` ; 2e lancement avec le manifeste réel (installation neuve).

## Reste à faire (hors code)

- Essai réel sur de vraies pages, Chrome **et Firefox** (dont le flux `permissions.request` depuis le menu : sous Firefox le menu peut
  se fermer pendant la demande ; l'état est relu à l'ouverture suivante).
- Avis juridique (I8), comptes magasins, signature AMO et `updates.json` (I9), captures (STORE.md).
