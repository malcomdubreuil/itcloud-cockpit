"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { assertCan } from "@/application/policies/can";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { currentDivision } from "@/lib/division";
import { normaliserDomaine } from "@/lib/domaine";

const PAYMENT_METHODS = ["PREAUTORISE", "CHEQUE", "VIREMENT", "CARTE"] as const;
const BILLING_TYPES = ["MENSUEL", "ANNUEL", "MIXTE"] as const;

function clean(v: FormDataEntryValue | null, max = 191): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  return s.slice(0, max);
}

// LE DOMAINE PRINCIPAL D'UN CLIENT
//
// Saisi en texte libre, rangé dans la table Domain. Un client qui n'a qu'un
// site le déclare ici une fois, au lieu de répéter le domaine sur chacun de ses
// services. Le champ reste vide pour un client à plusieurs sites : ses domaines
// vivent alors sur ses services, là où ils se facturent séparément.

/** Retrouve la fiche du domaine ou la crée. Retourne null pour une saisie vide. */
async function domaineOuCreer(
  tenantId: string,
  saisie: string | null,
): Promise<string | null> {
  const nom = normaliserDomaine(saisie ?? "");
  if (!nom) return null;
  if (!nom.includes(".")) {
    throw new Error("Ça ne ressemble pas à un domaine (il manque le point).");
  }
  const d = await prisma.domain.upsert({
    where: { tenantId_name: { tenantId, name: nom } },
    update: { deletedAt: null },
    create: { tenantId, name: nom },
    select: { id: true },
  });
  return d.id;
}

/** Change le domaine principal d'un client depuis sa fiche. */
export async function updateClientMainDomain(clientId: string, value: string) {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const client = await prisma.client.findUniqueOrThrow({
    where: { id: clientId },
    select: { id: true, tenantId: true, mainDomain: { select: { name: true } } },
  });
  if (client.tenantId !== tenantId) throw new Error("Introuvable");

  const mainDomainId = await domaineOuCreer(tenantId, value);
  const avant = client.mainDomain?.name ?? null;

  await prisma.client.update({ where: { id: clientId }, data: { mainDomainId } });
  await audit({
    tenantId,
    userId: session.user.id,
    action: "client.update_main_domain",
    entityType: "Client",
    entityId: clientId,
    before: { mainDomain: avant },
    after: { mainDomain: value.trim() || null },
  });

  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/domaines");
}

// Crée un client MANUEL, uniquement côté ERP (hébergement) : aucun code client
// ITCloud (clientCode = null) → la synchronisation ITCloud l'ignore entièrement
// (jamais envoyé vers ITCloud, jamais flagué « absent »). L'ERP ne pousse
// jamais rien vers ITCloud.
// La fiche client se corrige sur place — nom de l'entreprise, contact,
// téléphone, courriel — des deux côtés, ITCloud comme Hébergement (Keven,
// 2026-10-18). Un champ vidé devient NULL, sauf la raison sociale.
type ChampClient = "companyName" | "contactName" | "phone" | "email";
const LONGUEUR_CHAMP: Record<ChampClient, number> = { companyName: 191, contactName: 191, phone: 50, email: 191 };

