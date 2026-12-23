"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { assertCan } from "@/application/policies/can";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { whereDuSegment, type Segment } from "@/lib/diffusion";
import { tenter } from "@/lib/tenter";
import { envoyerEssai, traiterFile } from "@/infrastructure/microsoft/envoi-campagne";
import { graphEstConfigure, lireConfigGraph } from "@/infrastructure/microsoft/graph";
import { lireReglages, manquePourEnvoyer } from "@/lib/reglages-diffusion";

// Campagnes de la liste de diffusion.
//
// Le cycle de vie est volontairement en DEUX temps :
//   BROUILLON → (préparer) → PRETE → (cron) → ENVOYEE
// « Préparer » fige la liste des destinataires dans MailingDelivery. C'est
// cette table, avec sa clé unique (campagne, contact), qui garantit qu'un
// contact ne reçoit jamais deux fois la même campagne — même si le cron
// repasse, plante en plein envoi, ou qu'on reprépare la campagne.

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  return session.user;
}

function lireSegment(formData: FormData): Segment {
  const ids = formData.getAll("contactIds").map((v) => String(v).trim()).filter(Boolean);
  return { contactIds: [...new Set(ids)] };
}

/** Met la file d'attente au même état que les cases cochées : ajoute les
 *  nouveaux, RETIRE ceux qu'on a décochés. Ce qui est parti n'est pas touché. */
async function synchroniserFile(tenantId: string, campaignId: string, segment: Segment) {
  const destinataires = await prisma.mailingContact.findMany({
    where: whereDuSegment(tenantId, segment),
    select: { id: true, email: true },
  });
  const [, ajout] = await prisma.$transaction([
    prisma.mailingDelivery.deleteMany({
      where: { campaignId, status: "EN_ATTENTE", contactId: { notIn: destinataires.map((d) => d.id) } },
    }),
    // La clé unique (campagne, contact) empêche tout doublon.
    prisma.mailingDelivery.createMany({
      data: destinataires.map((d) => ({ tenantId, campaignId, contactId: d.id, email: d.email, status: "EN_ATTENTE" })),
      skipDuplicates: true,
    }),
  ]);
  const total = await prisma.mailingDelivery.count({ where: { campaignId } });
  return { vises: destinataires.length, ajoutes: ajout.count, total };
}

async function creerCampagneInterne(formData: FormData): Promise<void> {
  const user = await requireUser();

  const name = String(formData.get("name") ?? "").trim().slice(0, 191);
  const subject = String(formData.get("subject") ?? "").trim().slice(0, 191);
  const bodyHtml = String(formData.get("bodyHtml") ?? "").trim();

  if (!name) throw new Error("Donne un nom à la campagne (usage interne).");
  if (!subject) throw new Error("L'objet du courriel est requis.");
  if (!bodyHtml) throw new Error("Le message est vide.");

  const created = await prisma.mailingCampaign.create({
    data: {
      tenantId: user.tenantId,
      name,
      subject,
      bodyHtml,
      segment: lireSegment(formData) as object,
      status: "BROUILLON",
      testMode: true,
    },
    select: { id: true },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_create",
    entityType: "MailingCampaign",
    entityId: created.id,
    after: { name, subject },
  });

  revalidatePath("/diffusion/campagnes");
  redirect(`/diffusion/campagnes/${created.id}`);
}

async function modifierCampagneInterne(
  campaignId: string,
  formData: FormData,
): Promise<void> {
  const user = await requireUser();
  const c = await prisma.mailingCampaign.findFirst({
    where: { id: campaignId, tenantId: user.tenantId },
    select: { id: true, status: true },
  });
  if (!c) throw new Error("Campagne introuvable");
  if (c.status === "ENVOYEE" || c.status === "EN_COURS") {
    throw new Error("Cette campagne est partie — elle ne se modifie plus.");
  }

  const name = String(formData.get("name") ?? "").trim().slice(0, 191);
  const subject = String(formData.get("subject") ?? "").trim().slice(0, 191);
  const bodyHtml = String(formData.get("bodyHtml") ?? "").trim();
  if (!name || !subject || !bodyHtml) throw new Error("Nom, objet et message sont requis.");

  const segment = lireSegment(formData);
  await prisma.mailingCampaign.update({
    where: { id: campaignId },
    data: { name, subject, bodyHtml, segment: segment as object },
  });
  // Déjà préparée : la liste suit les cases, sinon une personne décochée
  // recevrait quand même le courriel.
  if (c.status === "PRETE") await synchroniserFile(user.tenantId, campaignId, segment);

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_update",
    entityType: "MailingCampaign",
    entityId: campaignId,
    after: { name, subject },
  });

  revalidatePath(`/diffusion/campagnes/${campaignId}`);
}

/** Fige la liste des destinataires. Idempotent : relancer n'ajoute que les
 *  contacts manquants et ne recrée jamais une ligne déjà envoyée. */
