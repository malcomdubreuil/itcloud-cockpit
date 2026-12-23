import { prisma } from "@/infrastructure/db/prisma";
import { envoyerMime, lireConfigGraph } from "@/infrastructure/microsoft/graph";
import { construireMime, liensDesabo } from "@/lib/courriel";
import {
  construireExpediteur,
  lireReglages,
  manquePourEnvoyer,
} from "@/lib/reglages-diffusion";

// Moteur d'envoi d'une campagne.
//
// Pourquoi une file d'attente et non une boucle dans la requête : Exchange
// Online accepte environ 30 messages par minute. 400 destinataires = ~15
// minutes. Aucune requête web ne survit à ça (LiteSpeed coupe bien avant), et
// un plantage en cours de route ne doit pas réexpédier ce qui est déjà parti.
// D'où : une ligne MailingDelivery par destinataire, avec son propre statut.
// Le travail est donc REPRENABLE et IDEMPOTENT — on ne traite jamais deux fois
// la même ligne.

/** Espacement entre deux envois. 2,2 s ≈ 27 messages/minute : sous la limite
 *  d'Exchange (~30/min) avec une marge, pour ne pas déclencher de 429. */
const PAUSE_MS = 2200;

/** Plafond par passage du cron. À 2,2 s l'unité, 20 messages ≈ 45 s — largement
 *  sous le délai d'exécution d'une requête, et le cron repasse ensuite. */
export const LOT_PAR_PASSAGE = 20;

