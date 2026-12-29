// Ordre d'affichage des produits (Keven, 2026-12-08 : « les backups en ordre
// de grosseur »). Par groupe, puis par grosseur quand le nom en porte une —
// 5 Go, 10 Go, 20 Go… et non 100, 10, 150 comme le donne l'ordre alphabétique
// de la base —, puis par nom, les nombres lus comme des nombres.

const EN_GO: Record<string, number> = { mo: 1 / 1024, mb: 1 / 1024, go: 1, gb: 1, g: 1, to: 1024, tb: 1024 };

/** « 30Go », « 150 GB », « 1 To » → la taille en Go. null si le nom ne
 *  commence pas par une taille (« Compte Sup. BEL », « Cyber Protect »). */
export function grosseurEnGo(nom: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(mo|mb|go|gb|g|to|tb)\b/i.exec(nom);
  if (!m) return null;
  return Number(m[1].replace(",", ".")) * EN_GO[m[2].toLowerCase()];
}

const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

type Produit = { name: string; group?: string | null };

export function comparerProduits(a: Produit, b: Produit): number {
  const groupe = collator.compare(a.group ?? "", b.group ?? "");
  if (groupe !== 0) return groupe;
  const ta = grosseurEnGo(a.name);
  const tb = grosseurEnGo(b.name);
  // Les tailles d'abord, de la plus petite à la plus grosse ; ce qui n'en a
  // pas (« Compte Sup. BEL ») suit.
  if (ta !== null && tb !== null && ta !== tb) return ta - tb;
  if ((ta === null) !== (tb === null)) return ta === null ? 1 : -1;
  return collator.compare(a.name, b.name);
}

/** ITCloud vend les mêmes backups sous deux noms : « 100Go » et « 100GB »,
 *  « Compte Sup. BEL » et « Additional Account ». L'ERP n'en garde qu'un
 *  (groupe « Backup en ligne », 2026-12-29) ; sans cette traduction, la
 *  synchronisation ne reconnaîtrait pas un nouveau service vendu en « GB ». */
export function nomCanonique(nomItcloud: string): string {
  const nom = nomItcloud.trim();
  if (nom === "Additional Account") return "Compte Sup. BEL";
  return nom.replace(/^(\d+) ?GB$/i, "$1Go");
}
