#!/usr/bin/env bash
# Mettre l'ERP en ligne sans déranger ceux qui s'en servent.
#
#   ~/bin/deployer-cockpit.sh             met en ligne origin/main
#   ~/bin/deployer-cockpit.sh --annuler   remet la version d'avant
#
# On compilait dans ~/cockpit, le dossier que l'ERP était en train de lire : le
# 2026-12-29, 523 erreurs en une minute pour quelqu'un qui travaillait. Ici tout
# se prépare dans ~/cockpit-atelier ; la version en ligne n'est touchée qu'au
# moment de l'échange, une fois la nouvelle compilée ET essayée.
#
# Ce fichier est la source ; la copie qu'on lance est dans ~/bin, pour qu'une
# mise à jour du dépôt ne la change pas pendant qu'elle tourne.
set -euo pipefail
export PATH=/opt/alt/alt-nodejs20/root/usr/bin:$PATH

LIVE="$HOME/cockpit"
ATELIER="$HOME/cockpit-atelier"
SITE="https://www.erp.god-info.com"
PORT_ESSAI=3599
JOURNAL="$HOME/build-cockpit.log"

dire() { echo "[$(date +%H:%M:%S)] $*"; }
arret() { dire "ARRÊT : $*"; exit 1; }

exec 9>"$HOME/.deployer-cockpit.lock"
flock -n 9 || arret "une mise en ligne est déjà en cours."

# Un courriel de masse part par lots, chaque minute : on ne coupe pas ça.
campagne_en_cours() { ! tail -1 "$HOME/cron-diffusion.etat" | grep -q '"campagnes":0'; }

redemarrer() {
  touch "$LIVE/tmp/restart.txt"
  for _ in $(seq 30); do
    [ "$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' "$SITE/login")" = 200 ] && return 0
    sleep 1
  done
  return 1
}

# Remet la version d'avant, s'il y en a une.
revenir() {
  [ -f "$LIVE/.next-precedent/BUILD_ID" ] || arret "aucune version précédente à remettre."
  rm -rf "$LIVE/.next-retiree"
  [ -d "$ATELIER/prisma-precedent" ] && rsync -a --delete "$ATELIER/prisma-precedent/" "$LIVE/node_modules/.prisma/"
  mv "$LIVE/.next" "$LIVE/.next-retiree"
  mv "$LIVE/.next-precedent" "$LIVE/.next"
  redemarrer || arret "la version d'avant ne répond pas non plus."
  dire "Version d'avant remise ($(cat "$LIVE/.next/BUILD_ID")). Celle retirée est dans .next-retiree."
}

if [ "${1:-}" = "--annuler" ]; then
  revenir
  exit 0
fi

campagne_en_cours && arret "une campagne est en train de partir."

# ── 1. Préparer l'atelier ─────────────────────────────────────────────────
[ -z "$(git -C "$LIVE" status --porcelain -uno)" ] || arret "des fichiers ont été modifiés à la main dans $LIVE."
git -C "$LIVE" fetch -q origin main
CIBLE="$(git -C "$LIVE" rev-parse origin/main)"
AVANT="$(git -C "$LIVE" rev-parse HEAD)"
git -C "$LIVE" merge-base --is-ancestor "$AVANT" "$CIBLE" || arret "origin/main ne suit pas la version en ligne."
dire "En ligne : ${AVANT:0:7}  →  à mettre : ${CIBLE:0:7}"

[ -d "$ATELIER/.git" ] || git clone -q --no-hardlinks "$LIVE" "$ATELIER"
git -C "$ATELIER" fetch -q "$LIVE" "$CIBLE"
git -C "$ATELIER" checkout -q --force --detach "$CIBLE"
cd "$ATELIER"
ln -sfn "$LIVE/.env" .env

# Une migration se joue à la main, avant : le nouveau code ne doit jamais
# chercher une colonne qui n'existe pas encore.
NOUVELLES="$(git diff --name-only --diff-filter=A "$AVANT" "$CIBLE" -- prisma/migrations | grep -oE '[0-9]{14}_[^/]+' | sort -u | paste -sd, - || true)"

rsync -a --delete "$LIVE/node_modules/" node_modules/
DEPENDANCES=non
if ! git diff --quiet "$AVANT" "$CIBLE" -- package.json package-lock.json; then
  DEPENDANCES=oui
  dire "Dépendances changées : installation dans l'atelier."
  npm install --include=dev --no-save --no-audit --no-fund > "$JOURNAL" 2>&1 || arret "npm install a échoué ($JOURNAL)."
fi
npx prisma generate > "$JOURNAL" 2>&1 || arret "prisma generate a échoué ($JOURNAL)."

