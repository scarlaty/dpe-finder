# Suivi Investir et moteur de prix (constats ouverts du 01/12/2026)

Branche `fix/suivi-investir`. Ce lot traite les constats techniques ouverts de la section « Suivi » de
`docs/recommandations-2026-12-01.md` qui relèvent d'Investir, de la vue Passoires et du moteur de prix :
m3 et les NIT du moteur ([fix-moteur-prix.md](fix-moteur-prix.md)), m4, l'abattement minimal de 305 €, la source de la loi
n° 2026-1072 et les NIT d'Investir ([fix-investir-justesse.md](fix-investir-justesse.md)).

## m3 : décote de la vue Passoires sur le modèle v4

**Avant.** `pasContext` (js/passoires.js) appliquait au prix de référence le rapport brut des médianes F–G / D–E de la commune.
Lille, appartements : 3 370 / 3 509 €/m², soit ≈ −4 %, alors que la fiche d'un bien F applique −7 %.

**Après.** Même calcul que la fiche et Estimer : `estAjustementDpe("F", estGroupesCommune(data, type), …, "c")`.
- Décote = écart du groupe F–G à l'ensemble des ventes rattachées à un DPE, à surface et quartier IRIS comparables :
  `ratio = exp(γ_FG − p_AC γ_AC − p_FG γ_FG)`. Lille : **−7,0 %**, identique à la fiche (test chiffré sur le modèle publié).
- Mêmes garde-fous que la fiche : 20 ventes et 10 adresses par groupe, significativité à 95 %, signe, prix actualisés.
  Si la fiche refuse l'ajustement, Passoires n'applique pas de décote et affiche le motif de la fiche.
- « Écart de valeur brut avec D–E » = valeur au niveau D–E du modèle − valeur avec décote, avec
  `ratioDE` = ratio que la fiche applique à un bien D ou E (≈ −2 % de l'ensemble à Lille), 1 si elle n'ajuste pas.
  Lille, 13,8 m² : 51 667 € (référence), 48 041 € (avec décote), écart 2 617 €.
- Réserve « Corrélation observée, pas un effet causal » affichée.

**Repli explicite (données antérieures au format v4, sans `modele`).** Rapport brut des médianes, comme avant, libellé
« repli, données de la commune à régénérer au format v4 … non corrigé de la surface ni du quartier ; la fiche n'applique pas
d'ajustement depuis la commune tant que ces données ne sont pas régénérées ». Écart avec D–E : `ratioDE = 1` (comportement
antérieur).

## m4 : recettes de location meublée charges comprises

**Sources primaires (consultées le 01/12/2026).**
- impots.gouv.fr, « Dois-je déclarer les loyers de ma location meublée en incluant les charges ? » (publié le 07/09/2016,
  modifié le 08/07/2026) : en micro-BIC, « indiquez dans votre déclaration la somme totale que vous avez perçue : le loyer et les
  charges locatives éventuelles » ; au réel, « vous devez également déclarer la totalité des sommes perçues (loyers, charges
  comprises) », les charges réellement supportées étant déduites.
- BOFiP, BOI-BIC-CHAMP-40-10-20260415, § 110 (seuil LMP) : les recettes « s'entendent du total des loyers acquis, le cas
  échéant charges comprises, au sens du 2 bis de l'article 38 du CGI ».

