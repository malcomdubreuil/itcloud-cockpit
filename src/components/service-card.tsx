import Link from "next/link";
import { Globe } from "lucide-react";
import { MoneyInput } from "@/components/money-input";
import { InlineTextInput } from "@/components/inline-text-input";
import { ServiceActions } from "@/components/service-actions";
import { QuantityInput } from "@/components/quantity-input";
import { RenewalDateInput } from "@/components/renewal-date-input";
import { MonthlyBillingToggle } from "@/components/monthly-billing-toggle";
import { CompagnieFactureToggle } from "@/components/compagnie-facture-toggle";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { venduALannee } from "@/lib/prix";
import {
  updateServicePrice,
  updateServicePriceMonthly,
  updateQbInvoiceNo,
  updateItcloudInvoiceNo,
  updateServiceNotes,
  updateServiceDomain,
  updateServiceQuantity,
  updateServiceResellerFee,
} from "@/app/(dashboard)/services/actions";

// Carte service partagée (page Services + fiche client) : montants en mensuel
// sur la ligne principale, n° de factures avec copie, note, couleur d'urgence
// de refacturation (rouge ≤ 30 j, jaune 30-60 j, vert au-delà).

const CYCLE_LABEL: Record<string, string> = {
  MENSUEL: "Mensuel",
  ANNUEL: "Annuel",
  TRIMESTRIEL: "Trimestriel",
};

export const CYCLE_MONTHS: Record<string, number> = {
  MENSUEL: 1,
  TRIMESTRIEL: 3,
  ANNUEL: 12,
};

const CYCLE_SUFFIX: Record<string, string> = {
  MENSUEL: "/mois",
  TRIMESTRIEL: "/trim.",
  ANNUEL: "/an",
};

const STATUS_LABEL: Record<string, string> = {
  ACTIF: "Actif",
  SUSPENDU: "Suspendu",
  ANNULE: "Annulé",
  EXPIRE: "Expiré",
  EN_ATTENTE: "En attente",
};

const cad = new Intl.NumberFormat("fr-CA", {
  style: "currency",
  currency: "CAD",
});

type Urgency = "rouge" | "jaune" | "vert" | null;

// Seuil d'urgence choisi par CLIENT (30, 45 ou 60 j) : rouge à partir de ce
// seuil, jaune pendant les 30 jours qui précèdent, vert au-delà.
export function renewalUrgency(
  renewalDate: Date | null,
  status: string,
  urgencyDays = 30,
): Urgency {
  if (!renewalDate || status !== "ACTIF") return null;
  const days = daysUntil(renewalDate);
  if (days <= urgencyDays) return "rouge";
  if (days <= urgencyDays + 30) return "jaune";
  return "vert";
}

export function daysUntil(d: Date): number {
  return Math.ceil((d.getTime() - Date.now()) / 86_400_000);
}

const URGENCY_BORDER: Record<string, string> = {
  rouge: "border-l-red-500",
  jaune: "border-l-yellow-400",
  vert: "border-l-emerald-500",
};

const URGENCY_TEXT: Record<string, string> = {
  rouge: "text-red-600 dark:text-red-400 font-medium",
  jaune: "text-yellow-600 dark:text-yellow-400 font-medium",
  vert: "text-muted-foreground",
};

export type ServiceCardData = {
  id: string;
  clientId: string;
  quantity: number;
  quantityManual: boolean;
  renewalDateManual: boolean;
  unitCost: number;
  unitPrice: number;
  status: string;
  billingMode: string;
  renewalDate: Date | null;
  lastQbInvoiceNo: string | null;
  /** Compagnie QuickBooks qui a émis ce numéro (« God-Info Inc. »). Depuis
   *  l'incorporation, deux séries de numéros coexistent : sans le nom, un
   *  « 2026-0012 » ne dit pas où aller le chercher. */
  qbCompagnie?: string | null;
  lastItcloudInvoiceNo: string | null;
  notes: string | null;
  monthlyBilling: boolean;
  urgencyDays: number;
  /** Client interne (mon entreprise) : on masque tous les prix et la facturation. */
  internal?: boolean;
  product: { name: string; billingCycle: string; msrp: number };
  client?: { id: string; companyName: string };
  /** Le site. NULL = pas encore renseigné (3 services sur 491). */
  domain?: { id: string; name: string; endClientName: string | null } | null;
  /** Le client de l'ERP est un revendeur : le vrai propriétaire du site est
   *  ailleurs, et c'est la seule information qui permet de s'y retrouver. */
  isReseller?: boolean;
  /** Cote laissée au revendeur de ce client, en $ par licence par mois (côté
   *  ITCloud). La marge et le profit affichés en sont nets. */
  coteLicence?: number;
  /** Le client a un revendeur : la cote de CE service se change sur place
   *  (5 $ sur une sauvegarde, 0 pour aucune cote). */
  coteModifiable?: boolean;
};

