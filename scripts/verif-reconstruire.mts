// Éprouve le module de reconstruction à sec — aucun accès à QuickBooks ni à la
// base. Chaque cas est une règle de Keven ; si l'un échoue, le script sort en
// erreur et dit lequel.
//
//   npx tsx scripts/verif-reconstruire.mts

import {
  reconstruire,
  texteEngagement,
  trierLignesTexte,
  type Correspondances,
  type ServiceAFacturer, lireRabaisLignes, creditsPonctuels } from "@/infrastructure/quickbooks/reconstruire";

let echecs = 0;
function verifie(nom: string, condition: boolean, detail?: unknown) {
  console.log((condition ? "ok    " : "ECHEC ") + nom + (condition || detail === undefined ? "" : "   -> " + JSON.stringify(detail)));
  if (!condition) echecs++;
}

const svc = (p: Partial<ServiceAFacturer> & { id: string }): ServiceAFacturer => ({
  productId: "p-std",
  productName: "M365 Business Std P1Y-A",
  quantity: 1,
  unitPrice: 252,
  billingCycle: "ANNUEL",
  monthlyBilling: false,
  factureAuMois: false,
  commitmentEndDate: new Date("2026-10-31T00:00:00Z"),
  ...p,
});

const corr = (): Correspondances => ({
  articleParProduit: new Map([
    ["p-std", { id: "34", nom: "Microsoft 365:M365 Business Std P1Y-A", prixUnitaire: 252 }],
    ["p-heb", { id: "64", nom: "Hébergement Web:Hébergement Site Web", prixUnitaire: 11 }],
    ["p-dom", { id: "65", nom: "Hébergement Web:Réservation nom de domaine", prixUnitaire: 20.99 }],
  ]),
  client: { id: "710", nom: "Pclogic Inc." },
  taxCode: { id: "9", nom: "TPS/TVQ QC - 9,975" },
  terme: { id: "1000000004", nom: "Net 30" },
});

const source = {
  txnDate: "2025-10-15",
  dueDate: "2025-11-14",
  memo: "Merci. Prochaine facturation 15-10-2026.",
  ligneFacturation: "Facturation du 01-11-2025 au 31-10-2026",
  lignesTexte: ["N.B. Nous ne sommes pas responsable des pertes de données"],
  avaitTaxe: true,
};

// ── 1. Trois licences identiques : trois lignes qté 1, UNE ligne d'engagement.
{
  const r = reconstruire({
    services: [svc({ id: "a", quantity: 3 })],
    correspondances: corr(), source, txnDate: "2026-10-15", docNumber: "2026-0001", unite: "year",
  });
  verifie("1. réussite", r.ok, r);
  if (r.ok) {
    const lignes = r.payload.Line as { DetailType: string; Description?: string; SalesItemLineDetail?: { Qty: number } }[];
    const articles = lignes.filter((l) => l.DetailType === "SalesItemLineDetail");
    const engagements = lignes.filter((l) => /^Engagement/.test(l.Description ?? ""));
    verifie("1. trois lignes d'article", articles.length === 3, articles.length);
    verifie("1. chacune à quantité 1", articles.every((l) => l.SalesItemLineDetail?.Qty === 1));
    verifie("1. la description est le nom du produit", articles.every((l) => l.Description === "M365 Business Std P1Y-A"), articles[0]);
    verifie("1. une seule ligne d'engagement", engagements.length === 1, engagements);
    verifie("1. engagement = l'année qui se termine à la date d'ITCloud", engagements[0]?.Description === "Engagement 2025-11-01→2026-10-31", engagements[0]);
    verifie("1. l'engagement suit les trois lignes", lignes.findIndex((l) => /^Engagement/.test(l.Description ?? "")) === 3);
    verifie("1. total 3 × 252", r.total === 756, r.total);
    verifie("1. aucun écart de prix", r.avertissements.length === 0, r.avertissements);
  }
}

// ── 2. Deux dates d'engagement différentes → deux blocs, deux lignes d'engagement.
{
  const r = reconstruire({
    services: [
      svc({ id: "a", quantity: 2 }),
      svc({ id: "b", quantity: 1, commitmentEndDate: new Date("2027-02-28T00:00:00Z") }),
    ],
    correspondances: corr(), source, txnDate: "2026-10-15", docNumber: "2026-0002", unite: "year",
  });
  verifie("2. réussite", r.ok);
  if (r.ok) {
    const eng = (r.payload.Line as { Description?: string }[]).filter((l) => /^Engagement/.test(l.Description ?? ""));
    verifie("2. deux lignes d'engagement", eng.length === 2, eng);
    verifie("2. la seconde se termine le 28 février", eng[1]?.Description === "Engagement 2026-03-01→2027-02-28", eng[1]);
  }
}