async function updateClientField(clientId: string, field: ChampClient, value: string): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const v = value.trim().slice(0, LONGUEUR_CHAMP[field]);
  if (field === "companyName" && !v) throw new Error("Le nom de l'entreprise est requis.");
  if (field === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error("Courriel invalide.");

  const client = await prisma.client.findUniqueOrThrow({
    where: { id: clientId },
    select: { id: true, tenantId: true, [field]: true } as never,
  }) as { id: string; tenantId: string } & Record<ChampClient, string | null>;
  if (client.tenantId !== tenantId) throw new Error("Introuvable");
  const avant = client[field] ?? null;
  const apres = v || null;
  if (avant === apres) return;

  await prisma.client.update({ where: { id: clientId }, data: { [field]: apres } });
  await audit({
    tenantId,
    userId: session.user.id,
    action: `client.update_${field}`,
    entityType: "Client",
    entityId: clientId,
    before: { [field]: avant },
    after: { [field]: apres },
  });
  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId}`);
}

export async function updateClientCompanyName(clientId: string, value: string) {
  return updateClientField(clientId, "companyName", value);
}
export async function updateClientContactName(clientId: string, value: string) {
  return updateClientField(clientId, "contactName", value);
}
export async function updateClientPhone(clientId: string, value: string) {
  return updateClientField(clientId, "phone", value);
}
export async function updateClientEmail(clientId: string, value: string) {
  return updateClientField(clientId, "email", value);
}

/** Cote du revendeur : dollars qu'on lui laisse par licence ITCloud, par mois.
 *  Champ vidé (ou 0) = aucune cote. */
export async function updateClientResellerFee(clientId: string, value: string): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const brut = value.trim().replace(/\s|\$/g, "").replace(",", ".");
  const n = brut === "" ? 0 : Number(brut);
  if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error("Cote invalide : un montant par licence par mois, ex. 1,00.");
  const apres = n === 0 ? null : Math.round(n * 100) / 100;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, deletedAt: null },
    select: { id: true, isReseller: true, resellerFee: true },
  });
  if (!client) throw new Error("Client introuvable");
  if (!client.isReseller) throw new Error("La cote se règle sur la fiche d'un revendeur.");
  const avant = client.resellerFee === null ? null : Number(client.resellerFee);
  if (avant === apres) return;

  await prisma.client.update({ where: { id: clientId }, data: { resellerFee: apres } });
  await audit({
    tenantId, userId: session.user.id,
    action: "client.update_reseller_fee", entityType: "Client", entityId: clientId,
    before: { resellerFee: avant },
    after: { resellerFee: apres },
  });
  // La cote change le revenu net de tous ses clients, partout.
  revalidatePath("/", "layout");
}

/** « Ajouter un revendeur » (onglet Revendeurs). Un revendeur est une fiche
 *  client marquée revendeur : si le nom est déjà celui d'un client, sa fiche le
 *  devient ; sinon elle est créée. Les refus reviennent en valeur, pas en
 *  exception : en production Next masque le message d'une erreur lancée. */
export async function ajouterRevendeur(input: {
  nom: string; cote: string; contact: string; telephone: string; courriel: string;
}): Promise<{ ok: true; id: string; nom: string; existant: boolean } | { ok: false; erreur: string }> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const nom = clean(input.nom, 255);
  if (!nom) return { ok: false, erreur: "Le nom du revendeur est requis." };
  const brut = input.cote.trim().replace(/[^0-9.,]/g, "").replace(",", ".");
  const n = brut === "" ? 0 : Number(brut);
  if (!Number.isFinite(n) || n < 0 || n > 1000) return { ok: false, erreur: "Cote invalide : un montant par licence par mois, ex. 1,00." };
  const cote = n === 0 ? null : Math.round(n * 100) / 100;

  const existants = await prisma.client.findMany({
    where: { tenantId, deletedAt: null, companyName: nom },
    select: { id: true, companyName: true, isReseller: true, resellerId: true },
  });
  if (existants.length > 1) {
    return { ok: false, erreur: `${existants.length} clients s'appellent « ${nom} » : change le nom de l'un des deux sur sa fiche, puis réessaie.` };
  }

  let id: string;
  let nomFinal = nom;
  const existant = existants.length === 1;
  if (existant) {
    const c = existants[0];
    if (c.isReseller) return { ok: false, erreur: `« ${c.companyName} » est déjà un revendeur.` };
    if (c.resellerId) return { ok: false, erreur: `« ${c.companyName} » est lui-même facturé via un revendeur : retire d'abord son « Facturé via ».` };
    await prisma.client.update({ where: { id: c.id }, data: { isReseller: true, ...(cote === null ? {} : { resellerFee: cote }) } });
    id = c.id;
    nomFinal = c.companyName;
    await audit({
      tenantId, userId: session.user.id,
      action: "client.mark_reseller", entityType: "Client", entityId: id,
      before: { isReseller: false }, after: { isReseller: true, resellerFee: cote },
    });
  } else {
    const cree = await prisma.client.create({
      data: {
        tenantId, companyName: nom,
        contactName: clean(input.contact), phone: clean(input.telephone, 50), email: clean(input.courriel),
        division: await currentDivision(),
        clientCode: null, status: "ACTIF",
        isReseller: true, resellerFee: cote,
      },
      select: { id: true },
    });
    id = cree.id;
    await audit({
      tenantId, userId: session.user.id,
      action: "client.create_manual", entityType: "Client", entityId: id,
      after: { companyName: nom, source: "ERP", clientCode: null, isReseller: true, resellerFee: cote },
    });
  }
  revalidatePath("/", "layout");
  return { ok: true, id, nom: nomFinal, existant };
}

/** « Facturé via » : rattache le client à un revendeur, ou à personne. */
export async function setClientResellerOf(clientId: string, resellerId: string | null): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, deletedAt: null },
    select: { id: true, resellerId: true, isReseller: true, reseller: { select: { companyName: true } } },
  });
  if (!client) throw new Error("Client introuvable");
  if (client.isReseller && resellerId) throw new Error("Un revendeur ne se facture pas via un autre revendeur.");
  let nom: string | null = null;
  if (resellerId) {
    if (resellerId === clientId) throw new Error("Un client ne peut pas être son propre revendeur.");
    const r = await prisma.client.findFirst({ where: { id: resellerId, tenantId, isReseller: true, deletedAt: null }, select: { companyName: true } });
    if (!r) throw new Error("Revendeur introuvable");
    nom = r.companyName;
  }
  if ((client.resellerId ?? null) === resellerId) return;
  await prisma.client.update({ where: { id: clientId }, data: { resellerId } });
  await audit({
    tenantId, userId: session.user.id,
    action: "client.update_reseller", entityType: "Client", entityId: clientId,
    before: { reseller: client.reseller?.companyName ?? null },
    after: { reseller: nom },
  });
  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/domaines");
}

