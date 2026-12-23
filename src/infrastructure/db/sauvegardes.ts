import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// Lecture seule : l'état des sauvegardes faites par scripts/sauvegarde-bd.mjs.
// Sans cet affichage, un cron arrêté ne se verrait que le jour où on en a besoin.

export type EtatSauvegardes = { nombre: number; derniere: Date; plusAncienne: Date; mo: number; enRetard: boolean } | null;

export async function etatSauvegardes(): Promise<EtatSauvegardes> {
  const dossier = process.env.SAUVEGARDES_DIR || path.join(homedir(), "sauvegardes-cockpit");
  try {
    const noms = (await readdir(/* turbopackIgnore: true */ dossier)).filter((f) => f.startsWith("cockpit-") && f.endsWith(".sql.gz")).sort();
    if (!noms.length) return null;
    const [a, b] = await Promise.all([noms[0], noms[noms.length - 1]].map((n) => stat(path.join(dossier, n))));
    return {
      nombre: noms.length, plusAncienne: a.mtime, derniere: b.mtime, mo: b.size / 1_048_576,
      enRetard: Date.now() - b.mtimeMs > 36 * 3_600_000,
    };
  } catch {
    return null;
  }
}
