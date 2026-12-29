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

// ITCloud vend les mêmes produits sous deux noms, et les rebaptise (« M365
// Business Std » est devenu « Microsoft 365 Business Standard » fin 2026).
// L'ERP garde un seul nom (2026-12-29) ; la synchronisation compare toujours
// les noms traduits, sinon elle verrait un service disparaître et un autre
// apparaître à chaque changement d'étiquette.
const MEME_PRODUIT: Record<string, string> = {
  "Additional Account": "Compte Sup. BEL",
  "Microsoft 365 Backup | Total Protection (Mailbox+OneDrive(ODFB)+Teams+Sharepoint)":
    "Microsoft 365 Backup | Total Protection (Mailbox + OneDrive(ODFB) + Teams + Sharepoint) + M365 Protect",
  "Microsoft 365 Business Standard": "M365 Business Std P1Y-A",
  "Microsoft Teams Phone Standard P1Y-A": "Microsoft Teams Phone Std P1Y-A",
  "Microsoft Teams Premium P1Y-A": "Microsoft Teams Premium P1Y-A (OLD)",
};

/** Le nom gardé dans l'ERP pour un produit d'ITCloud (« 100GB » → « 100Go »). */
export function nomCanonique(nomItcloud: string): string {
  const nom = nomItcloud.trim();
  if (MEME_PRODUIT[nom]) return MEME_PRODUIT[nom];
  // Licences Microsoft seulement : « Microsoft 365 Backup | … » est un autre
  // produit que « M365 Backup | … ».
  if (nom.startsWith("Microsoft 365 ") && !nom.startsWith("Microsoft 365 Backup")) {
    return nom
      .replace("Microsoft 365 ", "M365 ")
      .replace("Business Standard", "Business Std")
      .replace("(Nonprofit Staff Pricing) P1Y", "(Nonprofit) P1Y")
      .replace(" (add-on)", "");
  }
  return nom.replace(/^(\d+) ?GB$/i, "$1Go");
}

/** Range les services de l'ERP pour les retrouver par « code|produit|cycle »,
 *  produit = celui du service AUJOURD'HUI (un Standard passé en Premium se
 *  retrouve sous Premium). À clé égale, un service actif passe devant un
 *  annulé. */
export function indexerServices<
  T extends { matchKey: string; status: string; client: { clientCode: string | null }; product: { name: string; billingCycle: string } },
>(services: T[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const s of services) {
    const cle = cleSynchro(
      s.client.clientCode ?? s.matchKey.split("|")[0],
      s.product.name,
      s.product.billingCycle,
    );
    const deja = index.get(cle);
    if (!deja || (deja.status !== "ACTIF" && s.status === "ACTIF")) index.set(cle, s);
  }
  return index;
}

export function cleSynchro(clientCode: string, produit: string, cycle: string): string {
  // Le backup Microsoft 365 s'appelle « M365 Backup » au mois et « Microsoft
  // 365 Backup » à l'année : le cycle suffit à les distinguer.
  const nom = nomCanonique(produit).replace(/^M365 Backup/, "Microsoft 365 Backup");
  return `${clientCode}|${nom}|${cycle}`;
}
