import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { coteDuService, coteMensuelle } from "@/lib/cote-revendeur";
import { estForfaitSite, forfaitParMois, yearlyRevenue } from "@/lib/taches";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Dashboard total" };

// TOUT réuni sur une page (Keven, 2026-12-09) : ITCloud, Hébergement et les
// tâches récurrentes, peu importe le bouton ITCloud / Hébergement du menu.
//
// Mêmes règles que le Dashboard de chaque division, pour que les chiffres se
// recoupent : services actifs facturés par Keven (INDIRECT), ventes nettes de
// la cote laissée aux revendeurs, coûts = coût par licence + coûts fixes. Les
// tâches n'ont pas de coût ; la part de Malcom sort sur sa propre ligne.

const CYCLE_MONTHS: Record<string, number> = { MENSUEL: 1, TRIMESTRIEL: 3, ANNUEL: 12 };
const cad = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });
const cad0 = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const pct = (part: number, tout: number) => (tout > 0 ? `${Math.round((part / tout) * 100)} %` : "—");

/** Deux fiches du même client (une par division) ne comptent qu'une fois. */
function cleNom(nom: string): string {
  return nom.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

type Secteur = "ITCloud" | "Hébergement" | "Tâches récurrentes";

export default async function TotalPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;

  const clientsDe = (division: string) =>
    prisma.client.findMany({
      where: { tenantId, deletedAt: null, status: "ACTIF", services: { some: { deletedAt: null, product: { division } } } },
      select: { companyName: true },
    });

  const [services, coutsFixes, taches, commissions, clientsIt, clientsHeb] = await Promise.all([
    prisma.clientService.findMany({
      where: { tenantId, deletedAt: null, status: "ACTIF", billingMode: "INDIRECT" },
      select: {
        quantity: true, unitPrice: true, unitCost: true, resellerFee: true,
        product: { select: { name: true, group: true, division: true, billingCycle: true } },
        client: { select: { reseller: { select: { resellerFee: true } } } },
      },
    }),
    prisma.fixedCost.findMany({
      where: { tenantId, deletedAt: null, active: true },
      select: { division: true, amount: true, cycle: true },
    }),
    prisma.recurringTask.findMany({
      where: { tenantId, deletedAt: null, active: true },
      select: {
        id: true, title: true, price: true, periodDays: true, clientNom: true,
        client: { select: { companyName: true } },
        qboCustomer: { select: { displayName: true } },
      },
    }),
    prisma.commission.findMany({
      where: { tenantId, active: true },
      select: { beneficiaire: true, montant: true, periodeMois: true, taskId: true },
    }),
    clientsDe("ITCLOUD"),
    clientsDe("HEBERGEMENT"),
  ]);

  // ── ITCloud et Hébergement : par division, et par famille de produits ──
  const divisions = {
    ITCLOUD: { quantite: 0, ventes: 0, cote: 0, couts: 0 },
    HEBERGEMENT: { quantite: 0, ventes: 0, cote: 0, couts: 0 },
  };
  const familles = new Map<string, { secteur: Secteur; nom: string; quantite: number; ventes: number }>();
  const ajouteFamille = (secteur: Secteur, nom: string, quantite: number, ventes: number) => {
    const cle = `${secteur}|${nom.toLowerCase()}`;
    const f = familles.get(cle);
    if (f) {
      f.quantite += quantite;
      f.ventes += ventes;
    } else familles.set(cle, { secteur, nom, quantite, ventes });
  };

  for (const s of services) {
    const d = s.product.division === "HEBERGEMENT" ? "HEBERGEMENT" : s.product.division === "ITCLOUD" ? "ITCLOUD" : null;
    if (!d) continue;
    const mois = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
    const cote = coteMensuelle(d, s.quantity, s.client.reseller?.resellerFee, coteDuService(s.client.reseller, s.resellerFee));
    const ventes = (Number(s.unitPrice) * s.quantity) / mois - cote;
    divisions[d].quantite += s.quantity;
    divisions[d].ventes += ventes;
    divisions[d].cote += cote;
    divisions[d].couts += (Number(s.unitCost) * s.quantity) / mois;
    // ITCloud : par famille (Microsoft 365, Bitdefender…). Hébergement : il
    // n'y a que huit produits, on les montre tels quels.
    if (d === "ITCLOUD") ajouteFamille("ITCloud", s.product.group?.trim() || "Autre", s.quantity, ventes);
    else ajouteFamille("Hébergement", s.product.name, s.quantity, ventes);
  }
  for (const c of coutsFixes) {
    if (c.division === "ITCLOUD" || c.division === "HEBERGEMENT") {
      divisions[c.division].couts += Number(c.amount) / (CYCLE_MONTHS[c.cycle] ?? 1);
    }
  }

  // ── Tâches récurrentes ────────────────────────────────────────────────
  // Un forfait de site web compte dans l'Hébergement, comme au Dashboard de
  // cette division : il ne doit donc pas compter ici une deuxième fois.
  let ventesTaches = 0;
  let nbTaches = 0;
  const clientsTaches = new Set<string>();
  const clientsHebNoms = new Set(clientsHeb.map((c) => cleNom(c.companyName)));
  let clientsForfaits = 0;
  const periodeDeTache = new Map<string, number>();
  for (const t of taches) {
    const forfait = estForfaitSite(t.title);
    const parMois = forfait
      ? forfaitParMois(Number(t.price), t.periodDays)
      : yearlyRevenue(Number(t.price), t.periodDays) / 12;
    periodeDeTache.set(t.id, t.periodDays);
    const nom = t.qboCustomer?.displayName ?? t.client?.companyName ?? t.clientNom ?? "";
    if (forfait) {
      divisions.HEBERGEMENT.quantite += 1;
      divisions.HEBERGEMENT.ventes += parMois;
      ajouteFamille("Hébergement", t.title.trim(), 1, parMois);
      const cle = cleNom(nom);
      if (cle && !clientsHebNoms.has(cle)) {
        clientsHebNoms.add(cle);
        clientsForfaits += 1;
      }
      continue;
    }
    ventesTaches += parMois;
    nbTaches += 1;
    if (nom.trim()) clientsTaches.add(cleNom(nom));
    ajouteFamille("Tâches récurrentes", t.title.trim() || "Tâche", 1, parMois);
  }

  // ── Commissions (Malcom) : ce que les règles actives coûtent par mois ──
  let commissionsMois = 0;
  for (const c of commissions) {
    if (c.periodeMois > 0) commissionsMois += Number(c.montant) / c.periodeMois;
    else {
      // « À chaque facturation de la tâche » : au rythme de la tâche.
      const jours = c.taskId ? periodeDeTache.get(c.taskId) : undefined;
      if (jours) commissionsMois += yearlyRevenue(Number(c.montant), jours) / 12;
    }
  }
  const beneficiaires = [...new Set(commissions.map((c) => c.beneficiaire))].join(", ") || "Malcom";

  // ── Lignes du tableau ─────────────────────────────────────────────────
  const secteurs = [
    {
      nom: "ITCloud" as Secteur, clients: clientsIt.length, quantite: divisions.ITCLOUD.quantite, unite: "licences",
      ventes: divisions.ITCLOUD.ventes, couts: divisions.ITCLOUD.couts,
    },
    {
      nom: "Hébergement" as Secteur, clients: clientsHeb.length + clientsForfaits, quantite: divisions.HEBERGEMENT.quantite, unite: "produits",
      ventes: divisions.HEBERGEMENT.ventes, couts: divisions.HEBERGEMENT.couts,
    },
    {
      nom: "Tâches récurrentes" as Secteur, clients: clientsTaches.size, quantite: nbTaches, unite: "tâches",
      ventes: ventesTaches, couts: 0,
    },
  ].map((s) => ({ ...s, profit: s.ventes - s.couts }));

  const ventes = secteurs.reduce((t, s) => t + s.ventes, 0);
  const profitAvant = secteurs.reduce((t, s) => t + s.profit, 0);
  const couts = secteurs.reduce((t, s) => t + s.couts, 0) + commissionsMois;
  const profit = ventes - couts;
  const cote = divisions.ITCLOUD.cote + divisions.HEBERGEMENT.cote;
  const clientsDistincts = new Set([
    ...clientsIt.map((c) => cleNom(c.companyName)),
    ...clientsHebNoms,
    ...clientsTaches,
  ]).size;
  const listeFamilles = [...familles.values()].sort((a, b) => b.ventes - a.ventes);

  const grandes = [
    { label: "Ventes par mois", value: cad0.format(ventes) },
    { label: "Ventes par année", value: cad0.format(ventes * 12) },
    { label: "Profit par mois", value: cad0.format(profit), sub: `marge de ${pct(profit, ventes)}` },
    { label: "Profit par année", value: cad0.format(profit * 12), sub: `marge de ${pct(profit, ventes)}` },
  ];
  const petites = [
    { label: "Clients", value: String(clientsDistincts) },
    { label: "Licences ITCloud", value: String(divisions.ITCLOUD.quantite) },
    { label: "Produits d'hébergement", value: String(divisions.HEBERGEMENT.quantite) },
    { label: "Tâches récurrentes", value: String(nbTaches) },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard total</h1>
        <p className="text-sm text-muted-foreground">
          Tout réuni : ITCloud, Hébergement et tâches récurrentes. Cette page ne change pas avec le
          bouton ITCloud / Hébergement.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {grandes.map(({ label, value, sub }) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label}</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
              {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
            </CardHeader>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {petites.map(({ label, value }) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label}</CardDescription>
              <CardTitle className="text-xl tabular-nums">{value}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      {/* ── D'où vient l'argent ─────────────────────────────────────── */}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">D&apos;où vient l&apos;argent</h2>
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Secteur</th>
                  <th className="px-3 py-2 text-right font-medium">Clients</th>
                  <th className="px-3 py-2 text-right font-medium">Vendu</th>
                  <th className="px-3 py-2 text-right font-medium">Ventes / mois</th>
                  <th className="px-3 py-2 text-right font-medium">Ventes / an</th>
                  <th className="px-3 py-2 text-right font-medium">Coûts / mois</th>
                  <th className="px-3 py-2 text-right font-medium">Profit / mois</th>
                  <th className="px-3 py-2 text-right font-medium">Profit / an</th>
                  <th className="px-4 py-2 text-right font-medium">Part du profit</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {secteurs.map((s) => (
                  <tr key={s.nom} className="hover:bg-muted/40">
                    <td className="px-4 py-1.5 font-medium">
                      {s.nom === "Tâches récurrentes" ? <Link href="/taches" className="hover:underline">{s.nom}</Link> : s.nom}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{s.clients}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{s.quantite} {s.unite}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(s.ventes)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(s.ventes * 12)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{s.couts > 0 ? cad.format(s.couts) : "—"}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(s.profit)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(s.profit * 12)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums text-muted-foreground">{pct(s.profit, profitAvant)}</td>
                  </tr>
                ))}
                {commissionsMois > 0 && (
                  <tr className="text-muted-foreground hover:bg-muted/40">
                    <td className="px-4 py-1.5">
                      <Link href="/commissions" className="hover:underline">Part de {beneficiaires}</Link>
                    </td>
                    <td className="px-3 py-1.5 text-right">—</td>
                    <td className="px-3 py-1.5 text-right">—</td>
                    <td className="px-3 py-1.5 text-right">—</td>
                    <td className="px-3 py-1.5 text-right">—</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(commissionsMois)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">−{cad.format(commissionsMois)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">−{cad.format(commissionsMois * 12)}</td>
                    <td className="px-4 py-1.5 text-right">—</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td className="px-4 py-2">Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{clientsDistincts}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {divisions.ITCLOUD.quantite + divisions.HEBERGEMENT.quantite + nbTaches}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{cad.format(ventes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{cad.format(ventes * 12)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{cad.format(couts)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{cad.format(profit)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{cad.format(profit * 12)}</td>
                  <td className="px-4 py-2" />
                </tr>
              </tfoot>
            </table>
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">
          Ventes = ce que je facture pour les services actifs, ramené au mois (les forfaits de site web
          des tâches sont dans l&apos;Hébergement)
          {cote > 0 ? `, une fois la cote des revendeurs enlevée (${cad.format(cote)}/mois)` : ""}. Un client
          présent dans deux secteurs compte une seule fois dans le total. Un produit sans coût dans
          l&apos;ERP compte comme du profit à 100 %.
        </p>
      </section>

      {/* ── Ce que je vends ─────────────────────────────────────────── */}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Ce que je vends</h2>
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Produit</th>
                  <th className="px-3 py-2 font-medium">Secteur</th>
                  <th className="px-3 py-2 text-right font-medium">Quantité</th>
                  <th className="px-3 py-2 text-right font-medium">Ventes / mois</th>
                  <th className="px-3 py-2 text-right font-medium">Ventes / an</th>
                  <th className="px-4 py-2 text-right font-medium">Part des ventes</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {listeFamilles.map((f) => (
                  <tr key={`${f.secteur}|${f.nom}`} className="hover:bg-muted/40">
                    <td className="px-4 py-1.5 font-medium">{f.nom}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">{f.secteur}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{f.quantite}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(f.ventes)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{cad.format(f.ventes * 12)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums text-muted-foreground">{pct(f.ventes, ventes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
