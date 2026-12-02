# Lot fix/complements-adresse — filtre des noms de personne dans les compléments d'adresse

Branche `fix/complements-adresse` (depuis `main`). Traite le constat ouvert « Compléments d'adresse, filtre heuristique » du suivi de
[recommandations-2026-12-01](../recommandations-2026-12-01.md) (A4, #19, #24 ; historique dans [fix-site-ux-legal](fix-site-ux-legal.md)
et [suivi-ux](suivi-ux.md)).

## Ce qui change

Le filtre ne juge plus la valeur entière (« nom propre seul ? ») mais **chaque mot** (`rulesComplNettoye`, `js/rules.js`) ; les
noms de personne sont retirés et le reste de la valeur est recomposé. Les règles précédentes restent appliquées d'abord sur la
valeur brute (valeurs vides, références de dossier, civilités et formes sociales : valeur entière écartée).

| Règle | Exemples | Résultat |
|---|---|---|
| Mot inconnu (ni chiffre, ni mot d'adresse, ni mot de lieu, ni nom de résidence connu, ni mot courant, ni article) = nom de personne, retiré **quelle que soit la casse** | « dupont jean », « Jean Martin » | masqué |
| Particule ou article (le, la, les, l', de, d', du, des, aux, et, van, von, der, da, di, del, dos, das, mac, mc, ben) suivi d'un mot inconnu : retiré avec lui, y compris après un nom de lieu | « Le Gall », « De Souza », « Van Damme », « Van der Berg », « Du Pont », « D'Amico », « L'Hermite », « Les Dubois », « Les Tilleuls Le Gall » → « Les Tilleuls » | masqué |
| Particule ou article suivi d'un mot connu : gardé | « Le Clos », « La Roseraie », « L'Orangerie », « Les Tilleuls », « Fond de cour », « Porte de gauche » | gardé |
| Nom accolé à une indication : nom retiré, indication gardée | « Appt 12 Martin » → « Appt 12 », « Bat A - Esc 2 - M DUPONT » → « Bat A - Esc 2 », « Etage 2 ; Porte 3 (Dupont) » → « Etage 2 ; Porte 3 » | nettoyé |
| Mot d'adresse resté seul après retrait (« Apt », « Porte », « Lot », « N° ») : écarté (aussi en saisie brute) | « Apt Dupont » | masqué |
| Après retrait, plus aucun mot d'adresse ni de lieu (seulement chiffres, lettres, articles) : valeur entière écartée (souvent une référence), sauf indication chiffrée (« T3 », « 2ème ») | « DUPONT 080125 », « Martin 3 » ; « T3 Dupont » → « T3 » | masqué |
| Lettre seule voisine d'un nom retiré (initiale, élision) : retirée aussi, sauf désignation sans point après un mot d'adresse, un numéro ou une autre désignation | « J. Dupont », « O'Neil », « M DUPONT », « DUPONT J. » ; « Bat B Martin » → « Bat B », « Apt 12 B Dupont » → « Apt 12 B » | — |
| Marqueur de lieu (résidence, domaine, clos, parc, hameau, cité, hauts, jardins, lotissement, rue, avenue, allée, place…) : zone de 5 mots au plus (jusqu'à une ponctuation, un chiffre ou un mot d'adresse, non réarmée) ; un mot inconnu y est gardé juste après le marqueur, une liaison ou un autre inconnu gardé, et ferme la zone après un mot connu | « Résidence Jean Moulin », « 3 rue Victor Hugo », « Rue de la République » gardés ; « Résidence Le Parc Dupont » → « Résidence Le Parc » | gardé / nettoyé |
| Dictionnaire de noms de résidence d'un seul mot (≈ 130 : arbres, fleurs, vues, lieux-dits), choisis hors noms de famille courants | « Bellevue », « Belvédère », « Beauséjour », « Les Acacias », « Le Panorama » | gardé |
| Mots courants (individuelle, intérieure, standing, service, fonction, ville, bonne, toits, aménagée, ascenseur, nombres en lettres…) : gardés mais ne suffisent pas à garder une valeur dont un nom a été retiré | « Maison individuelle », « Cour intérieure côté rue » | gardé |

`rulesNomPropreSeul(t)` reste exporté : vrai quand le filtre retire toute la valeur.

## Décisions

- **Pas de dictionnaire de prénoms** : les mots inconnus sont déjà masqués par défaut, quelle que soit la casse ; un prénom n'apporterait
  rien hors d'un nom de lieu, et dans un nom de lieu il ne discrimine pas (« Résidence Jean Moulin », « Rue Victor Hugo » sont légitimes).
- **En cas de doute, masquer** : un mot descriptif absent des listes est retiré comme un nom (« Apt 3 ensoleillé » → « Apt 3 »). Les listes de mots courants s'enrichiront au fil des cas relevés.
- **« Belvédère »** était masqué (pas de dictionnaire) ; il est désormais gardé comme nom de résidence connu (test mis à jour).
- Les noms de lieu après un marqueur sont gardés même s'ils contiennent un nom de personne : un nom de résidence ou de voie n'est pas une
  donnée personnelle de l'occupant.

## Cas encore non couverts (limites assumées)

- Nom de famille qui est aussi un mot connu : « Le Bois », « Du Bois », « La Tour », « Du Val », « Le Grand » sont gardés.
- Nom juste après un marqueur ou une liaison dans une zone de lieu : « Le Clos Dupont », « Domaine Martin », « Parc Dupont Apt 3 »,
  « Résidence Les Tilleuls de Martin » sont gardés (indiscernables de « Résidence Jean Moulin », « Rue de la République »).
- Lettre de désignation non découpée : « R+1 Dupont » → "" (le « R » n'est pas reconnu comme indication ; perte, pas de fuite).
- Recomposition : quand un nom est retiré entre deux mots gardés, la ponctuation est simplifiée (« Bat A ; Dupont ; Esc 2 » →
  « Bat A; Esc 2 »), les parenthèses déséquilibrées sont retirées.
- Nom de famille présent dans les listes de mots d'adresse ou courants (« Garage », « Ferme », « Chalet », « Cave », « Est ») : gardé.
- Désignation suivie d'un point puis d'un nom : « Bat B. Martin » → « Bat » (la lettre est prise pour une initiale).
- Mot descriptif inconnu retiré à tort (« Apt 3 ensoleillé » → « Apt 3 ») : perte d'information, pas de fuite.

## Revue indépendante (agent distinct, lecture seule)

Aucun BLOQUANT ; aucune régression de confidentialité (≈ 250 entrées comparées avec l'ancien code). Corrigés : M1 (liaison après un
nom de lieu : « Les Tilleuls Le Gall »), M2 (heuristique du pluriel retirée : « Les Dubois », « Les Thomas » masqués), M3 (zone non
réarmée, fermée après un mot connu), M4 (règle du marqueur final retirée : « DUPONT Résidence » → « Résidence », écarté), M5 (mots
courants et noms de résidence ajoutés : « Escalier de service », « Chambre de bonne », « Le Lac », « La Plage »…), m1 (initiale après
le nom), m2 (désignation après un numéro ou collée par un trait d'union), m3 (« T3 », « 2ème » gardés), n2 (recomposition linéaire).
Non corrigés : M3 en partie (voir limites), n1 (ponctuation simplifiée), n3 (idéogramme seul gardé comme lettre), n4
(`rulesNomPropreSeul` vrai pour `NaN` ou un objet, fonction utilisée seulement par les tests), n5 (particule en fin de valeur gardée
quand rien n'est retiré : « Apt 4 Le »).

## Tests

- `tests/suivi-ux.test.js` : test « non-régression de la revue » (23 valeurs nettoyées ou masquées, 17 gardées) et test « filtre mot à mot » (27 noms masqués dans le logement et la résidence, 14 valeurs nettoyées,
  27 indications et 14 noms de résidence gardés, bâtiment, mots d'adresse seuls, `rulesNomPropreSeul`) ; le test précédent mis à jour
  (« Apt Dupont » désormais masqué, « Belvédère » gardé).
- `node scripts/extension/sync.js --check` : `js/rules.js` n'est pas copié dans l'extension ; copies à jour.
