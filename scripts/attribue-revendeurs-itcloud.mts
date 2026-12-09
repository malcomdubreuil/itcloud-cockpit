// Rattache les clients ITCloud à leur revendeur (2026-12-08).
//
// D'où vient la liste : pour chaque client ITCloud actif, le numéro de sa
// dernière facture QuickBooks a été relu dans les deux compagnies. Quand la
// facture est adressée à un revendeur (Forte Développement, Alvéole Média,
// Acxzon, Maxime Cliche) et porte la ligne « Rabais pour les revendeur »
// (12 × −1 $ sous chaque licence), le client est à lui. Les notes du fichier
// Excel (« Revendeur Forte Développement », « Facturer à Benjamin Forte »,
// « Maxime Cliche Revendeur ») disent la même chose.
//
//   npx tsx --env-file=.env scripts/attribue-revendeurs-itcloud.mts            (à blanc)
//   npx tsx --env-file=.env scripts/attribue-revendeurs-itcloud.mts --appliquer
import { prisma } from "@/infrastructure/db/prisma";

const APPLIQUER = process.argv.includes("--appliquer");
const COTE = 1; // $ par licence par mois, chez les quatre

// Revendeur → ses clients (nom exact de la fiche de l'ERP).
const ATTRIBUTION: Record<string, string[]> = {
  "Forte Développement": [
    "8729794 CANADA RESTO LBP (1730-pfmhq)", "AUDREY ROY", "BELLEPROS", "BOSK VELO CAFE", "BUCHE ENERGIE",
    "CONTINENTAL AUTO EXPORT", "FRANCOIS BORDERON", "GESKAR", "GESTION DANIEL COTE INC", "JACK SALOON",
    "JACKSALOONDIX30", "JASON DUBOIS", "MANOIR DES MAJESTES  ET L'ELEVAGE ANDRADE", "METSA-ARBORICULTURE",
    "PARADISELECTRICIEN", "SANDRA BEAUSOLEIL-AUCLAIR", "SERGE BOURDEAU", "SOS GROSSESSE", "SPORT RADICAL",
    "SYLVIE LANGEVIN", "VLADIMIR BLAIN",
  ],
  "Alvéole Média": [
    // CHIROPRATIQUE STONEHAM est laissé de côté : une seule de ses quatre
    // lignes passe par Alvéole (2026-0293), le reste est facturé directement.
    "CHIROPRATIQUE DU PORTAGE", "CONSEIL REGIONAL DE L'ENVIRONNEMENT CHAUDIERE-APPALACHES", "FABIEN L'HEUREUX", "MANIF D'ART",
  ],
  Acxzon: ["BELLEMARE AVOCAT", "DEVLOP", "GESKOM SK INC."],
  "Maxime Cliche": ["SONIA LUPIEN"],
};

const tenant = await prisma.client.findFirstOrThrow({ where: { companyName: "Forte Développement", deletedAt: null }, select: { tenantId: true } });
const tenantId = tenant.tenantId;
let rattaches = 0;

for (const [nomRevendeur, clients] of Object.entries(ATTRIBUTION)) {
  const fiches = await prisma.client.findMany({
    where: { tenantId, deletedAt: null, companyName: nomRevendeur },
    select: { id: true, isReseller: true, resellerFee: true, resellerId: true },
  });
  if (fiches.length > 1) throw new Error(`Plusieurs fiches « ${nomRevendeur} » : je ne devine pas.`);
  let revendeur = fiches[0];
  if (!revendeur) {
    console.log(`+ fiche à créer : ${nomRevendeur} (revendeur, ITCloud)`);
    if (APPLIQUER) {
      revendeur = await prisma.client.create({
        data: { tenantId, companyName: nomRevendeur, division: "ITCLOUD", isReseller: true, resellerFee: COTE },
        select: { id: true, isReseller: true, resellerFee: true, resellerId: true },
      });
    }
  } else {
    if (revendeur.resellerId) throw new Error(`« ${nomRevendeur} » est lui-même facturé via un revendeur.`);
    const dejaBon = revendeur.isReseller && revendeur.resellerFee !== null;
    console.log(`${dejaBon ? "=" : "~"} ${nomRevendeur} : revendeur=${revendeur.isReseller}, cote=${revendeur.resellerFee ?? "aucune"}${dejaBon ? "" : ` → revendeur, cote ${COTE} $`}`);
    if (APPLIQUER && !dejaBon) {
      await prisma.client.update({ where: { id: revendeur.id }, data: { isReseller: true, resellerFee: revendeur.resellerFee ?? COTE } });
    }
  }

  for (const nom of clients) {
    const trouves = await prisma.client.findMany({
      where: { tenantId, deletedAt: null, companyName: nom },
      select: { id: true, isReseller: true, resellerId: true, _count: { select: { services: { where: { deletedAt: null, status: "ACTIF", product: { division: "ITCLOUD" } } } } } },
    });
    if (trouves.length !== 1) { console.log(`  ! ${nom} : ${trouves.length} fiche(s), ignoré`); continue; }
    const c = trouves[0];
    if (c.isReseller) { console.log(`  ! ${nom} : est lui-même revendeur, ignoré`); continue; }
    if (c.resellerId) { console.log(`  = ${nom} : déjà rattaché${revendeur && c.resellerId === revendeur.id ? "" : " À UN AUTRE revendeur, laissé tel quel"}`); continue; }
    console.log(`  → ${nom} (${c._count.services} service(s) ITCloud)`);
    if (APPLIQUER && revendeur) {
      await prisma.client.update({ where: { id: c.id }, data: { resellerId: revendeur.id } });
      rattaches++;
    }
  }
}

console.log(APPLIQUER ? `\nFait : ${rattaches} client(s) rattaché(s).` : "\nÀ blanc : rien n'a été écrit. Relancer avec --appliquer.");
await prisma.$disconnect();