export function ServiceCard({
  service: s,
  division = "ITCLOUD",
  montrerDomaine = true,
  montrerFacture = true,
}: {
  service: ServiceCardData;
  division?: string;
  /** Faux sur la fiche d'un domaine : le site est déjà le titre de la page.
   *  Un champ vide y laisserait croire que le service n'a pas de domaine, et
   *  une frappe involontaire le rattacherait à un autre site. */
  montrerDomaine?: boolean;
  /** Faux sur la fiche client : le bouton du haut facture déjà, et sa fenêtre
   *  permet de ne cocher qu'un service. */
  montrerFacture?: boolean;
}) {
  // Cote Hebergement, plusieurs champs n'ont aucun sens : le n° de facture
  // ITCloud (ces produits ne viennent pas d'ITCloud) et le cout unitaire (les
  // couts d'hebergement sont globaux, pas par licence — voir la page Couts).
  const itcloud = division === "ITCLOUD";
  // Note remplie = à prendre en compte à la prochaine facture → mise en évidence.
  const hasNote = !!s.notes?.trim();
  // Jamais facturé = ajouté depuis la dernière facture. Son produit et sa
  // quantité passent au bleu pour qu'il saute aux yeux dans une liste de 150
  // lignes, jusqu'à ce qu'il reçoive un numéro de facture.
  const jamaisFacture = !s.lastQbInvoiceNo?.trim() && s.billingMode === "INDIRECT";
  const months = CYCLE_MONTHS[s.product.billingCycle] ?? 1;
  const suffix = CYCLE_SUFFIX[s.product.billingCycle] ?? "";
  // Le prix qu'on lit et qu'on modifie est AU MOIS — licences ITCloud et
  // hébergement — sauf la réservation de nom de domaine et Elementor Pro,
  // qui se vendent à l'année (Keven, 2026-10-18). Le prix enregistré reste
  // au cycle du produit : seule la présentation change.
  const prixAuMois = months > 1 && (itcloud || !venduALannee(s.product.name));
  // …et pour ces produits-là, AUCUN chiffre au mois nulle part : PDSF, coût,
  // prix, revenu, tout se lit à l'année.
  const annuelSeulement = !itcloud && venduALannee(s.product.name);
  // Client d'un revendeur : sa cote sort du prix avant de parler de marge.
  const cote = itcloud ? (s.coteLicence ?? 0) : 0;
  const prixNet = s.unitPrice - cote * months;
  const margin = s.unitPrice > 0 ? ((prixNet - s.unitCost) / s.unitPrice) * 100 : null;
  const profitMonthly = ((prixNet - s.unitCost) * s.quantity) / months;
  // Facturation directe = ITCloud facture le client : aucune urgence pour nous
  const urgency =
    s.billingMode === "DIRECT"
      ? null
      : renewalUrgency(s.renewalDate, s.status, s.urgencyDays);

  return (
    <Card
      className={cn(
        "border-l-4 py-3",
        urgency ? URGENCY_BORDER[urgency] : "border-l-transparent",
      )}
    >
      <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4">
        <div className="min-w-0 flex-1 basis-64">
          {s.client ? (
            <Link
              href={`/clients/${s.client.id}`}
              className="block truncate font-medium hover:underline"
            >
              {s.client.companyName}
            </Link>
          ) : null}
          {/* Nom complet, sur plusieurs lignes au besoin (jamais tronqué). */}
          <p
            className={cn(
              "break-words",
              s.client ? "text-sm text-muted-foreground" : "font-medium",
              jamaisFacture && "font-medium text-blue-600 dark:text-blue-400",
            )}
            title={jamaisFacture ? "Jamais facturé — à ajouter à la prochaine facture" : undefined}
          >
            {s.product.name}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {/* Un SEUL élément pour le cycle : bouton bascule si je facture ce
                service (Indirect), simple badge sinon (facturé par ITCloud). */}
            {s.billingMode === "INDIRECT" ? (
              <MonthlyBillingToggle
                serviceId={s.id}
                monthlyBilling={s.monthlyBilling}
                productCycleLabel={CYCLE_LABEL[s.product.billingCycle]}
              />
            ) : (
              <Badge variant="outline">{CYCLE_LABEL[s.product.billingCycle]}</Badge>
            )}
            {s.billingMode === "DIRECT" && (
              <Badge variant="secondary" title="ITCloud facture ce client directement — rien à refacturer">
                Facturé par ITCloud
              </Badge>
            )}
            {s.status !== "ACTIF" && (
              <Badge variant="secondary">{STATUS_LABEL[s.status]}</Badge>
            )}
            {s.renewalDate && (
              <RenewalDateInput
                id={s.id}
                value={s.renewalDate.toISOString().slice(0, 10)}
                manual={s.renewalDateManual}
                daysClassName={
                  urgency ? URGENCY_TEXT[urgency] : "text-muted-foreground"
                }
              />
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              Fact. QuickBooks
              <InlineTextInput
                id={s.id}
                value={s.lastQbInvoiceNo ?? ""}
                action={updateQbInvoiceNo}
                label="N° facture QuickBooks"
                placeholder="n° facture"
              />
              {s.lastQbInvoiceNo?.trim() && s.qbCompagnie && (
                <CompagnieFactureToggle serviceId={s.id} compagnie={s.qbCompagnie} />
              )}
            </span>
            {itcloud && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                Fact. ITCloud
                <InlineTextInput
                  id={s.id}
                  value={s.lastItcloudInvoiceNo ?? ""}
                  action={updateItcloudInvoiceNo}
                  label="N° facture ITCloud"
                  placeholder="n° facture"
                />
              </span>
            )}
            {/* Le domaine a sa propre colonne depuis 2026-09-29 : il vivait dans
                la note, ce qui empêchait de chercher un site ou de savoir à qui
                il appartenait sous un revendeur. */}
            {!itcloud && montrerDomaine && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                Domaine
                <InlineTextInput
                  id={s.id}
                  value={s.domain?.name ?? ""}
                  action={updateServiceDomain}
                  label="Domaine du service"
                  placeholder="exemple.com"
                  inputClassName="w-44"
                />
                {s.domain && (
                  <Link
                    href={`/domaines/${s.domain.id}`}
                    title="Fiche du site : à qui il est, ses autres services"
                    className="opacity-50 hover:opacity-100"
                  >
                    <Globe className="h-3.5 w-3.5" />
                  </Link>
                )}
              </span>
            )}
            <span className="inline-flex min-w-0 flex-1 basis-52 items-center gap-1.5 text-xs text-muted-foreground">
              {hasNote ? (
                <span className="font-medium text-amber-600 dark:text-amber-400">Note</span>
              ) : (
                "Note"
              )}
              <InlineTextInput
                id={s.id}
                value={s.notes ?? ""}
                action={updateServiceNotes}
                label="Note du service"
                placeholder="note…"
                copyButton={false}
                className="min-w-0 flex-1"
                inputClassName={cn("w-full min-w-32", hasNote && "note-breathe")}
              />
            </span>
          </div>
        </div>

        <div className="flex items-center gap-4 text-sm">
          <div className="text-right">
            <p
              className={cn(
                "text-xs",
                jamaisFacture
                  ? "font-medium text-blue-600 dark:text-blue-400"
                  : "text-muted-foreground",
              )}
            >
              Qté
            </p>
            <div className={cn(jamaisFacture && "text-blue-600 dark:text-blue-400")}>
              <QuantityInput
                id={s.id}
                value={s.quantity}
                manual={s.quantityManual}
                action={updateServiceQuantity}
              />
            </div>
          </div>
          {/* Client interne (mon entreprise) : aucun prix affiché. */}
          {!s.internal && (
          <>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">PDSF</p>
            {prixAuMois ? (
              <>
                <p className="tabular-nums">{cad.format(s.product.msrp / months)}/mois</p>
                {months > 1 && (
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {cad.format(s.product.msrp)}{suffix}
                  </p>
                )}
              </>
            ) : (
              // Un nom de domaine se paie a l'annee : l'afficher a 1,75 $/mois
              // ne correspond a rien de reel pour Keven.
              <>
                <p className="tabular-nums">{cad.format(s.product.msrp)}{suffix}</p>
                {!annuelSeulement && (
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {cad.format(s.product.msrp / months)}/mois
                  </p>
                )}
              </>
            )}
          </div>
          {itcloud && (
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Coût u.</p>
              <p className="tabular-nums">{cad.format(s.unitCost / months)}/mois</p>
              {months > 1 && (
                <p className="text-xs tabular-nums text-muted-foreground">
                  {cad.format(s.unitCost)}{suffix}
                </p>
              )}
            </div>
          )}
          <div className="text-right">
            <p className="text-xs text-muted-foreground">
              Prix de vente u.{prixAuMois ? " /mois" : suffix}
            </p>
            <MoneyInput
              id={s.id}
              value={prixAuMois ? s.unitPrice / months : s.unitPrice}
              action={prixAuMois ? updateServicePriceMonthly : updateServicePrice}
              label={prixAuMois ? "Prix de vente mensuel" : `Prix de vente ${suffix}`}
            />
            {months > 1 && !annuelSeulement && (
              <p className="text-xs tabular-nums text-muted-foreground">
                = {cad.format(prixAuMois ? s.unitPrice : s.unitPrice / months)}
                {prixAuMois ? suffix : "/mois"}
              </p>
            )}
            {s.coteModifiable && itcloud ? (
              <p
                className="mt-1 flex items-center justify-end gap-1.5 text-xs tabular-nums text-muted-foreground"
                title="Cote laissée au revendeur sur chaque licence, chaque mois. 0 = aucune cote sur ce service."
              >
                cote
                <MoneyInput
                  key={cote}
                  id={s.id}
                  value={cote}
                  action={updateServiceResellerFee}
                  label="Cote du revendeur"
                />
                · net {cad.format(prixNet / months)}/mois
              </p>
            ) : cote > 0 && (
              <p
                className="text-xs tabular-nums text-muted-foreground"
                title="Cote laissée au revendeur sur chaque licence, chaque mois"
              >
                −{cad.format(cote)} cote · net {cad.format(prixNet / months)}/mois
              </p>
            )}
          </div>
          <div className="w-24 text-right">
            {itcloud ? (
              <>
                <p className="text-xs text-muted-foreground">Marge</p>
                <p
                  className={cn(
                    "tabular-nums font-medium",
                    margin !== null && margin < 0 && "text-destructive",
                  )}
                >
                  {margin === null ? "—" : `${margin.toFixed(1)} %`}
                </p>
                <p
                  className={cn(
                    "text-xs tabular-nums",
                    profitMonthly < 0 ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {profitMonthly >= 0 ? "+" : ""}{cad.format(profitMonthly)}/mois
                </p>
              </>
            ) : (
              // Pas de marge par service ici : le cout de l'hebergement est
              // global (un serveur, une licence illimitee…), pas par licence.
              // Afficher 100 % serait faux. Le profit reel se lit au tableau
              // de bord, une fois les couts fixes soustraits.
              <>
                <p className="text-xs text-muted-foreground">Revenu</p>
                {annuelSeulement ? (
                  <p className="tabular-nums font-medium">
                    {cad.format(s.unitPrice * s.quantity)}{suffix}
                  </p>
                ) : (
                  <>
                    <p className="tabular-nums font-medium">
                      {cad.format((s.unitPrice * s.quantity) / months)}/mois
                    </p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {cad.format(s.unitPrice * s.quantity)}{suffix}
                    </p>
                  </>
                )}
              </>
            )}
          </div>
          </>
          )}

          {(s.status === "ACTIF" || s.status === "ANNULE" || s.status === "EXPIRE") && (
            <ServiceActions
              serviceId={s.id}
              status={s.status}
              billingMode={s.billingMode}
              internal={s.internal}
              montrerFacture={montrerFacture}
              qbInvoiceNo={s.lastQbInvoiceNo}
              clientName={s.client?.companyName ?? ""}
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
