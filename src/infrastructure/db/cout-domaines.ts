import { prisma } from "@/infrastructure/db/prisma";
import { estNomDeDomaine, extensionDe } from "@/lib/domaine";

// CE QUE COÛTE UN NOM DE DOMAINE, SELON SA FIN (2026-12-29).
//
// Un .com, un .ca et un .quebec ne coûtent pas le même prix. Le prix par type
// vit dans DomainCost et se règle dans la page Coûts ; il est recopié dans
// ClientService.unitCost, que tous les calculs de profit lisent déjà. Un type
// sans prix prend le coûtant du produit « Réservation nom de domaine ».

/** Le coût d'un service à sa création ou quand son domaine change. */
export async function coutDuService(
  tenantId: string,
  produit: { name: string; partnerCost: { toString(): string } },
  domaine: string | null | undefined,
): Promise<string> {
  const defaut = produit.partnerCost.toString();
  const extension = extensionDe(domaine);
  if (!estNomDeDomaine(produit.name) || !extension) return defaut;
  const prix = await prisma.domainCost.findUnique({
    where: { tenantId_extension: { tenantId, extension } },
    select: { prixAnnuel: true },
  });
  return prix ? prix.prixAnnuel.toString() : defaut;
}

/** Les réservations de nom de domaine, avec leur extension ("" = domaine non
 *  inscrit sur le service). */
export async function servicesDeDomaine(tenantId: string) {
  const services = await prisma.clientService.findMany({
    where: { tenantId, deletedAt: null, product: { division: "HEBERGEMENT", name: { contains: "nom de domaine" } } },
    select: {
      id: true, productId: true, quantity: true, status: true, billingMode: true, unitCost: true,
      domain: { select: { name: true } },
      client: { select: { id: true, companyName: true } },
    },
  });
  return services.map((s) => ({ ...s, extension: extensionDe(s.domain?.name) }));
}