// ── 3. Hébergement « au mois × 12 » avec domaine, et paliers de prix.
{
  const r = reconstruire({
    services: [
      svc({ id: "h", productId: "p-heb", productName: "Hébergement Site Web", unitPrice: 179.88, factureAuMois: true, commitmentEndDate: null, renewalDate: new Date("2026-11-01T00:00:00Z"), domaine: "carllambert.ca", sansEngagement: true }),
      svc({ id: "d", productId: "p-dom", productName: "Réservation nom de domaine", unitPrice: 20.99, commitmentEndDate: null, renewalDate: new Date("2026-11-01T00:00:00Z"), domaine: "carllambert.ca", sansEngagement: true }),
    ],
    correspondances: corr(), source, txnDate: "2026-10-15", docNumber: "2026-0003", unite: "year",
  });
  verifie("3. réussite", r.ok, r);
  if (r.ok) {
    const lignes = r.payload.Line as { DetailType: string; Description?: string; Amount?: number; SalesItemLineDetail?: { Qty: number; UnitPrice: number } }[];
    const heb = lignes[0];
    verifie("3. hébergement : 12 × 14,99", heb.SalesItemLineDetail?.Qty === 12 && heb.SalesItemLineDetail?.UnitPrice === 14.99, heb);
    verifie("3. montant 179,88", heb.Amount === 179.88, heb.Amount);
    verifie("3. le domaine suit la ligne", lignes[1].Description === "carllambert.ca", lignes[1]);
    verifie("3. domaine : 1 × 20,99", lignes[2].SalesItemLineDetail?.Qty === 1 && lignes[2].SalesItemLineDetail?.UnitPrice === 20.99, lignes[2]);
    verifie("3. écart de prix signalé (14,99 ≠ 11,00)", r.avertissements.length === 1 && /14.99/.test(r.avertissements[0]), r.avertissements);
    verifie("3. hébergement : aucune ligne d'engagement, même avec une échéance", !lignes.some((l) => /^Engagement/.test(l.Description ?? "")), lignes);
    const periode = lignes.find((l) => /^Facturation/.test(l.Description ?? ""));
    verifie("3. période d'un an depuis l'échéance", periode?.Description === "Facturation du 01-11-2026 au 31-10-2027", periode);
    verifie("3. la période est après les articles", lignes.indexOf(periode!) > 2);
    verifie("3. N.B. reconduit en dernier", lignes[lignes.length - 1].Description?.startsWith("N.B."));
    const memo = (r.payload.CustomerMemo as { value: string }).value;
    verifie("3. message avancé d'un an", memo === "Merci. Prochaine facturation 15-10-2027.", memo);
    verifie("3. échéance = même délai (30 j)", r.payload.DueDate === "2026-11-14", r.payload.DueDate);
    verifie("3. client, taxe, terme de la nouvelle compagnie", (r.payload.CustomerRef as { value: string }).value === "710" && (r.payload.TxnTaxDetail as { TxnTaxCodeRef: { value: string } }).TxnTaxCodeRef.value === "9" && (r.payload.SalesTermRef as { value: string }).value === "1000000004");
  }
}

// ── 4. Facture mensuelle : la période avance d'un mois.
{
  const r = reconstruire({
    services: [svc({ id: "m", billingCycle: "MENSUEL", unitPrice: 21, commitmentEndDate: new Date("2026-10-31T00:00:00Z") })],
    correspondances: corr(),
    source: { ...source, ligneFacturation: "Facturation du 01-10-2026 au 31-10-2026" },
    txnDate: "2026-10-15", docNumber: "2026-0004", unite: "month",
  });
  verifie("4. réussite", r.ok);
  if (r.ok) {
    const lignes = r.payload.Line as { Description?: string }[];
    verifie("4. période +1 mois", lignes.some((l) => l.Description === "Facturation du 01-11-2026 au 30-11-2026"), lignes);
    verifie("4. engagement d'un mois, jusqu'à la date d'ITCloud", lignes.some((l) => l.Description === "Engagement 2026-10-01→2026-10-31"), lignes);
  }
}