**Correction (`invRegimes`, js/investir.js).** Pour les deux régimes meublés, les charges récupérables remboursées par le
locataire (hors mois vacants) s'ajoutent aux recettes ; au réel, elles s'ajoutent aussi aux charges déduites, d'où un résultat
LMNP inchangé. En micro-BIC, l'abattement de 50 % et le plafond de 83 600 € portent sur ce total. Location nue : inchangée (les
charges récupérables ne sont pas des revenus fonciers). Cash-flow et rendement net-net : inchangés (seul l'impôt bouge).
Exemple de Lille (653 € hors charges, charges récupérables 636 €/an, vacance 1 mois, TMI 30 %) : **+142 € d'impôt par an** en
micro-BIC. La source impots.gouv.fr est ajoutée à `INV_FISCAL.source` et une phrase l'explique sous le tableau des régimes.

L'extension ne calcule pas l'impôt (cash-flow avant impôt) : `extension/core/renta.js` n'est pas concerné.

**Limite.** Si les charges ne sont pas saisies, le montant des charges récupérables est inconnu : loyer charges comprises
(approximation déjà signalée) ou, avec le plafond de l'encadrement, recettes meublées un peu sous-estimées.

## Abattement minimal de 305 € et loi n° 2026-1072

- **305 €** : confirmé sur Légifrance, article 50-0 du CGI, version en vigueur depuis le 01/07/2026 (décret n° 2026-562 du
  29/06/2026, art. 2) : « Ces abattements ne peuvent être inférieurs à 305 € »
  (<https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000054373853>, relu le 01/12/2026). Ajouté à `INV_FISCAL.source`.
- **Loi n° 2026-1072 du 21/11/2026** : JORF n° 0273 du 22/11/2026, texte 1, NOR VLOX2535066L,
  <https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000055119241> ; article 1er : « huit » remplacé par « dix » au I de l'article
  140 de la loi ELAN. `ENC_STATUT.source` pointe désormais sur Légifrance (au lieu de la copie Dalloz) ; libellé du lien
  « Journal officiel sur Légifrance ». `verifie_le` inchangé (01/12/2026).

## Petits défauts d'Investir

| Constat | Décision |
|---|---|
| n3 : bouton « Réessayer » en bas du bloc | **Corrigé** : placé dans le paragraphe du message d'erreur du repère (`.inv-repere-msg`). |
| n5 : ordre de repli d'`invRepereDvf` (médiane récente non actualisée avant la médiane actualisée de toute la période) | **Non modifié, justifié.** `recent.medNow` n'est nul alors que `recent.med` existe que si moins de 5 ventes récentes ont un trimestre couvert par l'indice (indice indisponible : `tout.medNow` est alors nul aussi ; ou ventes postérieures au dernier trimestre de l'indice, donc déjà au prix courant). La médiane récente à la date reste alors plus proche du prix actuel qu'une médiane de 5 ans actualisée ; la nature du repère est affichée. Même ordre que `pasRefPrice` (Passoires). |
| n6 : extension sans loyer d'annonce : pas de « plafond seul » | **Corrigé** : `rtCalcul` laisse `invCalcul` retenir le plafond seul (source `plafond-seul`), comme le site ; libellé dédié dans le panneau (« loyer maximal légal, pas un loyer de marché ») ; rien si l'encadrement est ignoré. Test de parité avec le site. |
| Fiche : fourchette de l'encadrement sur toutes les époques | **Corrigé** : `encCalculLarge` accepte `epoquesPossibles` ; la fiche (période ADEME « 1989-2000 » à Lille) borne la fourchette aux époques « 1971-1990 ou après 1990 » au lieu des quatre époques. Investir (pas de date de construction) et l'extension (année de l'annonce) sont inchangés. |

## Petits défauts du moteur de prix

| Constat | Décision |
|---|---|
| n7 : réponse WFS IRIS vide mise en cache 30 jours | **Corrigé** : option `ttlSelon` de `cacheFetchText` (js/cache.js) ; une réponse qui ne contient pas exactement un IRIS est gardée un jour (`VD_IRIS_TTL_VIDE`). L'extension garde ses réponses en mémoire une heure au plus : inchangée. |
| n5 : région « Prix du quartier et de la commune » vide sans données | **Corrigé** : sections `#mkReperes` et `#estReperes` créées `hidden`, affichées seulement avec un contenu (`verdictReperes`). L'annonce « Recherche du quartier IRIS du bien… » (`role="status"`) est conservée : elle est brève et remplacée au résultat. |
| n3 partiel : vente atypique hors des 40 lignes non recochable | **Corrigé** : `estLignesAffichees` ajoute au tableau d'Estimer les ventes atypiques de rang > 40 (Lille 500 m : 40 + 20 lignes, 20 au plus) ; compteur du tableau et aide mis à jour. |
| « Écartée » ne distingue pas décochée / atypique | **Corrigé** : `estMotifEcart` ; colonne « Part du poids » et infobulle de la carte : « décochée » ou « écartée (atypique) ». Le CSV le distinguait déjà. |
| n2 : constante non comptée dans la correction de petit échantillon en zone unique | **Non modifié, justifié.** Les adresses (grappes) sont emboîtées dans les zones : la convention usuelle (CR1 avec effets fixes absorbés emboîtés dans les grappes) ne compte pas les effets absorbés, la zone unique en étant un cas particulier. Écart ≤ 3 % sur l'erreur type à 20 ventes par groupe ; le modifier changerait les modèles publiés. |
| n4 : modèle publié même inutilisable ; `bS`, `nZones` non lus | **Non modifié, justifié.** Un modèle sans coefficient identifié est refusé explicitement par `estAjustementDpe` (« coefficient manquant ») ; le retirer ferait retomber Passoires sur les médianes brutes. `bS`, `nZones`, `nAdresses`, `nExclus` sont des diagnostics publiés (format v4, FORMAT.md), sans usage d'affichage pour l'instant. |
| Parts de composition prises sur la source, pas sur les comparables | Non traité (limite documentée et affichée dans la méthode d'Estimer). |

## Revue adversariale (agent distinct, lecture seule)

Formules fiscales, algèbre de la décote (ratio × exp(−γ_FG)), cohérence avec la fiche, échappement, cache et encadrement jugés
justes ; sources impots.gouv.fr et Légifrance relues par le relecteur. Verdict initial : à corriger avant fusion.

Corrigé :
- **M1 (MAJEUR)** : l'extension retenait le plafond seul pendant le chargement des loyers ou après leur échec (motif affiché
  faux). `rtCalcul` exige désormais `sansLoyer` (loyers de la commune chargés sans erreur et sans ligne exploitable), comme le
  site ; test des états chargement / erreur.
- **m1** : l'écart avec D–E ne se lisait pas sur la ligne (référence − valeur décotée) quand la fiche n'ajuste pas un bien D.
  Niveau D–E = ratio que la fiche applique à un bien D ou E (`estAjustementDpe("D")`), 1 s'il n'est pas significatif ; texte
  explicite ; test « maison » (D non significatif : écart = référence − valeur décotée).
- **m2** : montant des charges récupérables ajoutées aux recettes meublées affiché mois vacants exclus ; « assiette de l'impôt
  en location nue ».
- **m3** : au plus 20 ventes atypiques lointaines ajoutées au tableau d'Estimer (`EST_ATYP_LIGNES_MAX`).
- **m4, n1, n2, n4** : « même ajustement que la fiche lorsqu'elle s'appuie sur les agrégats de la commune » ; typologie du
  modèle dans « pas de décote » ; « niveau D–E du modèle » ; mention du plafond seul dans `RT_MENTIONS`.

Non corrigé (signalé) :
- **n3** : dans l'extension, une année d'annonce située sur deux époques de l'arrêté donne la fourchette de toutes les époques
  (et non des deux possibles, comme la fiche du site) : moins serré, pas faux.
- Contre-vérification (verdict : fusionnable) : quand la fiche n'ajuste pas un bien D (Lille maisons), la note de Passoires cite l'écart F–G / D–E du modèle (19,3 %) alors que l'écart appliqué est celui de F à l'ensemble (18,3 %) ; nuancé par le libellé, NIT laissé.
- Le lien de la fiche vers Investir ne transmet pas les époques possibles : Investir reprend la fourchette de toutes les
  époques (bas de la fourchette, prudent).

## Essais

- `node --test tests/*.test.js` : 663 tests, tout vert ; `node scripts/extension/sync.js --check` : à jour.
- Navigateur (serveur local, Chromium, agrégats v4 de Lille reconstruits localement) : vue Commune de Lille, Passoires
  (décote −7 %, écart avec D–E, réserve) ; Investir Lille meublé avec charges (note micro-BIC, sources Légifrance) ; fiche
  2659E2932282O (onglet Marché : décote F −7 %, repères visibles) ; fiche 2659E0044677V (Lille, « 1989-2000 » : plafond
  398 € à 430 € « selon l'époque », époques « 1971-1990 ou après 1990 ») ; Estimer Lille 500 m (60 lignes, dont 20 des 24 atypiques
  lointaines, « écartée (atypique) ») ; console sans erreur ni violation CSP.
- Extension (`scripts/extension/essai-navigateur.js`) : 75 vérifications, 0 échec.

## Texte à reporter (autres agents : README, ROADMAP, recommandations)

**docs/recommandations-2026-12-01.md, section « Suivi », tableau « Constats techniques ouverts »** : retirer les lignes m4,
« Abattement minimal… JORFTEXT », « NIT Investir », m3 et « NIT moteur » ; ajouter :

| Constat | Origine | Correction envisagée |
|---|---|---|
| Restent ouverts après le lot « suivi Investir » : n5 Investir (ordre de repli d'`invRepereDvf`, justifié) ; n2 (constante en zone unique, justifié) ; n4 (modèle publié même inutilisable, diagnostics `bS`/`nZones` non lus) ; parts de composition prises sur la source ; recettes meublées sous-estimées quand les charges ne sont pas saisies | #16, #20, suivi | Voir docs/lots/suivi-investir.md |

et, dans le paragraphe d'introduction de la section, ajouter le lien « `[suivi Investir](lots/suivi-investir.md)` ».

**ROADMAP.md** (journal des lots) : « Suivi Investir et moteur de prix (01/12/2026) : Passoires sur le modèle v4 de la valeur
verte (Lille −7 % comme la fiche, repli explicite sur les médianes pour les données antérieures au format v4) ; recettes meublées
déclarées charges comprises (micro-BIC, LMNP réel ; impots.gouv.fr et BOI-BIC-CHAMP-40-10) ; abattement minimal de 305 € et loi
n° 2026-1072 relus sur Légifrance ; plafond seul dans l'extension ; fourchette de la fiche bornée aux époques du DPE ; réponse
IRIS vide gardée un jour ; ventes atypiques lointaines recochables dans Estimer. »

**README.md** (section Investir / fiscalité) : « En location meublée (micro-BIC et réel), les recettes comprennent les charges
récupérables remboursées par le locataire (impots.gouv.fr ; BOFiP BOI-BIC-CHAMP-40-10, § 110) : l'abattement de 50 % du
micro-BIC porte sur ce total. » ; (section Commune / Passoires) : « La décote passoire est celle que la fiche applique à un
bien F ou G (modèle à surface et quartier IRIS comparables, format v4 des données) ; avec des données plus anciennes, rapport
brut des médianes, signalé comme repli. »
