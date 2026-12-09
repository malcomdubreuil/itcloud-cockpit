// Cote du revendeur (côté ITCloud).
//
// Certains clients ITCloud appartiennent à un revendeur (Forte Développement,
// Alvéole Média, Acxzon…) : c'est lui que Keven facture, et il lui laisse une
// cote sur CHAQUE licence, chaque mois — 1 $ chez tous au 2026-12-08. Sur la
// facture QuickBooks, c'est la ligne « Rabais revendeur cloud » (12 × −1 $)
// sous chaque licence.
//
// Une licence vendue 21 $ ne rapporte donc que 20 $ : tout ce que l'ERP
// affiche comme revenu ou profit se calcule net de la cote, avec ces deux
// fonctions, pour que les pages ne divergent pas.

type Nombre = number | { toString(): string } | null | undefined;

/** La cote, en dollars par licence par mois. 0 quand il n'y en a pas, ou hors
 *  d'ITCloud : l'hébergement a ses propres rabais, déjà dans ses prix.
 *
 *  `coteService` est la cote propre à UN service, quand elle diffère de celle
 *  du revendeur : la sauvegarde 30 Go de Sport Radical laisse 5 $ à Forte, pas
 *  1 $ (facture 2025-1326). Elle remplace la cote du revendeur ; 0 veut dire
 *  « aucune cote sur ce service ». À ne passer que si le client a un
 *  revendeur — voir `coteDuService`. */
export function coteParLicence(division: string, cote: Nombre, coteService?: Nombre): number {
  if (division !== "ITCLOUD") return 0;
  const v = coteService ?? cote;
  if (v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Ce que la cote retire d'un service, par mois, pour toutes ses licences. */
export function coteMensuelle(division: string, quantite: number, cote: Nombre, coteService?: Nombre): number {
  return coteParLicence(division, cote, coteService) * quantite;
}

/** La cote propre d'un service ne compte que tant que son client est rattaché
 *  à un revendeur : détaché, il ne doit plus rien à personne. */
export function coteDuService(aRevendeur: unknown, coteService: Nombre): Nombre {
  return aRevendeur ? coteService : null;
}