// ── 5. Refus net quand il manque une correspondance — tous les manques d'un coup.
{
  const c = corr();
  c.client = null;
  const r = reconstruire({
    services: [svc({ id: "a" }), svc({ id: "x", productId: "p-inconnu", productName: "Visio Plan 2" })],
    correspondances: c, source, txnDate: "2026-10-15", docNumber: "2026-0005", unite: "year",
  });
  verifie("5. refusé", !r.ok);
  if (!r.ok) {
    verifie("5. deux manques nommés", r.manques.length === 2, r.manques);
    verifie("5. le produit est nommé", r.manques.some((m) => m.includes("Visio Plan 2")), r.manques);
    verifie("5. le client est nommé", r.manques.some((m) => /client/i.test(m)), r.manques);
  }
}

// ── 6. Tri des lignes de texte d'une facture source.
{
  const t = trierLignesTexte([
    "carllambert.ca", "lambertqc.ca", "Facturation Du 21-09-2026 au 20-09-2027",
    "Engagement 2025-09-23→2026-09-22", "N.B. Nous ne sommes pas responsable des pertes de données",
    "Hébergement site web et courriel",
  ]);
  verifie("6. la période est trouvée", t.ligneFacturation === "Facturation Du 21-09-2026 au 20-09-2027", t);
  verifie("6. deux lignes de texte reconduites, pas les domaines ni l'engagement", t.lignesTexte.length === 2, t.lignesTexte);
}

// ── 7. Le texte d'engagement sur une fin d'année.
verifie("7. engagement qui se termine le 31 déc.", texteEngagement(new Date("2026-12-31T00:00:00Z"), "year") === "Engagement 2026-01-01→2026-12-31");
verifie("7. fin le 29 février", texteEngagement(new Date("2028-02-29T00:00:00Z"), "year") === "Engagement 2027-03-01→2028-02-29");

// ── 8. Cas réel (Brandon Girard, 2026-1118) : source au prorata, pas de date
//      d'engagement ITCloud, échéance commune → période et engagement partent
//      de l'échéance, dans le format de la source ; article au mois × 12.
{
  const c = corr();
  c.articleParProduit.set("p-prem", { id: "40", nom: "Microsoft 365:M365 Business Premium P1Y-A", prixUnitaire: 31.8 });
  const r = reconstruire({
    services: [svc({ id: "bp", productId: "p-prem", productName: "M365 Business Premium P1Y-A", quantity: 2, unitPrice: 381.6, commitmentEndDate: null, renewalDate: new Date("2026-11-10T00:00:00Z") })],
    correspondances: c,
    source: { ...source, ligneFacturation: "Facturation du 2026-09-23 au 2026-11-10" },
    txnDate: "2026-10-12", docNumber: "2026-0008", unite: "year",
  });
  verifie("8. réussite", r.ok, r);
  if (r.ok) {
    const lignes = r.payload.Line as { Description?: string }[];
    verifie("8. période = un an depuis l'échéance, pas le prorata avancé", lignes.some((l) => l.Description === "Facturation du 2026-11-10 au 2027-11-09"), lignes);
    verifie("8. engagement depuis l'échéance", lignes.filter((l) => l.Description === "Engagement 2026-11-10→2027-11-09").length === 1, lignes);
    verifie("8. fiche au mois × 12 = prix du client : aucun écart", r.avertissements.length === 0, r.avertissements);
  }
  const r2 = reconstruire({
    services: [svc({ id: "bp", productId: "p-prem", productName: "M365 Business Premium P1Y-A", unitPrice: 400, commitmentEndDate: null, renewalDate: new Date("2026-11-10T00:00:00Z") })],
    correspondances: c, source, txnDate: "2026-10-12", docNumber: "2026-0009", unite: "year",
  });
  verifie("8. écart signalé contre le tarif × 12", r2.ok && r2.avertissements.length === 1 && /381\.60 \$ \(fiche au mois × 12\)/.test(r2.avertissements[0]), r2.ok && r2.avertissements);
}

// ── 9. Échéances différentes sans date d'engagement : la source est avancée.
{
  const r = reconstruire({
    services: [
      svc({ id: "x", commitmentEndDate: null, renewalDate: new Date("2026-11-10T00:00:00Z") }),
      svc({ id: "y", commitmentEndDate: null, renewalDate: new Date("2026-12-01T00:00:00Z") }),
    ],
    correspondances: corr(), source, txnDate: "2026-10-12", docNumber: "2026-0010", unite: "year",
  });
  verifie("9. réussite", r.ok, r);
  if (r.ok) {
    const lignes = r.payload.Line as { Description?: string }[];
    verifie("9. période = source avancée d'un an", lignes.some((l) => l.Description === "Facturation du 01-11-2026 au 31-10-2027"), lignes);
    verifie("9. deux blocs, deux engagements", lignes.filter((l) => /^Engagement/.test(l.Description ?? "")).length === 2, lignes);
  }
}

