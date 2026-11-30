#!/usr/bin/env bash
# Accès à la release GitHub « donnees-communes », avec distinction nette entre « n'existe pas » et « erreur ».
#   archive.sh liste                  noms des assets, un par ligne (rien si release absente)
#   archive.sh derniere               nom de l'archive communes-AAAAMMJJ-HHMM.tar.gz la plus récente (vide si aucune)
#   archive.sh telecharger <dossier>  télécharge la dernière archive vers <dossier>/communes.tar.gz
#   archive.sh meta <dossier>         télécharge l'asset meta.json vers <dossier>/meta.json
# Codes de sortie : 0 ok ; 3 release ou asset inexistant (seul cas toléré par les appelants) ; 1 erreur (réseau, API…).
# Variables : GH_TOKEN, GITHUB_REPOSITORY.
set -u
TAG="${TAG:-donnees-communes}"
MOTIF='^communes-[0-9]{8}-[0-9]{4}\.tar\.gz$'

liste() {
  local essai err out rc
  err=$(mktemp)
  for essai in 1 2 3; do
    out=$(gh api "repos/${GITHUB_REPOSITORY}/releases/tags/${TAG}" --jq '.assets[].name' 2>"$err"); rc=$?
    if [ $rc -eq 0 ]; then rm -f "$err"; [ -n "$out" ] && printf '%s\n' "$out"; return 0; fi
    if grep -q "HTTP 404" "$err"; then rm -f "$err"; return 3; fi
    echo "gh api : $(cat "$err") (essai $essai/3)" >&2
    sleep $((essai * 10))
  done
  rm -f "$err"; return 1
}

derniere() {
  local noms rc
  noms=$(liste); rc=$?
  [ $rc -ne 0 ] && return $rc
  printf '%s\n' "$noms" | grep -E "$MOTIF" | sort | tail -n 1
  return 0
}

telecharger_asset() { # nom, dossier, nom local
  local essai
  mkdir -p "$2"
  for essai in 1 2 3; do
    if gh release download "$TAG" -p "$1" -D "$2" --clobber; then
      [ "$1" != "$3" ] && mv "$2/$1" "$2/$3"
      return 0
    fi
    echo "téléchargement de $1 en échec (essai $essai/3)" >&2
    sleep $((essai * 10))
  done
  return 1
}

cmd="${1:-}"
case "$cmd" in
  liste) liste ;;
  derniere) derniere ;;
  telecharger)
    nom=$(derniere); rc=$?
    [ $rc -ne 0 ] && exit $rc
    [ -z "$nom" ] && exit 3
    telecharger_asset "$nom" "$2" communes.tar.gz ;;
  meta)
    noms=$(liste); rc=$?
    [ $rc -ne 0 ] && exit $rc
    printf '%s\n' "$noms" | grep -qx 'meta.json' || exit 3
    telecharger_asset meta.json "$2" meta.json ;;
  *) echo "usage : archive.sh liste|derniere|telecharger <dossier>|meta <dossier>" >&2; exit 2 ;;
esac
