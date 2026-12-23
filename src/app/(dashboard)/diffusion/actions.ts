"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { assertCan } from "@/application/policies/can";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { nouveauJeton } from "@/infrastructure/db/diffusion";
import { emailValide } from "@/lib/diffusion";
import { tenter } from "@/lib/tenter";

// Liste de diffusion — abonnés. Aucun envoi ici : cette étape ne fait que
// constituer et entretenir la liste (livraison 1).

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  assertCan(session.user, "clients:write");
  return session.user;
}


async function ajouterContactInterne(formData: FormData): Promise<void> {
  const user = await requireUser();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim().slice(0, 191);
  const role = String(formData.get("role") ?? "").trim().slice(0, 100);
  const clientId = String(formData.get("clientId") ?? "").trim();

  if (!emailValide(email)) throw new Error("Adresse courriel invalide");

  const existant = await prisma.mailingContact.findFirst({
    where: { tenantId: user.tenantId, email },
    select: { id: true, deletedAt: true, unsubscribedAt: true },
  });
  if (existant?.unsubscribedAt) {
    throw new Error("Cette personne s'est désabonnée : elle seule peut se réabonner.");
  }
  if (existant && !existant.deletedAt) throw new Error("Cette adresse est déjà dans la liste.");

  // Une adresse supprimée puis rajoutée reprend sa fiche (et son historique).
  const created = await prisma.mailingContact.upsert({
    where: { tenantId_email: { tenantId: user.tenantId, email } },
    update: { deletedAt: null, active: true, clientId: clientId || null, name: name || null, role: role || null },
    create: {
      tenantId: user.tenantId,
      clientId: clientId || null,
      email,
      name: name || null,
      role: role || null,
      consent: "TACITE",
      consentSource: "manuel",
      consentAt: new Date(),
      unsubToken: nouveauJeton(),
    },
    select: { id: true },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.contact_create",
    entityType: "MailingContact",
    entityId: created.id,
    after: { email, clientId: clientId || null },
  });

  revalidatePath("/diffusion");
}

/** Désabonne / réabonne à la main. Le retrait est toujours possible ; le
 *  réabonnement exige d'assumer un consentement — on le trace comme tel. */
async function basculerAbonnementInterne(contactId: string, abonner: boolean): Promise<void> {
  const user = await requireUser();
  const contact = await prisma.mailingContact.findFirst({
    where: { id: contactId, tenantId: user.tenantId, deletedAt: null },
    select: { id: true, email: true, consent: true, unsubscribedAt: true },
  });
  if (!contact) throw new Error("Contact introuvable");

  await prisma.mailingContact.update({
    where: { id: contact.id },
    data: abonner
      ? {
          unsubscribedAt: null,
          consent: "EXPRES",
          consentSource: "réabonnement manuel",
          consentAt: new Date(),
        }
      : { unsubscribedAt: new Date(), consent: "RETIRE" },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: abonner ? "mailing.resubscribe" : "mailing.unsubscribe",
    entityType: "MailingContact",
    entityId: contact.id,
    before: { consent: contact.consent },
    after: { consent: abonner ? "EXPRES" : "RETIRE", email: contact.email },
  });

  revalidatePath("/diffusion");
}

async function supprimerContactInterne(contactId: string): Promise<void> {
  const user = await requireUser();
  const contact = await prisma.mailingContact.findFirst({
    where: { id: contactId, tenantId: user.tenantId, deletedAt: null },
    select: { id: true, email: true },
  });
  if (!contact) throw new Error("Contact introuvable");

  await prisma.mailingContact.update({
    where: { id: contact.id },
    data: { deletedAt: new Date(), active: false },
  });

  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "mailing.contact_delete",
    entityType: "MailingContact",
    entityId: contact.id,
    before: { email: contact.email },
  });

  revalidatePath("/diffusion");
}

export async function ajouterContact(formData: FormData) {
  return tenter(() => ajouterContactInterne(formData));
}

export async function basculerAbonnement(contactId: string, abonner: boolean) {
  return tenter(() => basculerAbonnementInterne(contactId, abonner));
}

export async function supprimerContact(contactId: string) {
  return tenter(() => supprimerContactInterne(contactId));
}