// ── 10. Fin de mois : 31 janvier + 1 mois = 28 février, pas le 3 mars.
{
  const r = reconstruire({
    services: [svc({ id: "m", billingCycle: "MENSUEL", unitPrice: 21, commitmentEndDate: null, renewalDate: new Date("2027-01-31T00:00:00Z") })],
    correspondances: corr(), source: { ...source, ligneFacturation: "Facturation du 01-12-2026 au 31-12-2026" },
    txnDate: "2027-01-20", docNumber: "2027-0001", unite: "month",
  });
  const lignes = r.ok ? (r.payload.Line as { Description?: string }[]) : [];
  verifie("10. période du 31-01 au 27-02", lignes.some((l) => l.Description === "Facturation du 31-01-2027 au 27-02-2027"), lignes);
}

// ── 11. Licence ITCloud « au mois » : 12 × 31,80 sur une facture annuelle ;
//       refacturée au mois : 1 × 31,80 avec un engagement d'un mois.
{
  const c = corr();
  c.articleParProduit.set("p-prem", { id: "40", nom: "Microsoft 365:M365 Business Premium P1Y-A", prixUnitaire: 31.8 });
  const base = { productId: "p-prem", productName: "M365 Business Premium P1Y-A", unitPrice: 381.6, factureAuMois: true, commitmentEndDate: null, renewalDate: new Date("2026-11-10T00:00:00Z") };
  const r = reconstruire({
    services: [svc({ id: "bp", ...base, quantity: 2 })],
    correspondances: c, source, txnDate: "2026-10-12", docNumber: "2026-0011", unite: "year",
  });
  verifie("11. réussite", r.ok, r);
  if (r.ok) {
    const articles = (r.payload.Line as { DetailType: string; Amount?: number; SalesItemLineDetail?: { Qty: number; UnitPrice: number } }[]).filter((l) => l.DetailType === "SalesItemLineDetail");
    verifie("11. deux lignes 12 × 31,80", articles.length === 2 && articles.every((l) => l.SalesItemLineDetail?.Qty === 12 && l.SalesItemLineDetail?.UnitPrice === 31.8 && l.Amount === 381.6), articles);
    verifie("11. total 763,20", r.total === 763.2, r.total);
    verifie("11. aucun écart", r.avertissements.length === 0, r.avertissements);
  }
  const m = reconstruire({
    services: [svc({ id: "bm", ...base, monthlyBilling: true })],
    correspondances: c, source: { ...source, ligneFacturation: "Facturation du 01-10-2026 au 31-10-2026" },
    txnDate: "2026-10-12", docNumber: "2026-0012", unite: "month",
  });
  verifie("11. réussite (au mois)", m.ok, m);
  if (m.ok) {
    const lignes = m.payload.Line as { DetailType: string; Description?: string; Amount?: number; SalesItemLineDetail?: { Qty: number; UnitPrice: number } }[];
    const a = lignes.find((l) => l.DetailType === "SalesItemLineDetail");
    verifie("11. au mois : 1 × 31,80", a?.SalesItemLineDetail?.Qty === 1 && a?.SalesItemLineDetail?.UnitPrice === 31.8, a);
    verifie("11. au mois : engagement d'un mois", lignes.some((l) => l.Description === "Engagement 2026-11-10→2026-12-09"), lignes);
    verifie("11. au mois : période d'un mois", lignes.some((l) => l.Description === "Facturation du 10-11-2026 au 09-12-2026"), lignes);
  }
}

