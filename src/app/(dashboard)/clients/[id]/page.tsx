import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Globe, Mail, Phone } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { currentDivision, serviceDivisionFilter } from "@/lib/division";
import { domainePrincipal } from "@/lib/domaine";
import { CYCLE_MONTHS, ServiceCard } from "@/components/service-card";
import { UrgencyDaysToggle } from "@/components/urgency-days-toggle";
import { RetirerInterne, RetirerRevendeur } from "@/components/statut-client";
import { ResellerSelect } from "@/components/reseller-select";
import { SupprimerClient } from "@/components/supprimer-client";
import { FacturerGroupe } from "@/components/facturer-groupe";
import { AjouterService } from "@/components/ajouter-service";
import { grouperPourFacturation } from "@/lib/groupe-facturation";
import { coteDuService, coteMensuelle, coteParLicence } from "@/lib/cote-revendeur";
import { comparerProduits } from "@/lib/ordre-produits";
import { nommeurDeCompagnie } from "@/infrastructure/quickbooks/store";
import { InlineTextInput } from "@/components/inline-text-input";
import {
  updateClientCompanyName,
  updateClientContactName,
  updateClientEmail,
  updateClientMainDomain,
  updateClientPhone,
  updateClientResellerFee,
} from "@/app/(dashboard)/clients/actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const cad = new Intl.NumberFormat("fr-CA", {
  style: "currency",
  currency: "CAD",
});

const STATUS_LABEL: Record<string, string> = {
  ACTIF: "Actif",
  SUSPENDU: "Suspendu",
  INACTIF: "Inactif",
};

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const client = await prisma.client.findUnique({
    where: { id },
    select: { companyName: true },
  });
  return { title: client?.companyName ?? "Client" };
}

