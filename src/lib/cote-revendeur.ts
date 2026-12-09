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
 *  d'ITCloud : l'hébergement a ses propres rabais, déjà dans ses prix. */
export function coteParLicence(division: string, cote: Nombre): number {
  if (division !== "ITCLOUD" || cote === null || cote === undefined) return 0;
  const n = Number(cote);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Ce que la cote retire d'un service, par mois, pour toutes ses licences. */
export function coteMensuelle(division: string, quantite: number, cote: Nombre): number {
  return coteParLicence(division, cote) * quantite;
}