// ── 12. Rabais revendeur : en % du nouveau sous-total, ou le même montant.
{
  const r = reconstruire({
    services: [svc({ id: "a", quantity: 2 })],
    correspondances: corr(), source: { ...source, rabais: { libelle: "Rabais revendeur", pourcent: 10 } },
    txnDate: "2026-10-15", docNumber: "2026-0012", unite: "year",
  });
  verifie("12. réussite", r.ok, r);
  if (r.ok) {
    const remise = (r.payload.Line as { DetailType: string; Amount?: number; DiscountLineDetail?: { DiscountPercent?: number } }[]).find((l) => l.DetailType === "DiscountLineDetail");
    verifie("12. ligne de rabais à 10 % = 50,40", remise?.DiscountLineDetail?.DiscountPercent === 10 && remise?.Amount === 50.4, remise);
    verifie("12. le rabais est la dernière ligne", (r.payload.Line as unknown[]).at(-1) === remise);
    verifie("12. total net 453,60", r.total === 453.6, r.total);
  }
  const m = reconstruire({
    services: [svc({ id: "a" })],
    correspondances: corr(), source: { ...source, rabais: { libelle: "Rabais", montant: 25 } },
    txnDate: "2026-10-15", docNumber: "2026-0013", unite: "year",
  });
  verifie("12. rabais fixe 25 $ : total 227", m.ok && m.total === 227, m.ok && m.total);
}

// ── 13. Les courriels de la source suivent leur produit, dans l'ordre.
{
  const c = corr();
  c.articleParProduit.set("p-prem", { id: "40", nom: "Microsoft 365:M365 Business Premium P1Y-A", prixUnitaire: 31.8 });
  const r = reconstruire({
    services: [
      svc({ id: "a", quantity: 2 }),
      svc({ id: "b", productId: "p-prem", productName: "M365 Business Premium P1Y-A", unitPrice: 381.6, factureAuMois: true }),
    ],
    correspondances: c,
    source: {
      ...source,
      courriels: [
        { texte: "Microsoft Business Standard (alice@client.ca)", courriel: "alice@client.ca" },
        { texte: "Microsoft Business Premium (chef@client.ca)", courriel: "chef@client.ca" },
        { texte: "Microsoft Business Standard (bob@client.ca)", courriel: "bob@client.ca" },
      ],
    },
    txnDate: "2026-10-15", docNumber: "2026-0014", unite: "year",
  });
  verifie("13. réussite", r.ok, r);
  if (r.ok) {
    const desc = (r.payload.Line as { DetailType: string; Description?: string }[]).filter((l) => l.DetailType === "SalesItemLineDetail").map((l) => l.Description);
    verifie("13. Std : alice puis bob ; Premium : chef", JSON.stringify(desc) === JSON.stringify(["M365 Business Std P1Y-A (alice@client.ca)", "M365 Business Std P1Y-A (bob@client.ca)", "M365 Business Premium P1Y-A (chef@client.ca)"]), desc);
    verifie("13. aucun courriel orphelin", r.avertissements.length === 0, r.avertissements);
  }
  const sans = reconstruire({ services: [svc({ id: "a" })], correspondances: corr(), source, txnDate: "2026-10-15", docNumber: "2026-0015", unite: "year" });
  verifie("13. sans courriel dans la source : description nue", sans.ok && (sans.payload.Line as { Description?: string }[])[0].Description === "M365 Business Std P1Y-A", sans.ok && (sans.payload.Line as { Description?: string }[])[0]);
}

// ── 14. Un produit MENSUEL sur une facture ANNUELLE : 12 × le mois, un an.
{
  const c = corr();
  c.articleParProduit.set("p-spam", { id: "70", nom: "Hébergement Web:SpamExperts", prixUnitaire: 5 });
  const r = reconstruire({
    services: [
      svc({ id: "h", productId: "p-heb", productName: "Hébergement Site Web", unitPrice: 119.88, factureAuMois: true, commitmentEndDate: null, renewalDate: new Date("2026-11-15T00:00:00Z"), sansEngagement: true }),
      svc({ id: "s", productId: "p-spam", productName: "SpamExperts", billingCycle: "MENSUEL", unitPrice: 4, commitmentEndDate: null, renewalDate: new Date("2026-11-15T00:00:00Z"), sansEngagement: true }),
    ],
    correspondances: c, source, txnDate: "2026-10-18", docNumber: "2026-0016", unite: "year",
  });
  verifie("14. réussite", r.ok, r);
  if (r.ok) {
    const spam = (r.payload.Line as { Description?: string; Amount?: number; SalesItemLineDetail?: { Qty: number; UnitPrice: number } }[]).find((l) => l.Description === "SpamExperts");
    verifie("14. SpamExperts : 12 × 4,00 = 48", spam?.SalesItemLineDetail?.Qty === 12 && spam?.SalesItemLineDetail?.UnitPrice === 4 && spam?.Amount === 48, spam);
    verifie("14. les deux services avancent de 12 mois", r.moisParService.h === 12 && r.moisParService.s === 12, r.moisParService);
  }
  const m = reconstruire({
    services: [svc({ id: "s", productId: "p-spam", productName: "SpamExperts", billingCycle: "MENSUEL", unitPrice: 4, commitmentEndDate: null, renewalDate: new Date("2026-11-15T00:00:00Z") })],
    correspondances: c, source: { ...source, ligneFacturation: "Facturation du 15-10-2026 au 14-11-2026" }, txnDate: "2026-10-18", docNumber: "2026-0017", unite: "month",
  });
  verifie("14. seul sur une facture mensuelle : 1 × 4, un mois", m.ok && (m.payload.Line as { SalesItemLineDetail?: { Qty: number } }[])[0].SalesItemLineDetail?.Qty === 1 && m.moisParService.s === 1, m.ok && m.moisParService);
}