if [ -n "$NOUVELLES" ]; then
  NOUVELLES="$NOUVELLES" node --env-file=.env -e '
    const { PrismaClient } = require("@prisma/client");
    const p = new PrismaClient();
    (async () => {
      const faites = await p.$queryRawUnsafe("SELECT migration_name n FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL");
      const noms = new Set(faites.map((f) => f.n));
      const manquent = process.env.NOUVELLES.split(",").filter((n) => !noms.has(n));
      await p.$disconnect();
      if (manquent.length) { console.log("Migrations à appliquer d abord : " + manquent.join(", ")); process.exit(1); }
    })().catch((e) => { console.log(e.message); process.exit(1); });
  ' || arret "la base n'est pas prête."
fi

# ── 2. Compiler et essayer, à côté ────────────────────────────────────────
rm -rf .next
mkdir .next
# Le cache garde aussi la clé des actions : un onglet ouvert continue de marcher.
[ -d "$LIVE/.next/cache" ] && cp -a "$LIVE/.next/cache" .next/cache
dire "Compilation dans l'atelier…"
npm run build > "$JOURNAL" 2>&1 || { tail -30 "$JOURNAL"; arret "la compilation a échoué ; rien n'a changé en ligne."; }

AUTH_TRUST_HOST=true node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$PORT_ESSAI" > "$ATELIER/essai.log" 2>&1 9>&- &
ESSAI=$!
trap 'kill $ESSAI 2>/dev/null || true' EXIT
CODE=000
for _ in $(seq 30); do
  CODE="$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "http://127.0.0.1:$PORT_ESSAI/login" || true)"
  [ "$CODE" = 200 ] && break
  sleep 1
done
GARDE="$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "http://127.0.0.1:$PORT_ESSAI/dashboard" || true)"
kill $ESSAI 2>/dev/null || true
wait $ESSAI 2>/dev/null || true
trap - EXIT
[ "$CODE" = 200 ] && [ "$GARDE" = 307 ] || { tail -20 "$ATELIER/essai.log"; arret "l'essai a échoué (login $CODE, dashboard $GARDE) ; rien n'a changé en ligne."; }
dire "Compilée et essayée."

# ── 3. Échanger ───────────────────────────────────────────────────────────
campagne_en_cours && arret "une campagne vient de partir ; relance dans quelques minutes."
sed -i "s#$ATELIER#$LIVE#g" .next/required-server-files.json
# Les onglets ouverts demandent encore les morceaux d'avant : on les garde une semaine.
(cd "$LIVE/.next/static" && find . -type f -mtime -7 -print0) \
  | rsync -a --ignore-existing --from0 --files-from=- "$LIVE/.next/static/" .next/static/
rm -rf "$LIVE/.next-nouveau" "$LIVE/.next-retiree"
mv .next "$LIVE/.next-nouveau"
rsync -a --delete "$LIVE/node_modules/.prisma/" "$ATELIER/prisma-precedent/"

LIGNES="$(wc -l < "$LIVE/stderr.log")"
git -C "$LIVE" merge -q --ff-only "$CIBLE"
[ "$DEPENDANCES" = oui ] && rsync -a node_modules/ "$LIVE/node_modules/"
rsync -a --delete node_modules/.prisma/ "$LIVE/node_modules/.prisma/"
rm -rf "$LIVE/.next-precedent"
mv "$LIVE/.next" "$LIVE/.next-precedent"
mv "$LIVE/.next-nouveau" "$LIVE/.next"
if ! redemarrer; then
  dire "La nouvelle version ne répond pas : retour à celle d'avant."
  revenir
  exit 1
fi
dire "Échangée et redémarrée."

# ── 4. Vérifier en ligne ──────────────────────────────────────────────────
PROBLEMES=0
for s in $(curl -s "$SITE/login" | grep -oE '/_next/static/[^"]+\.js' | sort -u); do
  c="$(curl -s -o /dev/null -w '%{http_code}' "$SITE$s")"
  [ "$c" = 200 ] || { dire "$s répond $c"; PROBLEMES=1; }
done
for p in dashboard total clients services domaines taches produits revendeurs couts parametres; do
  c="$(curl -s -o /dev/null -w '%{http_code}' "$SITE/$p")"
  [ "$c" = 307 ] || { dire "/$p répond $c"; PROBLEMES=1; }
done
sleep 5
NEUVES=$(( $(wc -l < "$LIVE/stderr.log") - LIGNES ))
[ "$NEUVES" -le 0 ] || { dire "$NEUVES nouvelles lignes dans stderr.log :"; tail -n "$NEUVES" "$LIVE/stderr.log" | cut -c1-200 | head -15; }
[ "$PROBLEMES" = 0 ] || arret "à regarder ci-dessus. Pour revenir : $0 --annuler"
dire "EN LIGNE : $(git -C "$LIVE" rev-parse --short HEAD)"