/** Supprime un client (parti ailleurs) et ses services — suppression douce :
 *  tout reste en base pour l'historique, rien n'apparaît plus dans l'ERP. */
export async function deleteClient(clientId: string): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, deletedAt: null },
    select: {
      id: true, companyName: true, isReseller: true,
      services: { where: { deletedAt: null }, select: { id: true, status: true } },
      _count: { select: { clientsRevendus: { where: { deletedAt: null } } } },
    },
  });
  if (!client) throw new Error("Client introuvable");
  if (client._count.clientsRevendus > 0) {
    throw new Error(`${client.companyName} est le revendeur de ${client._count.clientsRevendus} client(s) : retire-les d'abord (« Facturé via »).`);
  }

  const maintenant = new Date();
  await prisma.$transaction([
    prisma.clientService.updateMany({ where: { clientId, deletedAt: null }, data: { deletedAt: maintenant } }),
    ...client.services.map((s) =>
      prisma.serviceChange.create({
        data: {
          tenantId, serviceId: s.id, changeType: "ANNULATION", field: "deletedAt",
          oldValue: s.status, newValue: { suppression: "client supprimé", client: client.companyName },
          source: "MANUEL", userId: session.user.id,
        },
      }),
    ),
    prisma.client.update({ where: { id: clientId }, data: { deletedAt: maintenant } }),
  ]);
  await audit({
    tenantId, userId: session.user.id,
    action: "client.delete", entityType: "Client", entityId: clientId,
    before: { companyName: client.companyName, services: client.services.length },
    after: { deletedAt: maintenant.toISOString() },
  });
  revalidatePath("/clients");
  revalidatePath("/services");
  revalidatePath("/domaines");
  revalidatePath("/dashboard");
}

export async function createClient(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");

  const companyName = clean(formData.get("companyName"), 255);
  if (!companyName) throw new Error("Le nom de l'entreprise est requis.");

  // Le client naît dans la division où l'utilisateur travaille (Hébergement le
  // plus souvent) — sa fiche l'attend alors dans la bonne liste même sans service.
  const division = await currentDivision();

  const email = clean(formData.get("email"));
  const paymentRaw = clean(formData.get("paymentMethod"));
  const billingRaw = clean(formData.get("billingType"));
  const paymentMethod = PAYMENT_METHODS.includes(paymentRaw as never)
    ? (paymentRaw as (typeof PAYMENT_METHODS)[number])
    : null;
  const billingType = BILLING_TYPES.includes(billingRaw as never)
    ? (billingRaw as (typeof BILLING_TYPES)[number])
    : null;

  const mainDomainId = await domaineOuCreer(
    session.user.tenantId,
    clean(formData.get("domaine")),
  );

  // « C'est mon entreprise » : ses services naîtront à 0 $, sans facturation.
  const internal = formData.get("internal") === "on";

  const created = await prisma.client.create({
    data: {
      tenantId: session.user.tenantId,
      companyName,
      internal,
      mainDomainId,
      contactName: clean(formData.get("contactName")),
      phone: clean(formData.get("phone"), 50),
      email,
      paymentMethod,
      billingType,
      division,
      // ERP seulement : pas de code ITCloud (la synchro ne le touchera pas).
      clientCode: null,
      status: "ACTIF",
    },
  });

  await audit({
    tenantId: session.user.tenantId,
    userId: session.user.id,
    action: "client.create_manual",
    entityType: "Client",
    entityId: created.id,
    after: { companyName, source: "ERP", clientCode: null, internal },
  });

  revalidatePath("/clients");
  redirect(`/clients/${created.id}`);
}

// Marque un client comme « interne » (ma propre entreprise, ex. GOD-INFO). En
// l'activant, on met à 0 le prix de vente de TOUS ses services (on ne se
// facture pas). Réversible (désactiver ne remet pas les anciens prix).
export async function setClientInternal(clientId: string, value: boolean): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  const tenantId = session.user.tenantId;

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId, deletedAt: null },
    select: { id: true, internal: true },
  });
  if (!client) throw new Error("Client introuvable");

  await prisma.client.update({
    where: { id: clientId },
    data: { internal: value },
  });

  // À l'activation : on remet à 0 le prix de vente de ses services (interne =
  // pas de facturation). Le coût reste inchangé.
  if (value) {
    await prisma.clientService.updateMany({
      where: { tenantId, clientId, deletedAt: null },
      data: { unitPrice: "0" },
    });
  }

  await audit({
    tenantId,
    userId: session.user.id,
    action: "client.set_internal",
    entityType: "Client",
    entityId: clientId,
    before: { internal: client.internal },
    after: { internal: value },
  });

  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/clients");
}