// ── 15. Rabais revendeur à la ligne : sous chaque hébergement, même quantité, taux négatif.
{
  const r = reconstruire({
    services: [
      svc({ id: "h1", productId: "p-heb", productName: "Hébergement Site Web", unitPrice: 191.88, factureAuMois: true, commitmentEndDate: null, renewalDate: new Date("2026-11-15T00:00:00Z"), domaine: "camirandphoto.com", sansEngagement: true }),
      svc({ id: "d", productId: "p-dom", productName: "Réservation nom de domaine", unitPrice: 20.99, commitmentEndDate: null, renewalDate: new Date("2026-11-15T00:00:00Z"), domaine: "camirandphoto.com", sansEngagement: true }),
    ],
    correspondances: corr(),
    source: { ...source, rabaisLignes: [
      { article: { id: "66", nom: "Hébergement Web:Rabais revendeur web" }, taux: -5, texteProduit: "Hébergement Site Web" },
      { article: { id: "67", nom: "Hébergement Web:Rabais fidélité" }, taux: -1, texteProduit: "Réservation nom de domaine" },
    ] },
    txnDate: "2026-10-18", docNumber: "2026-0018", unite: "year",
  });
  verifie("15. réussite", r.ok, r);
  if (r.ok) {
    const lignes = r.payload.Line as { DetailType: string; Description?: string; Amount?: number; SalesItemLineDetail?: { Qty: number; UnitPrice: number } }[];
    verifie("15. ordre : hébergement, rabais, domaine", lignes.slice(0, 3).map((l) => l.Description).join(" | ") === "Hébergement Site Web | Rabais revendeur web | camirandphoto.com", lignes.slice(0, 3).map((l) => l.Description));
    verifie("15. rabais 12 × −5 = −60", lignes[1].SalesItemLineDetail?.Qty === 12 && lignes[1].SalesItemLineDetail?.UnitPrice === -5 && lignes[1].Amount === -60, lignes[1]);
    verifie("15. pas de rabais web sous le nom de domaine", !lignes.slice(3).some((l) => l.Description === "Rabais revendeur web"), lignes.slice(3).map((l) => l.Description));
    verifie("15. l'autre sorte de rabais suit le nom de domaine : 1 × −1", lignes[4]?.Description === "Rabais fidélité" && lignes[4]?.Amount === -1, lignes.slice(3).map((l) => l.Description));
    verifie("15. total 191,88 − 60 + 20,99 − 1", r.total === 151.87, r.total);
  }
}

// ── 16. Jamais de facture sans taxes : sans code TPS/TVQ, refus ; avec, chaque ligne le porte.
{
  const sans = corr();
  sans.taxCode = null;
  const r0 = reconstruire({ services: [svc({ id: "a" })], correspondances: sans, source: { ...source, avaitTaxe: false }, txnDate: "2026-11-23", docNumber: "GI-2026-900", unite: "year" });
  verifie("16. sans code de taxe : refusé, même si la source n'en avait pas", !r0.ok && r0.manques.some((m) => /TPS\/TVQ/.test(m)), r0);
  const r1 = reconstruire({ services: [svc({ id: "a", quantity: 2 })], correspondances: corr(), source: { ...source, avaitTaxe: false }, txnDate: "2026-11-23", docNumber: "GI-2026-901", unite: "year" });
  verifie("16. réussite", r1.ok, r1);
  if (r1.ok) {
    const articles = (r1.payload.Line as { DetailType: string; SalesItemLineDetail?: { TaxCodeRef?: { value: string } } }[]).filter((l) => l.DetailType === "SalesItemLineDetail");
    verifie("16. chaque ligne porte le code TPS/TVQ", articles.length === 2 && articles.every((l) => l.SalesItemLineDetail?.TaxCodeRef?.value === "9"), articles);
    verifie("16. taxes en sus, explicitement", r1.payload.GlobalTaxCalculation === "TaxExcluded", r1.payload.GlobalTaxCalculation);
  }
}