async function preparerEnvoiInterne(campaignId: string): Promise<{
  ajoutes: number;
  total: number;
}> {
  const user = await requireUser();
  const c = await prisma.mailingCampaign.findFirst({
    where: { id: campaignId, tenantId: user.tenantId },
    select: { id: true, status: true, segment: true, name: true },
  });
  if (!c) throw new Error("Campagne introuvable");
  if (c.status === "ENVOYEE") throw new Error("Campagne déjà envoyée.");
  if (c.status === "EN_COURS") throw new Error("L'envoi est en cours.");

  const res = await synchroniserFile(user.tenantId, campaignId, (c.segment ?? {}) as Segment);
  if (res.vises === 0) throw new Error("Coche au moins un destinataire, puis enregistre.");
  const total = res.total;

  await prisma.mailingCampaign.update({
    where: { id: campaignId },
    data: { status: "PRETE" },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_prepare",
    entityType: "MailingCampaign",
    entityId: campaignId,
    after: { ajoutes: res.ajoutes, total },
  });

  revalidatePath(`/diffusion/campagnes/${campaignId}`);
  return { ajoutes: res.ajoutes, total };
}

/** Remet une campagne préparée en brouillon : vide la file des envois NON
 *  encore partis. Les lignes déjà envoyées sont conservées (trace). */
async function remettreEnBrouillonInterne(campaignId: string): Promise<void> {
  const user = await requireUser();
  const c = await prisma.mailingCampaign.findFirst({
    where: { id: campaignId, tenantId: user.tenantId },
    select: { id: true, status: true },
  });
  if (!c) throw new Error("Campagne introuvable");
  if (c.status === "ENVOYEE") throw new Error("Campagne déjà envoyée.");

  await prisma.mailingDelivery.deleteMany({
    where: { campaignId, status: "EN_ATTENTE" },
  });
  await prisma.mailingCampaign.update({
    where: { id: campaignId },
    data: { status: "BROUILLON" },
  });

  revalidatePath(`/diffusion/campagnes/${campaignId}`);
}

async function supprimerCampagneInterne(campaignId: string): Promise<void> {
  const user = await requireUser();
  const c = await prisma.mailingCampaign.findFirst({
    where: { id: campaignId, tenantId: user.tenantId },
    select: { id: true, sentCount: true, name: true },
  });
  if (!c) throw new Error("Campagne introuvable");
  if (c.sentCount > 0) {
    throw new Error(
      "Cette campagne a déjà envoyé des courriels — on garde la trace de ce qui est parti.",
    );
  }

  await prisma.mailingDelivery.deleteMany({ where: { campaignId } });
  await prisma.mailingCampaign.delete({ where: { id: campaignId } });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_delete",
    entityType: "MailingCampaign",
    entityId: campaignId,
    before: { name: c.name },
  });

  revalidatePath("/diffusion/campagnes");
  redirect("/diffusion/campagnes");
}


// ── Envoi réel ───────────────────────────────────────────────────────────

/** Envoi d'essai vers UNE adresse — par défaut celle de la personne
 *  connectée. Ne touche ni la file, ni les compteurs, ni les abonnés. C'est
 *  le passage obligé avant de viser la liste complète. */
async function envoyerEssaiCampagneInterne(
  campaignId: string,
  adresse?: string,
): Promise<{ destinataire: string }> {
  const user = await requireUser();

  // Par defaut, la boite qui ENVOIE — pas le courriel du compte connecte.
  // Le compte d'administration de l'ERP peut tres bien porter une adresse
  // interne non livrable (admin@cockpit.local) : un essai partirait alors
  // dans le vide, et on croirait le systeme casse.
  const destinataire = (adresse?.trim() || lireConfigGraph().sender).trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destinataire)) {
    throw new Error(`Adresse d'essai invalide : ${destinataire}`);
  }

  await envoyerEssai(campaignId, user.tenantId, destinataire);

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_test",
    entityType: "MailingCampaign",
    entityId: campaignId,
    after: { destinataire },
  });

  return { destinataire };
}

/** Démarre l'envoi : la campagne passe EN_COURS et le cron prend le relais.
 *  On traite aussitôt un premier petit lot pour que quelque chose se passe
 *  visiblement — attendre la minute suivante donnerait l'impression d'un bug. */
