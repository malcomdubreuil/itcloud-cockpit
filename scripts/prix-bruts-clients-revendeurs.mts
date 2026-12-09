// Remet au prix FACTURÉ les services ITCloud des clients de revendeurs dont le
// prix avait été saisi net de la cote (2026-12-08).
//
// Le fichier Excel notait ces services au prix net : 6,40 $ pour un Exchange
// Online vendu 7,40 $ avec 1 $ de rabais revendeur. L'ERP sait maintenant la
// cote du revendeur (Client.resellerFee) et la déduit lui-même ; le prix du
// service doit donc être celui de la facture, sinon la cote sortirait deux
// fois — et la facture reconstruite partirait à 6,40 $ − 1 $.
//
// Chaque ligne ci-dessous a été vérifiée sur la dernière facture QuickBooks du
// client (numéro à droite) : prix facturé = prix de l'ERP + 1 $, suivi d'une
// ligne « Rabais pour les revendeur ». Ce qui ne collait pas n'y est pas :
// SOS GROSSESSE (Business Standard OBNL, 9,00 $ contre 9,49 $ facturé),
// MANIF D'ART (2,95 $ et 8,00 $ contre 5,00 $ et 10,00 $ facturés), et les
// services déjà au prix facturé (Business Standard à 21 $, Fabien L'Heureux…).
//
//   npx tsx --env-file=.env scripts/prix-bruts-clients-revendeurs.mts            (à blanc)
//   npx tsx --env-file=.env scripts/prix-bruts-clients-revendeurs.mts --appliquer
import { prisma } from "@/infrastructure/db/prisma";

const APPLIQUER = process.argv.includes("--appliquer");
const MOIS: Record<string, number> = { MENSUEL: 1, TRIMESTRIEL: 3, ANNUEL: 12 };