// ── 17. La cote du revendeur écrite en un montant pour l'année (1 × −12) redevient 12 × −1.
{
  const l = (nom: string, Description: string, Qty: number, UnitPrice: number) => ({ DetailType: "SalesItemLineDetail", Description, Amount: Math.round(Qty * UnitPrice * 100) / 100, SalesItemLineDetail: { ItemRef: { name: nom }, Qty, UnitPrice } });
  const taux = (...lignes: ReturnType<typeof l>[]) => lireRabaisLignes(lignes).map((e) => e.taux);
  const produit = l("Ventes", "Exchange Online Plan 1", 12, 7.4);
  verifie("17. 1 × −12 sous 12 × 7,40 : −1", taux(produit, l("Temp:RR", "Rabais pour les revendeur", 1, -12)).join() === "-1", taux(produit, l("Temp:RR", "Rabais pour les revendeur", 1, -12)));
  verifie("17. 12 × −1 : −1", taux(produit, l("Rabais revendeur cloud", "Rabais revendeur cloud", 12, -1)).join() === "-1");
  verifie("17. −12 × 1, saisi à l'envers : −1", taux(produit, l("Temp:RR", "Rabais pour les revendeur", -12, 1)).join() === "-1");
  verifie("17. 12 × −5 (30 Go) : −5", taux(l("30Go", "30Go", 12, 39.99), l("Rabais revendeur web", "Rabais revendeur web", 12, -5)).join() === "-5");
  verifie("17. 1 × −5 sous 1 × 34,99 : −5", taux(l("DDNS", "DDNS", 1, 34.99), l("Rabais revendeur web", "Rabais revendeur web", 1, -5)).join() === "-5");
  verifie("17. un crédit à quantité négative n'est pas une cote", taux(produit, l("Ventes", "Crédit spécial déjà payé", -1, 14.99)).length === 0);

  const args = (t: number) => ({
    services: [svc({ id: "a", productName: "Exchange Online (Plan 1) P1Y-A", unitPrice: 88.8, factureAuMois: true, quantity: 1 })],
    correspondances: corr(),
    source: { ...source, rabaisLignes: [{ article: { id: "70", nom: "Rabais revendeur cloud" }, taux: t, texteProduit: "Exchange Online Plan 1" }] },
    txnDate: "2026-12-28", docNumber: "GI-2026-902", unite: "year" as const,
  });
  const bon = reconstruire(args(-1));
  verifie("17. Sonia Lupien : 88,80 − 12 = 76,80", bon.ok && bon.total === 76.8, bon);
  const annee = args(-12);
  const r48 = reconstruire({ ...annee, source: { ...annee.source, rabaisLignes: annee.source.rabaisLignes.map((x) => ({ ...x, prixProduit: 88.8 })) } });
  verifie("17. source à l'année (1 × 88,80, rabais 1 × −12) : 12 × −1", r48.ok && r48.total === 76.8, r48);
  const negatif = reconstruire(args(-12));
  verifie("17. total négatif : refusé en clair", !negatif.ok && /négatif/.test(negatif.manques[0]), negatif);
}

// ── 18. Un crédit ponctuel ne se recopie jamais ; le rabais à côté, oui.
{
  const l = (nom: string, Description: string, Qty: number, UnitPrice: number) => ({ DetailType: "SalesItemLineDetail", Description, Amount: Math.round(Qty * UnitPrice * 100) / 100, SalesItemLineDetail: { ItemRef: { name: nom }, Qty, UnitPrice } });
  const lignes = [
    l("Microsoft 365:M365 Business Premium P1Y-A", "M365 Business Premium P1Y-A", 4.6, 31.8),
    l("Microsoft 365:M365 Business Std P1Y-A", "Crédit M365 Business Std P1Y-A déjà payé", 4.6, -20),
    l("Rabais revendeur cloud", "Rabais revendeur cloud", 4.6, -1),
  ];
  const lus = lireRabaisLignes(lignes);
  verifie("18. seul le rabais de 1 $ est repris", lus.length === 1 && lus[0].taux === -1, lus);
  verifie("18. le crédit est compté à part", creditsPonctuels(lignes).nombre === 1 && creditsPonctuels(lignes).montant === 92, creditsPonctuels(lignes));
  const sansMot = [l("Ventes", "Gestion DNS", 12, 2), l("Ventes", "M365 Business Std P1Y-A", 1.55, -19)];
  verifie("18. crédit sans le mot « crédit » : écarté aussi", lireRabaisLignes(sansMot).length === 0 && creditsPonctuels(sansMot).nombre === 1);
  const special = [l("Réservation nom de domaine", "Réservation nom de domaine", 1, 24.99), l("Réservation nom de domaine", "Rabais spécial", 1, -4.99)];
  verifie("18. « Rabais spécial » reste recopié", lireRabaisLignes(special)[0]?.taux === -4.99 && creditsPonctuels(special).nombre === 0);
  const r = reconstruire({ services: [svc({ id: "a" })], correspondances: corr(), source: { ...source, credits: { nombre: 6, montant: 552 } }, txnDate: "2027-03-01", docNumber: "GI-2027-900", unite: "year" });
  verifie("18. l'aperçu le dit", r.ok && r.avertissements.some((a) => /6 crédits .*552\.00.* non recopiés/.test(a)), r);
}

