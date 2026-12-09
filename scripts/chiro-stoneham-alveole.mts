// Chiropratique Stoneham : seule la licence « M365 Business Std (no Teams) »
// passe par Alvéole Média (facture 2026-0293, avec le rabais revendeur) ; la
// sauvegarde et les antivirus sont facturés directement à Myriam Vézina, sans
// rabais (Keven, 2026-12-08). « Facturé via » vaut pour tout un client : la
// licence part donc sur sa propre fiche, rattachée à Alvéole Média.
//
// La synchronisation ITCloud retrouve un service par sa clé (matchKey), pas
// par son client : la licence reste suivie après le déplacement.
//
//   npx tsx --env-file=.env scripts/chiro-stoneham-alveole.mts            (à blanc)
//   npx tsx --env-file=.env scripts/chiro-stoneham-alveole.mts --appliquer
import { prisma } from "@/infrastructure/db/prisma";

const APPLIQUER = process.argv.includes("--appliquer");
const NOM = "CHIROPRATIQUE STONEHAM";
const NOUVEAU = "CHIROPRATIQUE STONEHAM (Alvéole)";
const PRIX_FACTURE = 17; // $ par mois, facture 2026-0293
const MOIS: Record<string, number> = { MENSUEL: 1, TRIMESTRIEL: 3, ANNUEL: 12 };

const origine = await prisma.client.findFirstOrThrow({
  where: { companyName: NOM, deletedAt: null },
  select: { id: true, tenantId: true, contactName: true, phone: true, email: true, urgencyDays: true },
});
const alveole = await prisma.client.findFirstOrThrow({
  where: { tenantId: origine.tenantId, companyName: "Alvéole Média", isReseller: true, deletedAt: null },
  select: { id: true },
});
const dejaLa = await prisma.client.findFirst({ where: { tenantId: origine.tenantId, companyName: NOUVEAU, deletedAt: null }, select: { id: true } });
const licences = await prisma.clientService.findMany({
  where: { clientId: origine.id, deletedAt: null, status: "ACTIF", product: { name: { startsWith: "M365 Business Std (no Teams)" } } },
  select: { id: true, unitPrice: true, quantity: true, lastQbInvoiceNo: true, product: { select: { name: true, billingCycle: true } } },
});

if (dejaLa && licences.length === 0) {
  console.log("Déjà fait : la fiche existe et la licence n'est plus sur la fiche d'origine.");
} else {
  if (licences.length !== 1) throw new Error(`${licences.length} licence(s) trouvée(s) : je n'y touche pas.`);
  const s = licences[0];
  const mois = MOIS[s.product.billingCycle] ?? 1;
  console.log(`Fiche « ${NOUVEAU} », facturée via Alvéole Média${dejaLa ? " (existe déjà)" : " (à créer)"}`);
  console.log(`→ ${s.product.name} ×${s.quantity}, facture ${s.lastQbInvoiceNo} : ${(Number(s.unitPrice) / mois).toFixed(2)} $ → ${PRIX_FACTURE.toFixed(2)} $ /mois, déplacée sur cette fiche`);
  if (APPLIQUER) {
    const cible = dejaLa ?? await prisma.client.create({
      data: {
        tenantId: origine.tenantId, companyName: NOUVEAU, division: "ITCLOUD", resellerId: alveole.id,
        contactName: origine.contactName, phone: origine.phone, email: origine.email, urgencyDays: origine.urgencyDays,
      },
      select: { id: true },
    });
    const ancien = s.unitPrice.toString();
    const nouveau = (PRIX_FACTURE * mois).toFixed(4);
    await prisma.$transaction([
      prisma.clientService.update({ where: { id: s.id }, data: { clientId: cible.id, unitPrice: nouveau } }),
      ...(ancien === nouveau ? [] : [prisma.serviceChange.create({
        data: { tenantId: origine.tenantId, serviceId: s.id, changeType: "PRIX", field: "unitPrice", oldValue: ancien, newValue: nouveau, source: "MANUEL" },
      })]),
    ]);
    console.log("Fait.");
  } else console.log("À blanc : rien n'a été écrit. Relancer avec --appliquer.");
}
await prisma.$disconnect();