function dormir(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function baseUrl(): string {
  // Toujours l'adresse avec « www » : sans, le serveur répond par une
  // redirection, et le désabonnement « un clic » de Gmail et d'Outlook (un
  // POST) ne la suit pas — la personne croirait s'être désabonnée.
  return (process.env.APP_URL ?? "https://www.erp.god-info.com")
    .replace("://erp.god-info.com", "://www.erp.god-info.com")
    .replace(/\/+$/, "");
}

export type ResultatPassage = {
  campagnes: number;
  envoyes: number;
  echecs: number;
  ignores: number;
  /** Vrai si Microsoft a demandé de ralentir : on s'arrête, le cron reprendra. */
  ralenti: boolean;
};

/** Traite une tranche de la file. Appelé par /api/cron/diffusion.
 *  `campaignId` permet de ne traiter qu'une campagne (utile pour un envoi
 *  déclenché à la main). */
export async function traiterFile(opts?: {
  campaignId?: string;
  max?: number;
}): Promise<ResultatPassage> {
  const budget = opts?.max ?? LOT_PAR_PASSAGE;
  const res: ResultatPassage = {
    campagnes: 0,
    envoyes: 0,
    echecs: 0,
    ignores: 0,
    ralenti: false,
  };
  if (budget <= 0) return res;

  const campagnes = await prisma.mailingCampaign.findMany({
    where: {
      status: "EN_COURS",
      ...(opts?.campaignId ? { id: opts.campaignId } : {}),
    },
    orderBy: { startedAt: "asc" },
    select: {
      id: true, tenantId: true, subject: true, bodyHtml: true,
      sentCount: true, failCount: true,
    },
  });

  let restant = budget;

  for (const c of campagnes) {
    if (restant <= 0) break;
    res.campagnes++;

    const tenant = await prisma.tenant.findUnique({
      where: { id: c.tenantId },
      select: { settings: true },
    });
    const reglages = lireReglages(tenant?.settings);
    const manque = manquePourEnvoyer(reglages);

    let cfg;
    try {
      cfg = lireConfigGraph();
      if (manque.length) throw new Error(`Réglages incomplets : ${manque.join(", ")}`);
    } catch (e) {
      // Configuration absente : on remet la campagne en attente plutôt que de
      // marquer 400 échecs qu'il faudrait ensuite nettoyer à la main.
      await prisma.mailingCampaign.update({
        where: { id: c.id },
        data: { status: "PRETE" },
      });
      throw e;
    }

    const exp = construireExpediteur(reglages, cfg.sender);

    // Un passage tué en plein envoi laisse sa ligne réservée. Impossible de
    // savoir si le courriel est parti : on le signale, on ne le renvoie pas.
    const perdus = await prisma.mailingDelivery.updateMany({
      where: { campaignId: c.id, status: "EN_ENVOI", sentAt: { lt: new Date(Date.now() - 10 * 60_000) } },
      data: { status: "ECHEC", error: "Envoi interrompu : impossible de savoir si ce courriel est parti." },
    });
    if (perdus.count) {
      await prisma.mailingCampaign.update({ where: { id: c.id }, data: { failCount: { increment: perdus.count } } });
    }

    const aFaire = await prisma.mailingDelivery.findMany({
      where: { campaignId: c.id, status: "EN_ATTENTE" },
      orderBy: { createdAt: "asc" },
      take: restant,
      select: {
        id: true, email: true,
        contact: {
          select: {
            unsubToken: true, unsubscribedAt: true, consent: true,
            bouncedAt: true, active: true, deletedAt: true,
          },
        },
      },
    });

    for (const d of aFaire) {
      // On RÉSERVE la ligne avant d'envoyer. Deux passages peuvent se
      // chevaucher (le premier lot au clic + le cron de la minute) : un seul
      // obtient la ligne, donc personne ne reçoit deux fois. Échoue aussi dès
      // que la campagne n'est plus en cours : « Arrêter » arrête vraiment.
      const { count: reserve } = await prisma.mailingDelivery.updateMany({
        where: { id: d.id, status: "EN_ATTENTE", campaign: { status: "EN_COURS" } },
        data: { status: "EN_ENVOI", sentAt: new Date() },
      });
      if (!reserve) continue;
      restant--;
      const ct = d.contact;

      // Dernière vérification juste avant l'envoi : quelqu'un a pu se
      // désabonner APRÈS que la liste a été figée. Écrire à cette personne
      // serait une infraction — et la faute la plus facile à éviter.
      const injoignable =
        !ct ||
        ct.deletedAt ||
        !ct.active ||
        ct.unsubscribedAt ||
        ct.bouncedAt ||
        ct.consent === "RETIRE";

      if (injoignable) {
        await prisma.mailingDelivery.update({
          where: { id: d.id },
          data: {
            status: "IGNORE",
            sentAt: null,
            error: "Contact désabonné, inactif ou en rebond au moment de l'envoi",
          },
        });
        res.ignores++;
        continue;
      }

      const liens = liensDesabo(baseUrl(), ct.unsubToken);
      const mime = construireMime({
        destinataire: d.email,
        sujet: c.subject,
        corps: c.bodyHtml,
        expediteur: exp,
        lienDesabo: liens.page,
        lienDesaboUnClic: liens.unClic,
        pixel: `${baseUrl()}/api/diffusion/ouverture/${d.id}.gif`,
      });

      try {
        await envoyerMime(mime, cfg);
        await prisma.$transaction([
          prisma.mailingDelivery.update({
            where: { id: d.id },
            data: { status: "ENVOYE", sentAt: new Date(), error: null },
          }),
          prisma.mailingCampaign.update({
            where: { id: c.id },
            data: { sentCount: { increment: 1 } },
          }),
        ]);
        res.envoyes++;
      } catch (e) {
        const statut = (e as { statusHttp?: number }).statusHttp;
        const msg = e instanceof Error ? e.message : "Échec inconnu";

        // 429 / 503 : Microsoft demande de ralentir. Ce n'est PAS un échec du
        // destinataire — on laisse la ligne en attente et on rend la main.
        if (statut === 429 || statut === 503) {
          await prisma.mailingDelivery.update({ where: { id: d.id }, data: { status: "EN_ATTENTE", sentAt: null } });
          res.ralenti = true;
          return res;
        }

        await prisma.$transaction([
          prisma.mailingDelivery.update({
            where: { id: d.id },
            data: { status: "ECHEC", sentAt: null, error: msg.slice(0, 1000) },
          }),
          prisma.mailingCampaign.update({
            where: { id: c.id },
            data: { failCount: { increment: 1 } },
          }),
        ]);
        res.echecs++;
      }

      if (restant > 0) await dormir(PAUSE_MS);
    }

    // Campagne terminée ? (plus aucune ligne en attente)
    const reste = await prisma.mailingDelivery.count({
      where: { campaignId: c.id, status: { in: ["EN_ATTENTE", "EN_ENVOI"] } },
    });
    if (reste === 0) {
      await prisma.mailingCampaign.updateMany({
        where: { id: c.id, status: "EN_COURS" },
        data: { status: "ENVOYEE", finishedAt: new Date() },
      });
    }
  }

  return res;
}

/** Envoi d'essai : un seul message, vers l'adresse demandée, sans toucher à la
 *  file ni aux compteurs. C'est le garde-fou avant de viser 400 personnes. */
export async function envoyerEssai(
  campaignId: string,
  tenantId: string,
  destinataire: string,
): Promise<void> {
  const [c, tenant] = await Promise.all([
    prisma.mailingCampaign.findFirst({
      where: { id: campaignId, tenantId },
      select: { subject: true, bodyHtml: true },
    }),
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { settings: true },
    }),
  ]);
  if (!c) throw new Error("Campagne introuvable");

  const reglages = lireReglages(tenant?.settings);
  const manque = manquePourEnvoyer(reglages);
  if (manque.length) {
    throw new Error(
      `Il manque ${manque.join(" et ")} — voir Diffusion → Paramètres.`,
    );
  }

  const cfg = lireConfigGraph();
  const exp = construireExpediteur(reglages, cfg.sender);

  // Jeton d'exemple : le lien de l'essai ne doit désabonner personne.
  const liens = liensDesabo(baseUrl(), "essai-aucun-effet");

  await envoyerMime(
    construireMime({
      destinataire,
      sujet: `[ESSAI] ${c.subject}`,
      corps: c.bodyHtml,
      expediteur: exp,
      lienDesabo: liens.page,
      lienDesaboUnClic: liens.unClic,
    }),
    cfg,
  );
}

/** Une personne désabonnée a rempli le formulaire du site : on lui envoie son
 *  lien, et c'est elle qui confirme. */
export async function envoyerLienRetour(tenantId: string, destinataire: string, jeton: string): Promise<void> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  const cfg = lireConfigGraph();
  const exp = construireExpediteur(lireReglages(tenant?.settings), cfg.sender);
  const liens = liensDesabo(baseUrl(), jeton);
  await envoyerMime(
    construireMime({
      destinataire,
      sujet: `Confirmez votre inscription à l'infolettre ${exp.nom}`,
      corps:
        `<p>Bonjour,</p><p>Quelqu'un a demandé d'inscrire cette adresse à notre infolettre. ` +
        `Comme vous vous étiez désabonné, nous attendons votre confirmation :</p>` +
        `<p><a href="${liens.page}">Me réabonner</a></p><p>Ce n'était pas vous ? Ignorez ce message, rien ne changera.</p>`,
      expediteur: { ...exp, raisonEnvoi: "Vous recevez ce message parce que votre adresse a été inscrite sur notre site web." },
      lienDesabo: liens.page,
      lienDesaboUnClic: liens.unClic,
    }),
    cfg,
  );
}