export default async function ClientPage({ params }: Props) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { id } = await params;
  const division = await currentDivision();

  const client = await prisma.client.findUnique({
    where: { id },
    select: {
      id: true, tenantId: true, companyName: true, contactName: true,
      clientCode: true, email: true, phone: true, status: true,
      urgencyDays: true, isReseller: true, internal: true,
      resellerId: true, resellerFee: true,
      reseller: { select: { id: true, companyName: true, resellerFee: true } },
      mainDomain: { select: { id: true, name: true } },
      services: {
        // Fiche cloisonnee : cote Hebergement on ne voit que les domaines et
        // l'hebergement du client, cote ITCloud que ses licences. Ses KPI se
        // recalculent en consequence.
        where: { deletedAt: null, ...serviceDivisionFilter(division) },
        orderBy: [{ status: "asc" }, { renewalDate: "asc" }],
        select: {
          id: true, quantity: true, quantityManual: true, renewalDateManual: true, unitCost: true, unitPrice: true, resellerFee: true,
          status: true, billingMode: true, renewalDate: true,
          lastQbInvoiceNo: true, lastQbInvoiceRealm: true, lastItcloudInvoiceNo: true, notes: true, serverName: true,
          domain: { select: { id: true, name: true, endClientName: true, principal: true } },
          monthlyBilling: true,
          product: { select: { name: true, billingCycle: true, msrp: true } },
        },
      },
    },
  });
  if (!client || client.tenantId !== session.user.tenantId) notFound();
  const nomCompagnie = await nommeurDeCompagnie(session.user.tenantId);
  // Les revendeurs, pour le menu « Facturé via » ; et, sur la fiche d'un
  // revendeur, la liste de ses clients — c'est ce qu'il a d'intéressant.
  const [revendeurs, clientsRevendus] = await Promise.all([
    prisma.client.findMany({
      where: { tenantId: session.user.tenantId, isReseller: true, deletedAt: null, id: { not: id } },
      orderBy: { companyName: "asc" },
      select: { id: true, companyName: true },
    }),
    client.isReseller
      ? prisma.client.findMany({
          where: { tenantId: session.user.tenantId, resellerId: id, deletedAt: null },
          orderBy: { companyName: "asc" },
          select: {
            id: true, companyName: true, status: true,
            // Les services de la division affichée : la fiche d'un revendeur
            // se lit d'un côté à la fois, comme toutes les autres.
            services: {
              where: { deletedAt: null, status: "ACTIF", ...serviceDivisionFilter(division) },
              select: { renewalDate: true, unitPrice: true, unitCost: true, quantity: true, billingMode: true, resellerFee: true, product: { select: { billingCycle: true } } },
            },
            _count: { select: { services: { where: { deletedAt: null } } } },
          },
        })
      : Promise.resolve([]),
  ]);
  const suffixeCompagnie = (realm: string | null | undefined) => {
    const nom = nomCompagnie(realm);
    return nom ? ` · ${nom}` : "";
  };

  // Produits disponibles pour ajouter un service sous ce client : ceux de la
  // division active, actifs. Le prix se remplira depuis leur PDSF.
  const produitsDispo = await prisma.product.findMany({
    where: { tenantId: session.user.tenantId, division, deletedAt: null, active: true },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, msrp: true, partnerCost: true, billingCycle: true,
      suggestedPrice: true,
    },
  });
  // Les sauvegardes par grosseur (5, 10, 20 Go…), pas 100 avant 10.
  produitsDispo.sort(comparerProduits);

  const active = client.services.filter((s) => s.status === "ACTIF");
  // Ce que « Facturer tous les services » couvrira : les DIRECT sont facturés
  // par ITCloud, ils ne passent jamais par une facture de Keven.
  const nbFacturables = active.filter((s) => s.billingMode === "INDIRECT").length;
  // Client d'un revendeur : la cote qu'on lui laisse par licence sort du
  // revenu. Une licence vendue 21 $ avec 1 $ de cote rapporte 20 $.
  let monthly = 0;
  let profit = 0;
  let licenses = 0;
  let coteTotale = 0;
  for (const s of active) {
    if (s.billingMode !== "INDIRECT") continue; // Direct = facturé par ITCloud
    const months = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
    const cote = coteMensuelle(division, s.quantity, client.reseller?.resellerFee, coteDuService(client.reseller, s.resellerFee));
    monthly += (Number(s.unitPrice) * s.quantity) / months - cote;
    profit += ((Number(s.unitPrice) - Number(s.unitCost)) * s.quantity) / months - cote;
    coteTotale += cote;
    licenses += s.quantity;
  }

  // Tableau de bord du revendeur : ce que ses clients rapportent, de ce côté
  // (ITCloud ou Hébergement). Vendu = ce qu'on lui facture avant sa cote.
  const lignesRevendeur = clientsRevendus
    // Un client rattaché mais sans service de ce côté n'a rien à montrer ici ;
    // celui qui n'a encore AUCUN service reste visible, il vient d'être créé.
    .filter((c) => c.services.length > 0 || c._count.services === 0)
    .map((c) => {
      let vendu = 0;
      let cout = 0;
      let cote = 0;
      let licences = 0;
      for (const s of c.services) {
        if (s.billingMode !== "INDIRECT") continue;
        const months = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
        vendu += (Number(s.unitPrice) * s.quantity) / months;
        cout += (Number(s.unitCost) * s.quantity) / months;
        cote += coteMensuelle(division, s.quantity, client.resellerFee, s.resellerFee);
        licences += s.quantity;
      }
      const proche = c.services.map((s) => s.renewalDate).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
      return { id: c.id, nom: c.companyName, services: c.services.length, licences, vendu, cote, net: vendu - cote, profit: vendu - cote - cout, proche };
    });
  const totalRevendeur = lignesRevendeur.reduce(
    (t, l) => ({ licences: t.licences + l.licences, vendu: t.vendu + l.vendu, cote: t.cote + l.cote, net: t.net + l.net, profit: t.profit + l.profit }),
    { licences: 0, vendu: 0, cote: 0, net: 0, profit: 0 },
  );

  const others = client.services.filter((s) => s.status !== "ACTIF");

  const toCard = (s: (typeof client.services)[number]) => ({
    id: s.id,
    clientId: id,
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
    // Sans ces deux lignes, le champ Domaine s'affiche vide et « Client du
    // site » disparaît — alors que la note ne porte plus le domaine.
    domain: s.domain,
    isReseller: client.isReseller,
    monthlyBilling: s.monthlyBilling,
    urgencyDays: client.urgencyDays,
    internal: client.internal,
    coteLicence: coteParLicence(division, client.reseller?.resellerFee, coteDuService(client.reseller, s.resellerFee)),
    coteModifiable: !!client.reseller && division === "ITCLOUD",
    product: {
      name: s.product.name,
      billingCycle: s.product.billingCycle,
      msrp: Number(s.product.msrp),
    },
  });

  // Groupement par domaine : chez un revendeur (Pclogic 147 services, Acxzon
  // 72), une liste plate est illisible — le domaine identifie le site, donc
  // « le client du revendeur ». Utile aussi pour un client a plusieurs sites.
  const principal = client.isReseller || division === "ITCLOUD"
    ? ""
    : domainePrincipal(client.services);

  // Groupe de facturation : les services partis sur la MÊME facture QuickBooks
  // se retrouvent ensemble. Chez un revendeur, c'est ce qui fait apparaître le
  // vrai client final — Demers Bicycle et ses 9 services, plutôt que 8 groupes
  // de domaines éparpillés parmi les 57 sites d'Acxzon.
  const groupes = grouperPourFacturation(active);
  const grouper = division !== "ITCLOUD" && groupes.length >= 2;

  // Chez un revendeur, « facturer tout » toucherait la centaine de sites de ses
  // propres clients : la facturation s'y fait groupe par groupe.
  const facturerEnHaut =
    !(client.isReseller && division !== "ITCLOUD") && !client.internal && nbFacturables > 0;
  // Un bouton « Facturé » par ligne ferait double emploi. Il ne reste que si
  // rien d'autre sur la page ne permet de facturer.
  const factureParLigne = !facturerEnHaut && !grouper;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/clients"
          className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Clients
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">
            {principal || client.companyName}
          </h1>
          {principal && (
            <span className="text-sm text-muted-foreground">{client.companyName}</span>
          )}
          {client.status !== "ACTIF" && (
            <Badge variant="secondary">{STATUS_LABEL[client.status]}</Badge>
          )}
          <UrgencyDaysToggle clientId={client.id} urgencyDays={client.urgencyDays} />
          {facturerEnHaut && (
            <FacturerGroupe
              clientId={client.id}
              label={`Facturer tous les services (${nbFacturables})`}
            />
          )}
          {/* Seulement sur ceux qui le sont : un revendeur s'ajoute dans
              l'onglet Revendeurs, « mon entreprise » se coche à la création
              du client (2026-12-29). */}
          {client.isReseller && <RetirerRevendeur clientId={client.id} />}
          {client.internal && <RetirerInterne clientId={client.id} />}
          {!client.isReseller && (
            <ResellerSelect
              clientId={client.id}
              valeur={client.resellerId}
              revendeurs={revendeurs.map((r) => ({ id: r.id, nom: r.companyName }))}
            />
          )}
          <SupprimerClient clientId={client.id} nom={principal || client.companyName} services={active.length} />
        </div>
        {/* Le domaine principal : LE site du client, à part de sa raison
            sociale. Vide chez un revendeur — ses 152 sites appartiennent à
            d'autres, et c'est la fiche de chaque domaine qui le dit. */}
        {division !== "ITCLOUD" && !client.isReseller && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs font-medium text-muted-foreground">
              Domaine principal
            </span>
            <InlineTextInput
              id={client.id}
              value={client.mainDomain?.name ?? ""}
              action={updateClientMainDomain}
              label="Domaine principal du client"
              placeholder="exemple.com"
              inputClassName="w-52"
            />
            {client.mainDomain && (
              <Link
                href={`/domaines/${client.mainDomain.id}`}
                className="text-xs text-muted-foreground hover:underline"
              >
                voir la fiche du site
              </Link>
            )}
          </div>
        )}
        {/* La fiche se corrige sur place : chaque champ est un champ texte,
            Entrée ou clic ailleurs enregistre. */}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="text-xs font-medium">Entreprise</span>
            <InlineTextInput
              id={client.id}
              value={client.companyName}
              action={updateClientCompanyName}
              label="Nom de l'entreprise"
              placeholder="Nom de l'entreprise"
              inputClassName="w-56"
              copyButton={false}
            />
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="text-xs font-medium">Contact</span>
            <InlineTextInput
              id={client.id}
              value={client.contactName ?? ""}
              action={updateClientContactName}
              label="Nom du contact"
              placeholder="Nom du contact"
              inputClassName="w-44"
              copyButton={false}
            />
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Phone className="h-3.5 w-3.5" />
            <InlineTextInput
              id={client.id}
              value={client.phone ?? ""}
              action={updateClientPhone}
              label="Téléphone"
              placeholder="Téléphone / cellulaire"
              inputClassName="w-40"
            />
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5" />
            <InlineTextInput
              id={client.id}
              value={client.email ?? ""}
              action={updateClientEmail}
              label="Courriel"
              placeholder="Courriel"
              inputClassName="w-56"
            />
          </span>
          {client.clientCode && (
            <Badge variant="outline" title="Code client ITCloud">{client.clientCode}</Badge>
          )}
        </div>
      </div>

      <div className={`grid grid-cols-2 gap-4 ${client.internal ? "lg:grid-cols-2" : "lg:grid-cols-4"}`}>
        {[
          { label: "Services actifs", value: String(active.length) },
          { label: "Licences", value: String(licenses) },
          // Client interne (mon entreprise) : pas de revenu/profit à afficher.
          ...(client.internal
            ? []
            : [
                {
                  label: coteTotale > 0 ? "Revenu net" : "Revenu",
                  value: `${cad.format(monthly * 12)}/an`,
                  sub: coteTotale > 0
                    ? `${cad.format(monthly)}/mois · après ${cad.format(coteTotale)}/mois de cote à ${client.reseller?.companyName}`
                    : `${cad.format(monthly)}/mois`,
                },
                {
                  label: "Profit",
                  value: `${profit >= 0 ? "+" : ""}${cad.format(profit * 12)}/an`,
                  sub: `${profit >= 0 ? "+" : ""}${cad.format(profit)}/mois`,
                },
              ]),
        ].map(({ label, value, sub }) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
              {sub && (
                <p className="text-xs tabular-nums text-muted-foreground">{sub}</p>
              )}
            </CardHeader>
          </Card>
        ))}
      </div>

      {client.isReseller && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-lg font-semibold">
              Clients facturés via {client.companyName}
              <span className="ml-2 text-sm font-normal text-muted-foreground">{lignesRevendeur.length}</span>
            </h2>
            {division === "ITCLOUD" && (
              <label className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                <span className="text-xs font-medium">Cote par licence</span>
                <InlineTextInput
                  id={client.id}
                  value={client.resellerFee === null ? "" : Number(client.resellerFee).toFixed(2).replace(".", ",")}
                  action={updateClientResellerFee}
                  label="Cote du revendeur, en dollars par licence par mois"
                  placeholder="0,00"
                  inputClassName="w-20 text-right"
                  copyButton={false}
                />
                <span className="text-xs">$ / mois</span>
              </label>
            )}
          </div>
          {lignesRevendeur.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun client rattaché. Sur la fiche d&apos;un client, choisis « Facturé via ».</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
                {[
                  { label: "Clients", value: String(lignesRevendeur.length) },
                  { label: division === "ITCLOUD" ? "Licences" : "Services", value: String(division === "ITCLOUD" ? totalRevendeur.licences : lignesRevendeur.reduce((t, l) => t + l.services, 0)) },
                  { label: "Vendu", value: `${cad.format(totalRevendeur.vendu * 12)}/an`, sub: `${cad.format(totalRevendeur.vendu)}/mois` },
                  ...(division === "ITCLOUD"
                    ? [
                        { label: "Sa cote", value: `${cad.format(totalRevendeur.cote * 12)}/an`, sub: `${cad.format(totalRevendeur.cote)}/mois` },
                        {
                          label: "Mon profit",
                          value: `${totalRevendeur.profit >= 0 ? "+" : ""}${cad.format(totalRevendeur.profit * 12)}/an`,
                          sub: `${cad.format(totalRevendeur.net)}/mois de revenu net`,
                        },
                      ]
                    : []),
                ].map(({ label, value, sub }) => (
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
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="px-4 py-2 font-medium">Client</th>
                        <th className="px-3 py-2 text-right font-medium">{division === "ITCLOUD" ? "Licences" : "Services"}</th>
                        <th className="px-3 py-2 text-right font-medium">Vendu / mois</th>
                        {division === "ITCLOUD" && (
                          <>
                            <th className="px-3 py-2 text-right font-medium">Sa cote</th>
                            <th className="px-3 py-2 text-right font-medium">Revenu net</th>
                            <th className="px-3 py-2 text-right font-medium">Mon profit</th>
                          </>
                        )}
                        <th className="px-4 py-2 text-right font-medium">Échéance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {lignesRevendeur.map((l) => (
                        <tr key={l.id} className="hover:bg-muted/50">
                          <td className="px-4 py-2">
                            <Link href={`/clients/${l.id}`} className="font-medium hover:underline">{l.nom}</Link>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{division === "ITCLOUD" ? l.licences : l.services}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{cad.format(l.vendu)}</td>
                          {division === "ITCLOUD" && (
                            <>
                              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{l.cote > 0 ? `−${cad.format(l.cote)}` : "—"}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{cad.format(l.net)}</td>
                              <td className={`px-3 py-2 text-right tabular-nums ${l.profit < 0 ? "text-destructive" : ""}`}>{cad.format(l.profit)}</td>
                            </>
                          )}
                          <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{l.proche ? l.proche.toLocaleDateString("fr-CA") : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t font-medium">
                        <td className="px-4 py-2">Total</td>
                        <td className="px-3 py-2 text-right tabular-nums">{division === "ITCLOUD" ? totalRevendeur.licences : lignesRevendeur.reduce((t, l) => t + l.services, 0)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{cad.format(totalRevendeur.vendu)}</td>
                        {division === "ITCLOUD" && (
                          <>
                            <td className="px-3 py-2 text-right tabular-nums">{totalRevendeur.cote > 0 ? `−${cad.format(totalRevendeur.cote)}` : "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cad.format(totalRevendeur.net)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cad.format(totalRevendeur.profit)}</td>
                          </>
                        )}
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </CardContent>
              </Card>
            </>
          )}
        </section>
      )}

      <AjouterService
        clientId={client.id}
        hebergement={division !== "ITCLOUD"}
        internal={client.internal}
        serveurSuggere={active.find((s) => s.serverName)?.serverName ?? null}
        produits={produitsDispo.map((p) => ({
          id: p.id,
          name: p.name,
          msrp: Number(p.msrp),
          partnerCost: Number(p.partnerCost),
          suggestedPrice: p.suggestedPrice === null ? null : Number(p.suggestedPrice),
          cycle: p.billingCycle,
        }))}
      />

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">
          Services actifs ({active.length})
          {grouper && (
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              · {groupes.length} groupes de facturation
            </span>
          )}
        </h2>
        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun service actif.</p>
        ) : grouper ? (
          groupes.map((g) => (
            <div key={g.cle} className="space-y-2">
              <h3 className="flex flex-wrap items-center gap-2 pt-2 text-sm font-medium">
                <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                {g.titre}
                <span className="text-xs font-normal text-muted-foreground">
                  {g.services.length} service{g.services.length > 1 ? "s" : ""}
                  {g.facture ? ` · facture ${g.facture}${suffixeCompagnie(g.factureRealm)}` : ""}
                </span>
                {!client.internal && g.services.some((x) => x.billingMode === "INDIRECT") && (
                  <FacturerGroupe serviceId={g.services[0].id} label="Facturer ce groupe" compact />
                )}
              </h3>
              {g.services.map((s) => (
                <ServiceCard division={division} key={s.id} service={toCard(s)} montrerFacture={factureParLigne} />
              ))}
            </div>
          ))
        ) : (
          active.map((s) => (
            <ServiceCard division={division} key={s.id} service={toCard(s)} montrerFacture={factureParLigne} />
          ))
        )}
      </section>

      {others.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-muted-foreground">
            Autres services ({others.length})
          </h2>
          {others.map((s) => (
            <ServiceCard
              division={division}
              key={s.id}
              service={toCard(s)}
            />
          ))}
        </section>
      )}
    </div>
  );
}
