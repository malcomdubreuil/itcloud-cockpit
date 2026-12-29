import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { currentDivision, divisionLabel, serviceDivisionFilter } from "@/lib/division";
import { FixedCostForm } from "@/components/fixed-cost-form";
import { FixedCostRow } from "@/components/fixed-cost-row";
import { MoneyInput } from "@/components/money-input";
import { servicesDeDomaine } from "@/infrastructure/db/cout-domaines";
import { estNomDeDomaine } from "@/lib/domaine";
import { forfaitParMois } from "@/lib/taches";
import { setCoutExtension } from "./actions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Coûts" };

// Coûts fixes d'exploitation de la division : ce que Keven paie globalement et
// revend réparti sur ses clients (un serveur, une licence illimitée…). Le coût
// PAR licence (ClientService.unitCost) ne convient pas ici : le même 200 $/mois
// couvre 120 sites.

const CYCLE_MONTHS: Record<string, number> = { MENSUEL: 1, TRIMESTRIEL: 3, ANNUEL: 12 };
const cad = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });

export default async function CoutsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;
  const division = await currentDivision();

  const hebergement = division === "HEBERGEMENT";

  const [couts, produits, services, domaines, prixDomaines, forfaits] = await Promise.all([
    prisma.fixedCost.findMany({
      where: { tenantId, division, deletedAt: null },
      orderBy: [{ label: "asc" }],
      select: {
        id: true, label: true, amount: true, cycle: true, productId: true,
        serverName: true, note: true,
        product: { select: { name: true } },
      },
    }),
    prisma.product.findMany({
      where: { tenantId, division, deletedAt: null, active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    // Revenu de la division, pour situer les coûts.
    prisma.clientService.findMany({
      where: {
        tenantId, deletedAt: null, status: "ACTIF", billingMode: "INDIRECT",
        ...serviceDivisionFilter(division),
      },
      select: {
        quantity: true, unitPrice: true, unitCost: true,
        product: { select: { name: true, billingCycle: true } },
      },
    }),
    hebergement ? servicesDeDomaine(tenantId) : [],
    hebergement ? prisma.domainCost.findMany({ where: { tenantId } }) : [],
    // Forfaits web facturés dans les tâches : comptés ici comme au Dashboard.
    hebergement
      ? prisma.recurringTask.findMany({
          where: { tenantId, deletedAt: null, active: true, hebergement: true },
          select: { price: true, periodDays: true },
        })
      : [],
  ]);

  // ── Noms de domaine : un prix par type, le nombre se compte tout seul ──
  const actifs = domaines.filter((d) => d.status === "ACTIF" && d.billingMode === "INDIRECT");
  const parExtension = new Map<string, { nombre: number; total: number; cout: number }>();
  for (const p of prixDomaines) parExtension.set(p.extension, { nombre: 0, total: 0, cout: Number(p.prixAnnuel) });
  for (const d of actifs) {
    const e = parExtension.get(d.extension) ?? { nombre: 0, total: 0, cout: Number(d.unitCost) };
    e.nombre += d.quantity;
    e.total += Number(d.unitCost) * d.quantity;
    parExtension.set(d.extension, e);
  }
  const avecPrix = new Set(prixDomaines.map((p) => p.extension));
  const extensions = [...parExtension.entries()]
    .map(([extension, e]) => ({ extension, ...e, connu: avecPrix.has(extension) }))
    .sort((a, b) => Number(!a.extension) - Number(!b.extension) || b.nombre - a.nombre || a.extension.localeCompare(b.extension));
  const nbDomaines = extensions.reduce((t, e) => t + e.nombre, 0);
  const coutDomaines = extensions.reduce((t, e) => t + e.total, 0);
  const sansDomaine = actifs.filter((d) => !d.extension);

  // Les autres coûts par service (DDNS, SpamExperts…), réglés sur le produit.
  const parProduit = new Map<string, number>();
  if (hebergement) {
    for (const s of services) {
      if (estNomDeDomaine(s.product.name) || Number(s.unitCost) === 0) continue;
      const an = (Number(s.unitCost) * s.quantity * 12) / (CYCLE_MONTHS[s.product.billingCycle] ?? 1);
      parProduit.set(s.product.name, (parProduit.get(s.product.name) ?? 0) + an);
    }
  }
  const coutAutres = [...parProduit.values()].reduce((t, c) => t + c, 0);

  // Serveurs déjà nommés dans les notes de service (« domaine · serveur X ») :
  // sert d'autocomplétion pour ne pas ressaisir « Pc Logic » à chaque fois.
  const serveurs = [...new Set(couts.map((c) => c.serverName).filter(Boolean) as string[])].sort();

  const revenuAnnuel = services.reduce((s, x) => {
    const m = CYCLE_MONTHS[x.product.billingCycle] ?? 1;
    return s + (Number(x.unitPrice) * x.quantity * 12) / m;
  }, 0) + forfaits.reduce((t, f) => t + forfaitParMois(Number(f.price), f.periodDays) * 12, 0);
  const coutFixe = couts.reduce(
    (s, c) => s + (Number(c.amount) * 12) / (CYCLE_MONTHS[c.cycle] ?? 1),
    0,
  );
  const coutAnnuel = coutFixe + coutDomaines + coutAutres;
  const profit = revenuAnnuel - coutAnnuel;

  const kpis = [
    { label: "Revenu", value: `${cad.format(revenuAnnuel)}/an`, sub: `${cad.format(revenuAnnuel / 12)}/mois` },
    { label: hebergement ? "Coûts" : "Coûts fixes", value: `${cad.format(coutAnnuel)}/an`, sub: `${cad.format(coutAnnuel / 12)}/mois` },
    {
      label: "Profit net",
      value: `${profit >= 0 ? "+" : ""}${cad.format(profit)}/an`,
      sub: `${profit >= 0 ? "+" : ""}${cad.format(profit / 12)}/mois`,
      negative: profit < 0,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{hebergement ? "Coûts" : "Coûts fixes"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Division <strong>{divisionLabel(division)}</strong> — ce que tu paies
          globalement et que tu revends réparti sur plusieurs clients : un
          serveur, une licence illimitée, un certificat wildcard. Ces montants
          ne sont pas par licence.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {kpis.map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-2">
              <CardDescription>{k.label}</CardDescription>
              <CardTitle
                className={`text-2xl tabular-nums ${k.negative ? "text-destructive" : ""}`}
              >
                {k.value}
              </CardTitle>
              <p className="text-xs tabular-nums text-muted-foreground">{k.sub}</p>
            </CardHeader>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Ajouter un coût</CardTitle>
          <CardDescription>
            Le montant s&apos;exprime au cycle choisi. Rattache-le à un produit
            si tu veux voir son profit réel dans la fiche produit.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FixedCostForm produits={produits} serveurs={serveurs} />
        </CardContent>
      </Card>

      {hebergement && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">
            Noms de domaine ({nbDomaines})
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {cad.format(coutDomaines)}/an · {cad.format(coutDomaines / 12)}/mois
            </span>
          </h2>
          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 text-right font-medium">Nombre</th>
                    <th className="px-3 py-2 text-right font-medium">Prix payé / an</th>
                    <th className="px-4 py-2 text-right font-medium">Total / an</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {extensions.map((e) => (
                    <tr key={e.extension} className="hover:bg-muted/40">
                      <td className="px-4 py-1.5 font-medium">
                        {e.extension ? `.${e.extension}` : "Domaine non inscrit"}
                        {e.extension && !e.connu && (
                          <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                            nouveau type — vérifie son prix
                          </span>
                        )}
                        {!e.extension && sansDomaine.length > 0 && (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {sansDomaine.slice(0, 5).map((d, i) => (
                              <span key={d.id}>
                                {i > 0 && ", "}
                                <Link href={`/clients/${d.client.id}`} className="underline underline-offset-2">
                                  {d.client.companyName}
                                </Link>
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{e.nombre}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {e.extension ? (
                          <MoneyInput
                            key={e.cout}
                            id={e.extension}
                            value={e.cout}
                            action={setCoutExtension}
                            label={`Prix d'un .${e.extension} par année`}
                          />
                        ) : (
                          cad.format(e.cout)
                        )}
                      </td>
                      <td className="px-4 py-1.5 text-right tabular-nums">{cad.format(e.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t font-medium">
                    <td className="px-4 py-2">Total</td>
                    <td className="px-3 py-2 text-right tabular-nums">{nbDomaines}</td>
                    <td />
                    <td className="px-4 py-2 text-right tabular-nums">{cad.format(coutDomaines)}</td>
                  </tr>
                </tfoot>
              </table>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">
            Le nombre suit les services actifs : ajouter un nom de domaine à un client l&apos;augmente,
            l&apos;annuler le diminue. Prix avant taxes.
            {coutAutres > 0 &&
              ` Les coûts du haut comprennent aussi ${[...parProduit.entries()]
                .map(([nom, an]) => `${nom} (${cad.format(an)}/an)`)
                .join(" et ")}, réglés dans Produits.`}
          </p>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Coûts enregistrés ({couts.length})</h2>
        {couts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aucun coût pour l&apos;instant — le profit affiché est donc égal au
            revenu, ce qui est faux tant que tu n&apos;as rien saisi.
          </p>
        ) : (
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {couts.map((c) => (
                <FixedCostRow
                  key={c.id}
                  cout={{
                    id: c.id,
                    label: c.label,
                    amount: Number(c.amount),
                    cycle: c.cycle,
                    productId: c.productId,
                    serverName: c.serverName,
                    note: c.note,
                  }}
                  productName={c.product?.name ?? null}
                  produits={produits}
                  serveurs={serveurs}
                />
              ))}
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}