async function lancerEnvoiInterne(campaignId: string): Promise<{
  enAttente: number;
  premierLot: number;
}> {
  const user = await requireUser();

  const [c, tenant] = await Promise.all([
    prisma.mailingCampaign.findFirst({
      where: { id: campaignId, tenantId: user.tenantId },
      select: { id: true, status: true, name: true },
    }),
    prisma.tenant.findUnique({
      where: { id: user.tenantId },
      select: { settings: true },
    }),
  ]);
  if (!c) throw new Error("Campagne introuvable");
  if (c.status === "ENVOYEE") throw new Error("Campagne déjà envoyée.");
  if (c.status === "EN_COURS") throw new Error("L'envoi est déjà en cours.");
  if (c.status !== "PRETE") {
    throw new Error("Prépare d'abord l'envoi pour figer la liste des destinataires.");
  }

  if (!graphEstConfigure()) {
    throw new Error(
      "Microsoft 365 n'est pas encore branché — voir Diffusion → Paramètres.",
    );
  }
  const manque = manquePourEnvoyer(lireReglages(tenant?.settings));
  if (manque.length) {
    throw new Error(
      `Impossible d'envoyer : il manque ${manque.join(" et ")}. Voir Diffusion → Paramètres.`,
    );
  }

  const enAttente = await prisma.mailingDelivery.count({
    where: { campaignId, status: "EN_ATTENTE" },
  });
  if (enAttente === 0) {
    throw new Error("Aucun destinataire en attente pour cette campagne.");
  }

  // Sous condition : deux clics rapprochés ne lancent qu'un seul envoi.
  const { count } = await prisma.mailingCampaign.updateMany({
    where: { id: campaignId, status: "PRETE" },
    data: { status: "EN_COURS", startedAt: new Date(), testMode: false },
  });
  if (count === 0) throw new Error("L'envoi est déjà en cours.");

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_send",
    entityType: "MailingCampaign",
    entityId: campaignId,
    after: { nom: c.name, destinataires: enAttente },
  });

  // Premier lot volontairement court : la suite appartient au cron.
  let premierLot = 0;
  try {
    const r = await traiterFile({ campaignId, max: 3 });
    premierLot = r.envoyes;
  } catch {
    // L'échec du premier lot ne doit pas annuler le démarrage : le cron
    // réessaiera, et les erreurs sont visibles ligne par ligne.
  }

  revalidatePath(`/diffusion/campagnes/${campaignId}`);
  return { enAttente, premierLot };
}

/** Arrête un envoi en cours. Ce qui est parti est parti — on empêche
 *  seulement la suite. */
async function arreterEnvoiInterne(campaignId: string): Promise<void> {
  const user = await requireUser();
  const c = await prisma.mailingCampaign.findFirst({
    where: { id: campaignId, tenantId: user.tenantId },
    select: { id: true, status: true },
  });
  if (!c) throw new Error("Campagne introuvable");
  if (c.status !== "EN_COURS") throw new Error("Aucun envoi en cours.");

  await prisma.mailingCampaign.update({
    where: { id: campaignId },
    data: { status: "PRETE" },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.campaign_pause",
    entityType: "MailingCampaign",
    entityId: campaignId,
  });

  revalidatePath(`/diffusion/campagnes/${campaignId}`);
}

/** Range une image dans la base et rend son identifiant. Elle arrive déjà
 *  réduite par le navigateur ; on vérifie quand même ce qu'elle est, parce
 *  qu'elle sera servie publiquement. */
async function televerserImageInterne(formData: FormData): Promise<string> {
  const user = await requireUser();
  const fichier = formData.get("image");
  const l = Number(formData.get("largeur"));
  const h = Number(formData.get("hauteur"));
  const taille = (n: number) => Number.isInteger(n) && n > 0 && n < 100_000;
  if (!(fichier instanceof File) || !taille(l) || !taille(h)) throw new Error("Image illisible.");
  if (fichier.size > 3_000_000) throw new Error("Image trop lourde (3 Mo maximum).");
  const data = Buffer.from(await fichier.arrayBuffer());
  const debut = data.subarray(0, 4).toString("hex");
  const ext = debut.startsWith("ffd8ff") ? "jpg" : debut === "89504e47" ? "png" : debut === "47494638" ? "gif" : null;
  if (!ext) throw new Error("Choisis une image JPG, PNG ou GIF.");

  const id = `${l}x${h}-${randomBytes(6).toString("hex")}.${ext}`;
  await prisma.mailingImage.create({ data: { id, tenantId: user.tenantId, data } });
  return id;
}

export async function televerserImage(formData: FormData) {
  return tenter(() => televerserImageInterne(formData));
}

export async function creerCampagne(formData: FormData) {
  return tenter(() => creerCampagneInterne(formData));
}

export async function modifierCampagne(campaignId: string,
  formData: FormData,) {
  return tenter(() => modifierCampagneInterne(campaignId, formData));
}

export async function preparerEnvoi(campaignId: string) {
  return tenter(() => preparerEnvoiInterne(campaignId));
}

export async function remettreEnBrouillon(campaignId: string) {
  return tenter(() => remettreEnBrouillonInterne(campaignId));
}

export async function supprimerCampagne(campaignId: string) {
  return tenter(() => supprimerCampagneInterne(campaignId));
}

export async function envoyerEssaiCampagne(campaignId: string,
  adresse?: string,) {
  return tenter(() => envoyerEssaiCampagneInterne(campaignId, adresse));
}

export async function lancerEnvoi(campaignId: string) {
  return tenter(() => lancerEnvoiInterne(campaignId));
}

export async function arreterEnvoi(campaignId: string) {
  return tenter(() => arreterEnvoiInterne(campaignId));
}
