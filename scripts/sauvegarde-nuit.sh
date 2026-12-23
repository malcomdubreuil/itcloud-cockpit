#!/usr/bin/env bash
# Sauvegarde de nuit de la base, appelée par le cron du compte godinfo :
#   30 2 * * * /bin/bash $HOME/cockpit/scripts/sauvegarde-nuit.sh
# Le journal est à côté des sauvegardes. L'ERP affiche la date de la dernière
# dans Paramètres, en rouge si elle a plus d'une journée et demie.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
dossier="$HOME/sauvegardes-cockpit"
mkdir -p "$dossier"
# Le cron ne connaît pas l'environnement Node du sélecteur DirectAdmin.
activer="$(ls -d "$HOME"/nodevenv/cockpit/*/bin/activate 2>/dev/null | tail -1 || true)"
racine="$(pwd)"
if [ -n "$activer" ]; then
  set +u
  # shellcheck disable=SC1090
  source "$activer"
  set -u
  cd "$racine"
fi
node --env-file=.env scripts/sauvegarde-bd.mjs "${1:-nuit}" >> "$dossier/journal.txt" 2>&1