// ── 19. Chaque service garde le rabais de SA dernière facture, même si une autre sert de modèle.
{
  const l = (nom: string, Description: string, Qty: number, UnitPrice: number) => ({ DetailType: "SalesItemLineDetail", Description, Amount: Math.round(Qty * UnitPrice * 100) / 100, SalesItemLineDetail: { ItemRef: { name: nom }, Qty, UnitPrice } });
  // GI-2026-149 telle quelle : le forfait et son rabais, puis des heures et le leur.
  const lus = lireRabaisLignes([
    l("Hébergement Web:Hébergement Site Web", "Hébergement + Maintenance WordPress – bellemareavocats.ca (mensuel)", 2, 69.99),
    l("Rabais revendeur web", "Rabais revendeur web", 2, -15),
    l("Heures:HA", "Transfert du site bellemareavocats.ca (WordPress) vers l'hébergement God-Info – heures atelier", 4.5, 82),
    l("Rabais revendeur temps", "Rabais revendeur temps", 4.5, -12),
  ]);
  verifie("19. le rabais sur les heures n'est pas lu", lus.length === 1 && lus[0].taux === -15, lus);
  const commun = { commitmentEndDate: null, renewalDate: new Date("2027-01-19T05:00:00Z"), sansEngagement: true, factureAuMois: false };
  const services = [
    svc({ ...commun, id: "f", productId: "p-heb", productName: "Forfait site web", unitPrice: 69.99, billingCycle: "MENSUEL", domaine: "bellemareavocats.ca" }),
    ...Array.from({ length: 21 }, (_, i) => svc({ ...commun, id: `d${i}`, productId: "p-dom", productName: "Réservation nom de domaine", unitPrice: 20.99, domaine: i ? `domaine${i}.ca` : "bellemareavocats.ca" })),
  ];
  const facture = (services19: string[], exclusif: boolean) => reconstruire({
    services, correspondances: corr(),
    source: { ...source, rabaisLignes: lus.map((e) => ({ article: { id: "87", nom: "Rabais revendeur web" }, taux: e.taux, texteProduit: e.texteProduit, prixProduit: e.prixProduit, services: services19, exclusif })) },
    txnDate: "2026-12-29", docNumber: "GI-2026-903", unite: "year",
  });
  for (const [nom, r] of [["autre facture", facture(["f"], true)], ["facture modèle", facture(["f"], false)]] as const) {
    verifie(`19. ${nom} : 839,88 − 180 + 440,79 = 1 100,67`, r.ok && r.total === 1100.67, r.ok ? r.total : r);
    verifie(`19. ${nom} : un seul rabais, 12 × −15`, r.ok && r.apercu.filter((x) => x.type === "rabais").length === 1 && r.apercu.some((x) => x.type === "rabais" && x.montant === -180), r);
  }
  const ambigu = facture(["f", "d0"], true);
  verifie("19. deux services sur le même site : on ne devine pas", ambigu.ok && ambigu.total === 1280.67, ambigu);
  const avis = reconstruire({ services: [svc({ id: "a" })], correspondances: corr(), source: { ...source, avis: ["la facture X avait un rabais"] }, txnDate: "2026-12-29", docNumber: "GI-2026-904", unite: "year" });
  verifie("19. un rabais non repris se dit dans l'aperçu", avis.ok && avis.avertissements.includes("la facture X avait un rabais"), avis);
}

console.log(echecs ? `\n${echecs} échec(s)` : "\ntous les cas passent");
process.exit(echecs ? 1 : 0);
