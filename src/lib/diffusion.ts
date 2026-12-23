// Liste de diffusion : helpers purs, partagés serveur/client.

/** Destinataires d'une campagne : exactement les personnes cochées. Les
 *  catégories ne servent qu'à cocher plus vite, à l'écran. */
export type Segment = { contactIds?: string[] };

export type CategorieDiffusion = {
  cle: string;
  division: "ITCLOUD" | "HEBERGEMENT";
  label: string;
  nombre: number;
};

export type ContactChoisissable = {
  id: string;
  email: string;
  name: string | null;
  client: string | null;
  /** Revendeur qui facture ce client, s'il y en a un. */
  via: string | null;
  categories: string[];
};

export const CONSENT_LABEL: Record<string, string> = {
  TACITE: "Tacite (client)",
  EXPRES: "Exprès (inscrit)",
  RETIRE: "Retiré",
};

export function decrireSegment(s: Segment): string {
  const n = s.contactIds?.length ?? 0;
  return n ? `${n} destinataire${n > 1 ? "s" : ""} choisi${n > 1 ? "s" : ""}` : "aucun destinataire choisi";
}

/** « RE: Infolettre » répond-il à « Infolettre » ? Les réponses automatiques
 *  d'absence (« Réponse automatique : … ») ne comptent pas. */
export function estReponseA(sujet: string, sujetCampagne: string): boolean {
  const prefixes = /^\s*(?:(?:re|ré|rép)\s*(?:\[\d+\])?\s*:\s*)+/i;
  const net = (t: string) => t.replace(prefixes, "").replace(/\s+/g, " ").trim().toLowerCase();
  return prefixes.test(sujet) && net(sujet) === net(sujetCampagne);
}

/** Une adresse est-elle plausible ? Volontairement simple : on ne bloque pas
 *  un import pour une syntaxe exotique, on écarte juste ce qui est clairement
 *  inutilisable (pas d'@, pas de point après l'@, espaces). */
export function emailValide(email: string): boolean {
  const e = email.trim();
  if (!e || /\s/.test(e)) return false;
  const m = e.match(/^[^@]+@([^@]+)$/);
  return !!m && m[1].includes(".") && !m[1].startsWith(".") && !m[1].endsWith(".");
}

/** Le filtre Prisma des destinataires. Règle de sûreté, même pour un choix à
 *  la main : jamais un désabonné, un consentement retiré ni une adresse en
 *  rebond — quelqu'un a pu se désabonner depuis qu'on l'a coché. */
export function whereDuSegment(tenantId: string, s: Segment) {
  return {
    tenantId, deletedAt: null, active: true, unsubscribedAt: null, bouncedAt: null,
    consent: { not: "RETIRE" },
    id: { in: s.contactIds ?? [] },
  };
}

/** Etats d une campagne, dans l ordre du cycle de vie. */
export const STATUT_CAMPAGNE: Record<string, string> = {
  BROUILLON: "Brouillon",
  PRETE: "Prête à envoyer",
  EN_COURS: "Envoi en cours",
  ENVOYEE: "Envoyée",
  ANNULEE: "Annulée",
};

// ── Suivi d'envoi ────────────────────────────────────────────────────────

/** Statuts d'un destinataire, et ce qu'ils veulent dire. */
export const STATUT_ENVOI: Record<string, string> = {
  EN_ATTENTE: "En attente",
  EN_ENVOI: "En envoi",
  ENVOYE: "Envoyé",
  ECHEC: "Échec",
  IGNORE: "Ignoré",
};

/** Cadence nominale de la file (voir envoi-campagne.ts). Sert tant qu'on n'a
 *  pas assez de mesures réelles pour estimer mieux. */
export const CADENCE_NOMINALE = 27;

export type Avancement = {
  total: number;
  traites: number;
  /** 0 à 100. */
  pourcentage: number;
  /** Messages par minute réellement observés, ou null si trop tôt pour le dire. */
  cadence: number | null;
  /** Minutes restantes estimées, ou null si rien ne reste. */
  minutesRestantes: number | null;
};

/** Avancement d'un envoi, cadence mesurée comprise.
 *
 *  On préfère la cadence RÉELLE à la théorique : Exchange ralentit parfois, le
 *  cron peut avoir sauté un tour, et une estimation fondée sur la théorie
 *  annoncerait une fin qui n'arrive pas. On ne s'y fie qu'à partir de trois
 *  messages traités — en dessous, une seconde d'écart fausserait tout. */
export function calculerAvancement(v: {
  envoyes: number;
  echecs: number;
  ignores: number;
  enAttente: number;
  debut: Date | null;
  maintenant?: Date;
}): Avancement {
  const traites = v.envoyes + v.echecs + v.ignores;
  const total = traites + v.enAttente;
  const pourcentage = total > 0 ? Math.round((traites / total) * 100) : 100;

  let cadence: number | null = null;
  if (v.debut && traites >= 3) {
    const minutes = ((v.maintenant ?? new Date()).getTime() - v.debut.getTime()) / 60000;
    if (minutes > 0.1) cadence = traites / minutes;
  }

  const minutesRestantes =
    v.enAttente > 0
      ? Math.max(1, Math.ceil(v.enAttente / (cadence ?? CADENCE_NOMINALE)))
      : null;

  return { total, traites, pourcentage, cadence, minutesRestantes };
}

/** Durée lisible : « 3 min », « 1 h 12 ». Les secondes n'intéressent personne
 *  sur un envoi qui dure un quart d'heure. */
export function dureeLisible(minutes: number): string {
  if (minutes < 1) return "moins d'une minute";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m === 0 ? `${h} h` : `${h} h ${m}`;
}
