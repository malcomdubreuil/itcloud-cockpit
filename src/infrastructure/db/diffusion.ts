import { randomBytes } from "node:crypto";
import { prisma } from "@/infrastructure/db/prisma";
import { emailValide, type CategorieDiffusion, type ContactChoisissable } from "@/lib/diffusion";

/** Jeton du lien de désabonnement : imprévisible et permanent. */
export function nouveauJeton(): string {
  return randomBytes(24).toString("base64url");
}

/** Remet une personne dans la liste. La marque « désabonné » des campagnes
 *  passées tombe aussi : sans ça, leurs pages la diraient encore partie. */
export async function reabonner(contactId: string, source: string): Promise<void> {
  await prisma.$transaction([
    prisma.mailingContact.update({
      where: { id: contactId },
      data: { unsubscribedAt: null, consent: "EXPRES", consentSource: source, consentAt: new Date() },
    }),
    prisma.mailingDelivery.updateMany({
      where: { contactId, unsubscribedAt: { not: null } },
      data: { unsubscribedAt: null },
    }),
  ]);
}

/** Met dans la liste le courriel de toute fiche client qui n'y est pas encore
 *  — revendeurs et leurs clients compris. Fait à l'ouverture des pages de
 *  diffusion : plus de bouton « Importer » à ne pas oublier. Une adresse déjà
 *  connue n'est jamais retouchée, même retirée ou désabonnée. */
export async function completerAbonnes(tenantId: string): Promise<void> {
  const [clients, connus] = await Promise.all([
    prisma.client.findMany({
      where: { tenantId, deletedAt: null, email: { not: null } },
      select: { id: true, email: true, contactName: true, companyName: true },
    }),
    prisma.mailingContact.findMany({ where: { tenantId }, select: { email: true } }),
  ]);
  const vus = new Set(connus.map((c) => c.email.toLowerCase()));
  const nouveaux = clients.flatMap((c) => {
    const email = (c.email ?? "").trim().toLowerCase();
    if (!emailValide(email) || vus.has(email)) return [];
    vus.add(email);
    return [{
      tenantId, clientId: c.id, email, name: c.contactName || c.companyName,
      // Client actif = consentement tacite (LCAP), valable 2 ans après la
      // dernière transaction. La source est tracée pour la preuve.
      consent: "TACITE", consentSource: "import ERP", consentAt: new Date(), unsubToken: nouveauJeton(),
    }];
  });
  if (nouveaux.length) await prisma.mailingContact.createMany({ data: nouveaux, skipDuplicates: true });
}

// Les abonnés JOIGNABLES et leurs catégories, déduites des services actifs de
// leur client : aucune liste à tenir à la main. Un désabonné n'est même pas
// proposé.
//
// ITCloud se classe par groupe de produits ; l'hébergement n'a qu'un groupe
// (« Autre »), donc on y prend le produit : nom de domaine, site web, DNS…
export async function contactsChoisissables(tenantId: string): Promise<{
  contacts: ContactChoisissable[];
  categories: CategorieDiffusion[];
}> {
  await completerAbonnes(tenantId);
  const [contacts, services] = await Promise.all([
    prisma.mailingContact.findMany({
      where: { tenantId, deletedAt: null, active: true, unsubscribedAt: null, bouncedAt: null, consent: { not: "RETIRE" } },
      orderBy: { email: "asc" },
      select: {
        id: true, email: true, name: true, clientId: true,
        client: { select: { companyName: true, reseller: { select: { companyName: true } } } },
      },
    }),
    prisma.clientService.findMany({
      where: { deletedAt: null, status: "ACTIF", client: { tenantId, deletedAt: null } },
      select: {
        clientId: true,
        client: { select: { email: true } },
        product: { select: { name: true, group: true, division: true } },
      },
    }),
  ]);

  const parClient = new Map<string, Set<string>>();
  const parCourriel = new Map<string, Set<string>>();
  const categories = new Map<string, CategorieDiffusion>();
  const ajouter = (m: Map<string, Set<string>>, k: string, v: string[]) => {
    const s = m.get(k) ?? new Set<string>();
    v.forEach((x) => s.add(x));
    m.set(k, s);
  };
  for (const s of services) {
    const heb = s.product.division === "HEBERGEMENT";
    const label = heb ? s.product.name : (s.product.group ?? "Autre");
    const division = heb ? "HEBERGEMENT" : "ITCLOUD";
    const cle = `${division}:${label}`;
    if (!categories.has(cle)) categories.set(cle, { cle, division, label, nombre: 0 });
    ajouter(parClient, s.clientId, [division, cle]);
    // Deux fiches peuvent partager un courriel alors que l'abonné n'est
    // rattaché qu'à une seule : ses produits sont ceux des deux.
    if (s.client.email) ajouter(parCourriel, s.client.email.trim().toLowerCase(), [division, cle]);
  }

  const liste = contacts.map((c) => {
    const cats = new Set([...(c.clientId ? (parClient.get(c.clientId) ?? []) : []), ...(parCourriel.get(c.email.toLowerCase()) ?? [])]);
    for (const k of cats) {
      const cat = categories.get(k);
      if (cat) cat.nombre++;
    }
    return {
      id: c.id, email: c.email, name: c.name,
      client: c.client?.companyName ?? null,
      via: c.client?.reseller?.companyName ?? null,
      categories: [...cats],
    };
  });
  return {
    contacts: liste,
    categories: [...categories.values()].filter((c) => c.nombre > 0).sort((a, b) => b.nombre - a.nombre),
  };
}