// [début du nom du client, début du nom du produit, prix net saisi, prix facturé, facture témoin]
const CORRECTIONS: [string, string, number, number, string][] = [
  ["8729794 CANADA RESTO LBP", "Microsoft 365 Business Standard", 20, 21, "2026-0828"],
  ["8729794 CANADA RESTO LBP", "M365 Business Basic P1Y-A", 10.5, 11.5, "2026-0828"],
  ["8729794 CANADA RESTO LBP", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "GI-2026-158"],
  ["AUDREY ROY", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0812"],
  ["BELLEMARE AVOCAT", "M365 Business Premium P1Y-A", 30.8, 31.8, "GI-2026-082"],
  ["BELLEMARE AVOCAT", "Bitdefender Cloud Security", 4, 5, "2026-0221"],
  ["BELLEMARE AVOCAT", "Microsoft 365 Backup | Total Protection", 7.95, 8.95, "2026-0221"],
  ["BELLEPROS", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0595"],
  ["BOSK VELO CAFE", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0383"],
  // Business Standard : 19 $ sur la facture de mai, 21 $ depuis la hausse de
  // Microsoft (toutes les factures depuis juillet) ; l'ERP avait 21 − 1.
  ["BOSK VELO CAFE", "M365 Business Std P1Y-A", 20, 21, "2026-0383 (19 $ avant la hausse)"],
  ["BUCHE ENERGIE", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0366"],
  ["CHIROPRATIQUE DU PORTAGE", "M365 Business Std (no Teams) P1Y-A", 16, 17, "2026-0628"],
  ["CONSEIL REGIONAL DE L'ENVIRONNEMENT", "M365 Business Premium (Nonprofit) P1Y-A", 9.5, 10.5, "2026-0953"],
  ["CONSEIL REGIONAL DE L'ENVIRONNEMENT", "Bitdefender Cloud Security", 3, 4, "2026-0953"],
  ["CONSEIL REGIONAL DE L'ENVIRONNEMENT", "M365 Business Basic Donation", 4, 5, "2026-0953"],
  ["CONTINENTAL AUTO EXPORT", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "GI-2026-157"],
  ["FRANCOIS BORDERON", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "GI-2026-003"],
  ["GESKAR", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-1056"],
  ["GESKOM SK INC.", "M365 Business Basic P1Y-A", 9.1, 10.1, "2026-0409"],
  ["JACK SALOON", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0705"],
  ["JACKSALOONDIX30", "M365 Business Std P1Y-A", 20, 21, "GI-2026-004"],
  ["JACKSALOONDIX30", "M365 Business Basic P1Y-A", 10.5, 11.5, "GI-2026-004"],
  ["JASON DUBOIS", "Planner Plan 1 P1Y-A", 14.6, 15.6, "2026-0312"],
  ["JASON DUBOIS", "M365 Business Basic P1Y-A", 9.1, 10.1, "2026-0226"],
  ["JASON DUBOIS", "Bitdefender Cloud Security", 4, 5, "2026-0226"],
  ["MANOIR DES MAJESTES", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0788"],
  ["METSA-ARBORICULTURE", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2025-1407"],
  ["PARADISELECTRICIEN", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0903"],
  ["SANDRA BEAUSOLEIL-AUCLAIR", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0742"],
  ["SERGE BOURDEAU", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-1166"],
  ["SONIA LUPIEN", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2025-1401"],
  ["SOS GROSSESSE", "M365 Business Basic Donation", 3, 4, "2026-1058"],
  ["SOS GROSSESSE", "Bitdefender Cloud Security", 3, 4, "2026-1058"],
  ["SPORT RADICAL", "Bitdefender Cloud Security", 4, 5, "GI-2026-231"],
  ["SPORT RADICAL", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "GI-2026-231"],
  ["SPORT RADICAL", "M365 Business Std P1Y-A", 20, 21, "GI-2026-231"],
  ["SYLVIE LANGEVIN", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0711"],
  ["VLADIMIR BLAIN", "Exchange Online (Plan 1) P1Y-A", 6.4, 7.4, "2026-0294"],
];

const services = await prisma.clientService.findMany({
  where: { deletedAt: null, status: "ACTIF", product: { division: "ITCLOUD" }, client: { resellerId: { not: null }, deletedAt: null } },
  select: {
    id: true, tenantId: true, quantity: true, unitPrice: true,
    product: { select: { name: true, billingCycle: true } },
    client: { select: { companyName: true, reseller: { select: { resellerFee: true } } } },
  },
});

const egal = (a: number, b: number) => Math.abs(a - b) < 0.005;
let faits = 0, dejaBons = 0, refus = 0;
for (const [client, produit, net, facture, temoin] of CORRECTIONS) {
  const cibles = services.filter((s) => s.client.companyName.startsWith(client) && s.product.name.startsWith(produit)
    // « JACK SALOON » ne doit pas attraper « JACKSALOONDIX30 », ni l'inverse.
    && (s.client.companyName === client || s.client.companyName.startsWith(`${client} `)));
  if (cibles.length !== 1) { console.log(`! ${client} · ${produit} : ${cibles.length} service(s), ignoré`); refus++; continue; }
  const s = cibles[0];
  const mois = MOIS[s.product.billingCycle] ?? 1;
  const actuel = Number(s.unitPrice) / mois;
  const cote = Number(s.client.reseller?.resellerFee ?? 0);
  if (egal(actuel, facture)) { dejaBons++; continue; }
  if (!egal(actuel, net) || !egal(facture - net, cote)) {
    console.log(`! ${client} · ${produit} : prix actuel ${actuel.toFixed(2)} $ (attendu ${net.toFixed(2)} $), cote ${cote} — laissé tel quel`);
    refus++;
    continue;
  }
  console.log(`→ ${client} · ${produit} ×${s.quantity} : ${net.toFixed(2)} $ → ${facture.toFixed(2)} $ /mois (facture ${temoin})`);
  if (APPLIQUER) {
    const ancien = s.unitPrice.toString();
    const nouveau = (facture * mois).toFixed(4);
    await prisma.$transaction([
      prisma.clientService.update({ where: { id: s.id }, data: { unitPrice: nouveau } }),
      prisma.serviceChange.create({
        data: { tenantId: s.tenantId, serviceId: s.id, changeType: "PRIX", field: "unitPrice", oldValue: ancien, newValue: nouveau, source: "MANUEL" },
      }),
    ]);
  }
  faits++;
}
console.log(`\n${APPLIQUER ? "Corrigés" : "À corriger"} : ${faits} · déjà au prix facturé : ${dejaBons} · laissés : ${refus}${APPLIQUER ? "" : "\nÀ blanc : rien n'a été écrit. Relancer avec --appliquer."}`);
await prisma.$disconnect();
