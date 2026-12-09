import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Store } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { currentDivision, divisionLabel, serviceDivisionFilter } from "@/lib/division";
import { coteMensuelle } from "@/lib/cote-revendeur";
import { InlineTextInput } from "@/components/inline-text-input";
import { AjouterRevendeur } from "@/components/ajouter-revendeur";
import { updateClientResellerFee } from "../clients/actions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Revendeurs" };

// Tous les revendeurs d'un coup d'œil (Keven, 2026-12-08) : ce que chacun
// vend, ce qu'il garde (sa cote), ce qu'il me rapporte. La fiche d'un
// revendeur donne le détail client par client ; ici on les compare et on
// règle leur cote.
//
// Mêmes règles que partout ailleurs : services actifs, facturés par Keven
// (INDIRECT), de la division affichée ; tout est net de la cote, calculée par
// lib/cote-revendeur pour que cette page et les fiches disent la même chose.

const CYCLE_MONTHS: Record<string, number> = { MENSUEL: 1, TRIMESTRIEL: 3, ANNUEL: 12 };
const cad = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });

export default async function RevendeursPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;
  const division = await currentDivision();
  const itcloud = division === "ITCLOUD";

  // Pour « Ajouter un revendeur » : les clients qui peuvent le devenir.
  const candidats = await prisma.client.findMany({
    where: { tenantId, deletedAt: null, isReseller: false, resellerId: null },
    orderBy: { companyName: "asc" },
    select: { companyName: true },
  });
  const revendeurs = await prisma.client.findMany({
    where: { tenantId, isReseller: true, deletedAt: null },
    orderBy: { companyName: "asc" },
    select: {
      id: true, companyName: true, resellerFee: true,
      clientsRevendus: {
        where: { deletedAt: null },
        select: {
          id: true,
          services: {
            where: { deletedAt: null, status: "ACTIF", billingMode: "INDIRECT", ...serviceDivisionFilter(division) },
            select: { quantity: true, unitPrice: true, unitCost: true, resellerFee: true, product: { select: { billingCycle: true } } },
          },
        },
      },
    },
  });

  const lignes = revendeurs.map((r) => {
    let clients = 0;
    let services = 0;
    let licences = 0;
    let vendu = 0;
    let cout = 0;
    let cote = 0;
    for (const c of r.clientsRevendus) {
      if (c.services.length > 0) clients += 1;
      for (const s of c.services) {
        const mois = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
        services += 1;
        licences += s.quantity;
        vendu += (Number(s.unitPrice) * s.quantity) / mois;
        cout += (Number(s.unitCost) * s.quantity) / mois;
        cote += coteMensuelle(division, s.quantity, r.resellerFee, s.resellerFee);
      }
    }
    return {
      id: r.id, nom: r.companyName, resellerFee: r.resellerFee,
      rattaches: r.clientsRevendus.length,
      clients, services, licences, vendu, cote, net: vendu - cote, profit: vendu - cote - cout,
    };
  });
  // Les plus gros d'abord : c'est eux qu'on vient regarder.
  // Ceux qui n'ont encore aucun client de ce côté suivent, par nom : un
  // revendeur qu'on vient d'ajouter doit se voir, et sa cote se régler.
  const actifs = lignes.filter((l) => l.clients > 0).sort((a, b) => b.vendu - a.vendu);
  const tous = [...actifs, ...lignes.filter((l) => l.clients === 0)];
  const total = actifs.reduce(
    (t, l) => ({
      clients: t.clients + l.clients, services: t.services + l.services, licences: t.licences + l.licences,
      vendu: t.vendu + l.vendu, cote: t.cote + l.cote, net: t.net + l.net, profit: t.profit + l.profit,
    }),
    { clients: 0, services: 0, licences: 0, vendu: 0, cote: 0, net: 0, profit: 0 },
  );
  const unite = itcloud ? "Licences" : "Services";
  const nombre = (l: { licences: number; services: number }) => (itcloud ? l.licences : l.services);

  const cartes = [
    { label: "Revendeurs", value: String(tous.length) },
    { label: "Leurs clients", value: String(total.clients) },
    { label: unite, value: String(nombre(total)) },
    { label: "Vendu", value: `${cad.format(total.vendu * 12)}/an`, sub: `${cad.format(total.vendu)}/mois` },
    ...(itcloud
      ? [{ label: "Leur cote", value: `${cad.format(total.cote * 12)}/an`, sub: `${cad.format(total.cote)}/mois` }]
      : []),
    {
      label: "Mon profit",
      value: `${total.profit >= 0 ? "+" : ""}${cad.format(total.profit * 12)}/an`,
      sub: `${cad.format(total.profit)}/mois`,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Revendeurs</h1>
          <p className="text-sm text-muted-foreground">
            Côté {divisionLabel(division)} : ce que chaque revendeur vend par mois, ce qu&apos;il garde
            {itcloud ? " (sa cote par licence, modifiable ici)" : ""} et ce qu&apos;il me rapporte.
            Clique sur un revendeur pour voir ses clients un par un.
          </p>
        </div>
        <AjouterRevendeur clients={[...new Set(candidats.map((c) => c.companyName))]} avecCote={itcloud} />
      </div>

      {tous.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <Store className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Aucun revendeur pour l&apos;instant. « Ajouter un revendeur » en crée un ; sur la fiche
              d&apos;un client, « Facturé via » le lui rattache.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className={`grid grid-cols-2 gap-4 ${itcloud ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}>
            {cartes.map(({ label, value, sub }) => (
              <Card key={label}>
                <CardHeader className="pb-2">
                  <CardDescription>{label}</CardDescription>
                  <CardTitle className="text-xl tabular-nums">{value}</CardTitle>
                  {sub && <p className="text-xs tabular-nums text-muted-foreground">{sub}</p>}
                </CardHeader>
              </Card>
            ))}
          </div>

          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Revendeur</th>
                    {itcloud && <th className="px-3 py-2 text-right font-medium">Cote / licence</th>}
                    <th className="px-3 py-2 text-right font-medium">Clients</th>
                    <th className="px-3 py-2 text-right font-medium">{unite}</th>
                    <th className="px-3 py-2 text-right font-medium">Vendu / mois</th>
                    {itcloud && (
                      <>
                        <th className="px-3 py-2 text-right font-medium">Sa cote</th>
                        <th className="px-3 py-2 text-right font-medium">Revenu net</th>
                      </>
                    )}
                    <th className="px-3 py-2 text-right font-medium">Mon profit / mois</th>
                    <th className="px-4 py-2 text-right font-medium">Mon profit / an</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tous.map((l) => (
                    <tr key={l.id} className={`hover:bg-muted/40 ${l.clients === 0 ? "text-muted-foreground" : ""}`}>
                      <td className="px-4 py-1.5">
                        <Link href={`/clients/${l.id}`} className="font-medium hover:underline">{l.nom}</Link>
                      </td>
                      {itcloud && (
                        <td className="px-3 py-1.5">
                          <span className="flex items-center justify-end gap-1 text-muted-foreground">
                            <InlineTextInput
                              id={l.id}
                              value={l.resellerFee === null ? "" : Number(l.resellerFee).toFixed(2).replace(".", ",")}
                              action={updateClientResellerFee}
                              label={`Cote de ${l.nom}, en dollars par licence par mois`}
                              placeholder="0,00"
                              inputClassName="w-16 text-right"
                              copyButton={false}
                            />
                            <span className="text-xs">$</span>
                          </span>
                        </td>
                      )}
                      <td className="px-3 py-1.5 text-right tabular-nums">{l.clients || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{nombre(l) || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{l.clients ? cad.format(l.vendu) : "—"}</td>
                      {itcloud && (
                        <>
                          <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                            {l.cote > 0 ? `−${cad.format(l.cote)}` : "—"}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{l.clients ? cad.format(l.net) : "—"}</td>
                        </>
                      )}
                      <td className={`px-3 py-1.5 text-right tabular-nums ${l.profit < 0 ? "text-destructive" : ""}`}>
                        {l.clients ? cad.format(l.profit) : "—"}
                      </td>
                      <td className={`px-4 py-1.5 text-right font-medium tabular-nums ${l.profit < 0 ? "text-destructive" : ""}`}>
                        {l.clients ? cad.format(l.profit * 12) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted/20 font-medium">
                    <td className="px-4 py-2">Total</td>
                    {itcloud && <td />}
                    <td className="px-3 py-2 text-right tabular-nums">{total.clients}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{nombre(total)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{cad.format(total.vendu)}</td>
                    {itcloud && (
                      <>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {total.cote > 0 ? `−${cad.format(total.cote)}` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{cad.format(total.net)}</td>
                      </>
                    )}
                    <td className="px-3 py-2 text-right tabular-nums">{cad.format(total.profit)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{cad.format(total.profit * 12)}</td>
                  </tr>
                </tfoot>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
