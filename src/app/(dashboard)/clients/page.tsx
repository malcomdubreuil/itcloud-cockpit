import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { currentDivision, serviceDivisionFilter } from "@/lib/division";
import { filtreMots } from "@/lib/recherche";
import { domaineDeService, domainePrincipal } from "@/lib/domaine";
import { CYCLE_MONTHS, daysUntil, renewalUrgency } from "@/components/service-card";
import { NewClientButton } from "@/components/new-client-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { coteDuService, coteMensuelle } from "@/lib/cote-revendeur";

export const metadata: Metadata = { title: "Clients" };

const PAGE_SIZE = 50;

const cad = new Intl.NumberFormat("fr-CA", {
  style: "currency",
  currency: "CAD",
});

const URGENCY_DOT: Record<string, string> = {
  rouge: "bg-red-500",
  jaune: "bg-yellow-400",
  vert: "bg-emerald-500",
};

type SearchParams = Promise<{
  q?: string;
  statut?: string;
  tri?: string;
  vue?: string;
  page?: string;
}>;

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;

  const { q = "", statut = "ACTIF", tri = "nom", vue = "clients", page: pageRaw } = await searchParams;
  const page = Math.max(1, parseInt(pageRaw ?? "1") || 1);

  // Division active : un client appartient a la division ou il a des services.
  // Les 48 clients presents des deux cotes apparaissent dans les deux listes,
  // mais avec seulement les services (et les KPI) du cote courant.
  const division = await currentDivision();
  const inDivision = serviceDivisionFilter(division);

  const where = {
    tenantId,
    deletedAt: null,
    AND: [
      // Un client appartient a la division ou il a des services. Exception : un
      // client cree a la main SANS service reste visible du cote ou il a ete
      // cree (champ division), sinon il serait introuvable en attendant son
      // premier service.
      {
        OR: [
          { services: { some: { deletedAt: null, ...inDivision } } },
          { division, services: { none: { deletedAt: null } } },
        ],
      },
      // Onglets : les revendeurs (Pclogic, Acxzon) portent des centaines de
      // services pour LEURS clients ; les melanger aux clients directs rendait
      // la liste illisible.
      // Les revendeurs sont une notion propre a l'hebergement : cote ITCloud on
      // ne segmente pas, tous les clients sont dans la meme liste.
      // ET quand on CHERCHE, on cherche des DEUX cotes : chercher un client sans
      // savoir d'avance s'il est chez un revendeur n'aurait aucun sens.
      ...(division === "ITCLOUD" || q
        ? []
        : [{ isReseller: vue === "revendeurs" }]),
      ...(statut && statut !== "TOUS" ? [{ status: statut as never }] : []),
      // Et chaque MOT tapé doit s'y retrouver, où que ce soit (voir lib/recherche).
      ...(q
        ? [
            filtreMots(q, (m) => ({
              OR: [
                { companyName: { contains: m } },
                { contactName: { contains: m } },
                { clientCode: { contains: m } },
                { email: { contains: m } },
                // Côté Hébergement, la ligne s'INTITULE par le domaine
                // (« dianerenaudcpa.com ») et la raison sociale n'est qu'en
                // sous-titre : chercher ce qu'on lit à l'écran doit marcher.
                //
                // Le domaine a sa propre table depuis le 2026-09-29. On cherche
                // aussi le CLIENT FINAL : sous un revendeur, c'est le seul nom
                // qui désigne le vrai propriétaire du site, et le chercher ne
                // donnait rien. La note reste fouillée — elle a porté le domaine
                // pendant des mois, et elle porte encore « Certificat SSL ».
                {
                  services: {
                    some: {
                      deletedAt: null,
                      ...inDivision,
                      OR: [
                        { domain: { name: { contains: m } } },
                        { domain: { endClientName: { contains: m } } },
                        { notes: { contains: m } },
                        // …et par numéro de facture, pour retrouver le client.
                        { lastQbInvoiceNo: { contains: m } },
                        { lastItcloudInvoiceNo: { contains: m } },
                      ],
                    },
                  },
                },
              ],
            })),
          ]
        : []),
    ],
  };

  // Tri par échéance : l'agrégat (prochaine échéance) n'est pas triable en
  // SQL → on charge tous les clients filtrés (quelques centaines), on trie,
  // puis on pagine en mémoire. Tri par nom : pagination SQL classique.
  const byEcheance = tri === "echeance";
  const [clients, total] = await Promise.all([
    prisma.client.findMany({
      where,
      orderBy: { companyName: "asc" },
      ...(byEcheance ? {} : { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
      select: {
        id: true, companyName: true, contactName: true, clientCode: true,
        email: true, phone: true, status: true, urgencyDays: true, isReseller: true,
        reseller: { select: { companyName: true, resellerFee: true } },
        // Agrégats de facturation : indirect seulement (Direct = ITCloud facture)
        services: {
          where: { deletedAt: null, status: "ACTIF", billingMode: "INDIRECT", ...inDivision },
          select: {
            quantity: true, unitPrice: true, unitCost: true, renewalDate: true, notes: true, resellerFee: true,
            product: { select: { billingCycle: true, name: true } },
            domain: { select: { name: true, endClientName: true, principal: true } },
          },
        },
      },
    }),
    prisma.client.count({ where }),
  ]);

  // Agrégats par client : total mensuel, profit, prochaine échéance
  const rows = clients.map((c) => {
    let monthly = 0;
    let profit = 0;
    let nextRenewal: Date | null = null;
    for (const s of c.services) {
      const months = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
      // Net de la cote du revendeur, s'il y en a un (voir lib/cote-revendeur).
      const cote = coteMensuelle(division, s.quantity, c.reseller?.resellerFee, coteDuService(c.reseller, s.resellerFee));
      monthly += (Number(s.unitPrice) * s.quantity) / months - cote;
      profit += ((Number(s.unitPrice) - Number(s.unitCost)) * s.quantity) / months - cote;
      if (s.renewalDate && (!nextRenewal || s.renewalDate < nextRenewal)) {
        nextRenewal = s.renewalDate;
      }
    }
    // Le domaine identifie le site aux yeux de Keven. Il a sa propre colonne
    // depuis le 2026-09-29 ; domaineDeService lit encore la note en repli, pour
    // les services d'avant la migration.
    const domaines = [
      ...new Set(c.services.map((x) => domaineDeService(x)).filter(Boolean)),
    ].sort();
    // Côté Hébergement, Keven identifie un client par son site, pas par sa
    // raison sociale. Un revendeur garde son nom : « domaine principal » n'a
    // aucun sens pour Acxzon et ses 57 sites.
    const principal = c.isReseller ? "" : domainePrincipal(c.services);

    return {
      ...c,
      domaines,
      principal,
      serviceCount: c.services.length,
      monthly,
      profit,
      nextRenewal,
      urgency: renewalUrgency(nextRenewal, "ACTIF", c.urgencyDays),
    };
  });

  let pageRows = rows;
  if (byEcheance) {
    rows.sort((a, b) => {
      if (!a.nextRenewal) return 1;
      if (!b.nextRenewal) return -1;
      return a.nextRenewal.getTime() - b.nextRenewal.getTime();
    });
    pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const buildUrl = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    const merged = { q, statut, tri, page: "", ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    const qs = params.toString();
    return qs ? `/clients?${qs}` : "/clients";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Clients</h1>
          <p className="text-sm text-muted-foreground">
            {total} clients — la pastille indique l&apos;urgence de la prochaine
            facturation. Clique un client pour ouvrir sa fiche.
            {q && division !== "ITCLOUD" && (
              <>
                {" "}
                La recherche couvre{" "}
                <strong>tes clients, les revendeurs et les noms de domaine</strong>.
              </>
            )}
          </p>
        </div>
        <NewClientButton />
      </div>

      {division !== "ITCLOUD" && (
      <div className="flex gap-1 rounded-lg border bg-muted/40 p-1 text-sm w-fit">
        {[
          { code: "clients", label: "Mes clients" },
          { code: "revendeurs", label: "Revendeurs" },
        ].map((t) => (
          <Link
            key={t.code}
            href={`/clients?vue=${t.code}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={cn(
              "rounded-md px-3 py-1.5 font-medium transition-colors",
              vue === t.code
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>
      )}

      <form className="flex flex-wrap gap-2" action="/clients">
        <input type="hidden" name="vue" value={vue} />
        <Input
          name="q"
          defaultValue={q}
          placeholder="Nom, contact, code ou courriel…"
          className="w-72"
        />
        <select
          name="statut"
          defaultValue={statut}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          <option value="ACTIF">Actifs</option>
          <option value="SUSPENDU">Suspendus</option>
          <option value="INACTIF">Inactifs</option>
          <option value="TOUS">Tous</option>
        </select>
        <select
          name="tri"
          defaultValue={tri}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          <option value="nom">Tri : nom</option>
          <option value="echeance">Tri : prochaine échéance</option>
        </select>
        <Button type="submit" variant="secondary">Filtrer</Button>
      </form>

      {pageRows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <Users className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Aucun client ne correspond à ces filtres.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {pageRows.map((c) => (
              <Link
                key={c.id}
                href={`/clients/${c.id}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50"
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-2.5 w-2.5 shrink-0 rounded-full",
                    c.urgency ? URGENCY_DOT[c.urgency] : "bg-muted-foreground/20",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">
                      {division === "ITCLOUD" ? c.companyName : c.principal || c.companyName}
                    </span>
                    {c.status !== "ACTIF" && (
                      <Badge variant="secondary">{c.status === "INACTIF" ? "Inactif" : "Suspendu"}</Badge>
                    )}
                    {c.isReseller && (
                      <Badge variant="outline">Revendeur</Badge>
                    )}
                    {c.reseller && (
                      <Badge variant="outline" title="Facturé via ce revendeur">via {c.reseller.companyName}</Badge>
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {division === "ITCLOUD"
                      ? [c.contactName, c.clientCode, c.email].filter(Boolean).join(" · ") || "—"
                      : [
                          c.companyName,
                          c.domaines.length > 1 ? `${c.domaines.length} domaines` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </span>
                </span>
                <span className="w-24 shrink-0 text-center">
                  {c.nextRenewal ? (
                    <>
                      <span
                        className={cn(
                          "block text-lg font-bold tabular-nums leading-tight",
                          c.urgency === "rouge"
                            ? "text-red-600 dark:text-red-400"
                            : c.urgency === "jaune"
                              ? "text-yellow-600 dark:text-yellow-400"
                              : "text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        {daysUntil(c.nextRenewal)} j
                      </span>
                      <span className="block text-xs tabular-nums text-muted-foreground">
                        {c.nextRenewal.toLocaleDateString("fr-CA")}
                      </span>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </span>
                <span className="hidden w-20 shrink-0 text-right text-sm text-muted-foreground sm:block">
                  {c.serviceCount} service{c.serviceCount > 1 ? "s" : ""}
                </span>
                <span className="w-28 shrink-0 text-right text-sm">
                  <span className="block tabular-nums font-medium">
                    {cad.format(c.monthly)}/mois
                  </span>
                  <span
                    className={cn(
                      "block text-xs tabular-nums",
                      c.profit < 0 ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {c.profit >= 0 ? "+" : ""}{cad.format(c.profit)}/mois
                  </span>
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {page} de {pageCount} — {total} clients
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              disabled={page <= 1}
              render={<Link href={buildUrl({ page: String(page - 1) })} />}
            >
              <ChevronLeft className="h-4 w-4" /> Précédent
            </Button>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              disabled={page >= pageCount}
              render={<Link href={buildUrl({ page: String(page + 1) })} />}
            >
              Suivant <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
