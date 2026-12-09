import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Wrench } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { currentDivision, serviceDivisionFilter } from "@/lib/division";
import { filtreMots } from "@/lib/recherche";
import { nommeurDeCompagnie } from "@/infrastructure/quickbooks/store";
import { ServiceCard } from "@/components/service-card";
import { CarteOrdonnee, OrdreFige } from "@/components/ordre-fige";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { coteDuService, coteParLicence } from "@/lib/cote-revendeur";

export const metadata: Metadata = { title: "Services" };

const PAGE_SIZE = 50;

type SearchParams = Promise<{
  q?: string;
  statut?: string;
  facturation?: string;
  tri?: string;
  page?: string;
}>;

export default async function ServicesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;

  const {
    q = "",
    statut = "ACTIF",
    facturation = "INDIRECT",
    tri = "client",
    page: pageRaw,
  } = await searchParams;
  const page = Math.max(1, parseInt(pageRaw ?? "1") || 1);
  const byRenewal = tri === "echeance";

  const division = await currentDivision();

  const where = {
    tenantId,
    deletedAt: null,
    ...serviceDivisionFilter(division),
    ...(statut && statut !== "TOUS" ? { status: statut as never } : {}),
    // Direct = ITCloud facture le client : masqué par défaut (rien à refacturer)
    ...(facturation !== "TOUS" ? { billingMode: facturation as never } : {}),
    // le tri par échéance sert à la refacturation : seuls les services datés comptent
    ...(byRenewal ? { renewalDate: { not: null } } : {}),
    // La recherche doit atteindre le CLIENT FINAL, pas seulement celui qu'on
    // facture. Chez un revendeur (Pclogic, Acxzon), companyName dit « Pclogic »
    // pour 152 sites : chercher le site d'un vrai client ne donnait rien. Le
    // domaine et le nom du client final sont donc dans le filtre.
    // Et chaque MOT tapé doit s'y retrouver, où que ce soit (voir lib/recherche).
    ...filtreMots(q, (m) => ({
      OR: [
        { client: { companyName: { contains: m } } },
        { client: { clientCode: { contains: m } } },
        { product: { name: { contains: m } } },
        { domain: { name: { contains: m } } },
        { domain: { endClientName: { contains: m } } },
        { notes: { contains: m } },
        // Un numéro de facture tapé dans la recherche sort les services qui
        // la portent (Keven, 2026-10-12) — QuickBooks ou ITCloud.
        { lastQbInvoiceNo: { contains: m } },
        { lastItcloudInvoiceNo: { contains: m } },
      ],
    })),
  };

  const [services, total] = await Promise.all([
    prisma.clientService.findMany({
      where,
      orderBy: byRenewal
        ? [{ renewalDate: "asc" }]
        : [{ client: { companyName: "asc" } }, { product: { name: "asc" } }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, clientId: true, quantity: true, quantityManual: true, renewalDateManual: true, unitCost: true, unitPrice: true, resellerFee: true,
        status: true, renewalDate: true,
        lastQbInvoiceNo: true, lastQbInvoiceRealm: true, lastItcloudInvoiceNo: true, notes: true,
        billingMode: true, monthlyBilling: true,
        client: { select: { id: true, companyName: true, urgencyDays: true, isReseller: true, reseller: { select: { resellerFee: true } } } },
        product: { select: { name: true, billingCycle: true, msrp: true } },
        domain: { select: { id: true, name: true, endClientName: true, principal: true } },
      },
    }),
    prisma.clientService.count({ where }),
  ]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const nomCompagnie = await nommeurDeCompagnie(tenantId);

  const buildUrl = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    const merged = { q, statut, facturation, tri, page: "", ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    const qs = params.toString();
    return qs ? `/services?${qs}` : "/services";
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Services</h1>
        <p className="text-sm text-muted-foreground">
          {total} services — prix affichés <strong>par mois</strong>, prix de
          vente modifiable directement. Couleur = urgence de refacturation :{" "}
          <span className="font-medium text-red-600">rouge</span> à partir du
          seuil d&apos;alerte du client (bouton « Alerte 30/45/60 j » sur sa fiche),{" "}
          <span className="font-medium text-yellow-600">jaune</span> dans les
          30 jours qui précèdent, vert ensuite.
        </p>
      </div>

      <form className="flex flex-wrap gap-2" action="/services">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Client, code ou produit…"
          className="w-64"
        />
        <select
          name="statut"
          defaultValue={statut}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          <option value="ACTIF">Actifs</option>
          <option value="SUSPENDU">Suspendus</option>
          <option value="ANNULE">Annulés</option>
          <option value="EXPIRE">Expirés</option>
          <option value="TOUS">Tous</option>
        </select>
        <select
          name="facturation"
          defaultValue={facturation}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          <option value="INDIRECT">Indirects (je facture)</option>
          <option value="DIRECT">Directs (ITCloud facture)</option>
          <option value="TOUS">Toutes facturations</option>
        </select>
        <select
          name="tri"
          defaultValue={tri}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          <option value="client">Tri : client</option>
          <option value="echeance">Tri : échéance (à facturer)</option>
        </select>
        <Button type="submit" variant="secondary">Filtrer</Button>
      </form>

      {services.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <Wrench className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Aucun service ne correspond à ces filtres.
            </p>
          </CardContent>
        </Card>
      ) : (
        <OrdreFige ordre={services.map((s) => s.id)} className="gap-2">
          {services.map((s) => (
            <CarteOrdonnee key={s.id} id={s.id}>
            <ServiceCard
              division={division}
              service={{
                id: s.id,
                clientId: s.clientId,
                quantity: s.quantity,
                quantityManual: s.quantityManual,
                renewalDateManual: s.renewalDateManual,
                unitCost: Number(s.unitCost),
                unitPrice: Number(s.unitPrice),
                status: s.status,
                billingMode: s.billingMode,
                renewalDate: s.renewalDate,
                lastQbInvoiceNo: s.lastQbInvoiceNo,
                qbCompagnie: nomCompagnie(s.lastQbInvoiceRealm),
                lastItcloudInvoiceNo: s.lastItcloudInvoiceNo,
                notes: s.notes,
                monthlyBilling: s.monthlyBilling,
                urgencyDays: s.client.urgencyDays,
                product: {
                  name: s.product.name,
                  billingCycle: s.product.billingCycle,
                  msrp: Number(s.product.msrp),
                },
                client: s.client,
                domain: s.domain,
                isReseller: s.client.isReseller,
                coteLicence: coteParLicence(division, s.client.reseller?.resellerFee, coteDuService(s.client.reseller, s.resellerFee)),
                coteModifiable: !!s.client.reseller && division === "ITCLOUD",
              }}
            />
            </CarteOrdonnee>
          ))}
        </OrdreFige>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {page} de {pageCount} — {total} services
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
