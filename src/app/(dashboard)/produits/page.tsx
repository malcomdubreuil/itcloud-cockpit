import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, PackageSearch, Star } from "lucide-react";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { filtreMots } from "@/lib/recherche";
import { currentDivision } from "@/lib/division";
import { NouveauProduit } from "@/components/nouveau-produit";
import { ProductActiveToggle } from "@/components/product-active-toggle";
import { ProduitFavori } from "@/components/produit-favori";
import { MoneyInput } from "@/components/money-input";
import {
  updateProductSuggestedMonthly,
  updateProductMsrpMonthly,
  updateProductCostMonthly,
  updateProductSuggested,
  updateProductMsrp,
  updateProductCost,
} from "./actions";
import { venduALannee } from "@/lib/prix";
import { comparerProduits } from "@/lib/ordre-produits";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Produits" };

// Favoris et « Mes produits » tiennent sur une seule page (2026-12-29). Le
// catalogue complet, lui, a plus de 4 000 lignes modifiables : il reste coupé.
const PAGE_CATALOGUE = 100;

const CYCLE_LABEL: Record<string, string> = {
  MENSUEL: "Mensuel",
  ANNUEL: "Annuel",
  TRIMESTRIEL: "Trimestriel",
};

const CYCLE_MONTHS: Record<string, number> = {
  MENSUEL: 1,
  TRIMESTRIEL: 3,
  ANNUEL: 12,
};

const CYCLE_SUFFIX: Record<string, string> = {
  MENSUEL: "/mois",
  TRIMESTRIEL: "/trim.",
  ANNUEL: "/an",
};

// Prix vendant suggéré par défaut : PDSF mensuel + 2 $ par mois (règle du
// partenaire). Modifiable par produit (stocké dans suggestedPrice).
const SUGGESTED_MARKUP_MONTHLY = 2;

const cad = new Intl.NumberFormat("fr-CA", {
  style: "currency",
  currency: "CAD",
});

type SearchParams = Promise<{
  q?: string;
  groupe?: string;
  vue?: string;
  page?: string;
}>;

export default async function ProduitsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;

  const { q = "", groupe = "", vue: vueRaw, page: pageRaw } = await searchParams;
  const page = Math.max(1, parseInt(pageRaw ?? "1") || 1);

  // Division active : le catalogue ITCloud (4 000+ produits) n'a rien a faire
  // du cote Hebergement, et inversement.
  const division = await currentDivision();

  // La page s'ouvre sur les favoris (2026-12-29) — sauf s'il n'y en a encore
  // aucun de ce côté : mieux vaut les produits actifs qu'une page vide.
  const favorisCount = await prisma.product.count({
    where: { tenantId, deletedAt: null, division, favori: true },
  });
  if (!vueRaw) {
    // L'onglet est écrit dans l'adresse : sinon, la première étoile cliquée
    // ferait basculer la page pendant qu'on choisit les suivantes.
    const params = new URLSearchParams({ vue: favorisCount > 0 ? "favoris" : "actifs" });
    if (q) params.set("q", q);
    if (groupe) params.set("groupe", groupe);
    if (page > 1) params.set("page", String(page));
    redirect(`/produits?${params}`);
  }
  const vue = vueRaw;
  const showCatalog = vue === "catalogue";
  const showFavoris = vue === "favoris";

  const where = {
    tenantId,
    deletedAt: null,
    division,
    // Un favori s'affiche même inactif : il a été choisi à la main.
    ...(showFavoris
      ? { favori: true }
      : showCatalog
        ? {}
        : { active: true }),
    ...filtreMots(q, (m) => ({ name: { contains: m } })),
    ...(groupe ? { group: groupe } : {}),
  };

  // L'ordre ne peut pas venir de la base : elle classe « 100Go » avant
  // « 10Go ». On classe donc tous les noms ici (par groupe, puis par
  // grosseur), et on ne charge le détail que de la page affichée.
  const [tous, activeCount, catalogCount, groupsRaw] =
    await Promise.all([
      prisma.product.findMany({ where, select: { id: true, name: true, group: true } }),
      prisma.product.count({ where: { tenantId, deletedAt: null, division, active: true } }),
      prisma.product.count({ where: { tenantId, deletedAt: null, division } }),
      prisma.product.findMany({
        where: { tenantId, deletedAt: null, division },
        select: { group: true },
        distinct: ["group"],
        orderBy: { group: "asc" },
      }),
    ]);

  tous.sort(comparerProduits);
  const total = tous.length;
  const parPage = showCatalog ? PAGE_CATALOGUE : Math.max(1, total);
  const debut = showCatalog ? (page - 1) * parPage : 0;
  const idsPage = tous.slice(debut, debut + parPage).map((p) => p.id);
  const details = await prisma.product.findMany({
    where: { id: { in: idsPage } },
    select: {
      id: true, name: true, group: true, billingCycle: true,
      msrp: true, partnerCost: true, suggestedPrice: true, priceManual: true, active: true,
      favori: true,
      _count: { select: { services: { where: { status: "ACTIF" } } } },
    },
  });
  const parId = new Map(details.map((d) => [d.id, d]));
  const products = idsPage.map((id) => parId.get(id)).filter((p): p is (typeof details)[number] => !!p);

  const groupNames = groupsRaw.map((g) => g.group).filter(Boolean) as string[];
  const pageCount = Math.max(1, Math.ceil(total / parPage));

  const buildUrl = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    const merged = { q, groupe, vue, page: "", ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    const qs = params.toString();
    return qs ? `/produits?${qs}` : "/produits";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Produits</h1>
          <p className="text-sm text-muted-foreground">
            {activeCount} produits actifs sur {catalogCount} au catalogue.
            Montants par mois (à l&apos;année pour les noms de domaine, SSL,
            DDNS et Elementor Pro). Profit = Prix − Coûtant.
          </p>
        </div>
        {/* Pas de creation a la main cote ITCloud : le catalogue y vient de la
            synchronisation, et un produit ajoute ici se ferait doubler ou
            ecraser au prochain rapport. */}
        <NouveauProduit division={division} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border p-0.5">
          <Link
            href={buildUrl({ vue: "favoris", page: "" })}
            className={cn(
              "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium",
              showFavoris ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Star className="h-3.5 w-3.5" /> Favoris ({favorisCount})
          </Link>
          <Link
            href={buildUrl({ vue: "actifs", page: "" })}
            className={cn(
              "rounded px-3 py-1.5 text-sm font-medium",
              !showCatalog && !showFavoris ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Mes produits ({activeCount})
          </Link>
          <Link
            href={buildUrl({ vue: "catalogue", page: "" })}
            className={cn(
              "rounded px-3 py-1.5 text-sm font-medium",
              showCatalog ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Catalogue complet ({catalogCount})
          </Link>
        </div>

        <form className="flex flex-1 flex-wrap gap-2" action="/produits">
          <input type="hidden" name="vue" value={vue} />
          <Input
            name="q"
            defaultValue={q}
            placeholder="Rechercher un produit…"
            className="w-56"
          />
          <select
            name="groupe"
            defaultValue={groupe}
            className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
          >
            <option value="">Tous les groupes</option>
            {groupNames.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
          <Button type="submit" variant="secondary">Filtrer</Button>
        </form>
      </div>

      {products.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-16 text-center">
            <PackageSearch className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {showFavoris && favorisCount === 0
                ? "Aucun favori pour l'instant. Clique sur l'étoile devant un produit pour l'ajouter ici."
                : showFavoris
                  ? "Aucun favori ne correspond à ces filtres."
                  : "Aucun produit ne correspond à ces filtres."}
            </p>
            {/* La page s'ouvre sur les favoris : une recherche y reste, il faut
                pouvoir l'élargir sans la retaper. */}
            {showFavoris && favorisCount > 0 && (
              <Link
                href={buildUrl({ vue: "actifs", page: "" })}
                className="text-sm font-medium underline underline-offset-2"
              >
                Chercher dans tous mes produits
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        // Un tableau, comme l'onglet « Produits » du fichier Excel de Keven :
        // Description, Cycle, Prix, PDSF, Coûtant, Profit. Une ligne par
        // produit, tout se corrige sur place (2026-12-08).
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-2 py-2 font-medium">Cycle</th>
                  <th className="px-2 py-2 text-right font-medium">Prix</th>
                  <th className="px-2 py-2 text-right font-medium">PDSF</th>
                  <th className="px-2 py-2 text-right font-medium">Coûtant</th>
                  <th className="px-2 py-2 text-right font-medium">Profit</th>
                  <th className="px-2 py-2 text-right font-medium">Services</th>
                  <th className="px-3 py-2 text-right font-medium">Actif</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p, i) => {
                  const months = CYCLE_MONTHS[p.billingCycle] ?? 1;
                  const suffix = CYCLE_SUFFIX[p.billingCycle] ?? "";
                  const msrp = Number(p.msrp);
                  const costMonthly = Number(p.partnerCost) / months;
                  // Nom de domaine, SSL, DDNS, Elementor Pro : des chiffres à
                  // l'année seulement, saisis à l'année (Keven, 2026-10-18).
                  // Tout le reste se lit et se saisit au mois.
                  const annuelSeulement = division !== "ITCLOUD" && venduALannee(p.name);
                  const suggestedMonthly =
                    p.suggestedPrice !== null
                      ? Number(p.suggestedPrice) / months
                      : msrp / months + SUGGESTED_MARKUP_MONTHLY;
                  const prix = annuelSeulement ? suggestedMonthly * months : suggestedMonthly;
                  const cout = annuelSeulement ? Number(p.partnerCost) : costMonthly;
                  const profit = prix - cout;
                  const nouveauGroupe = !!p.group && p.group !== products[i - 1]?.group;
                  return (
                    <Fragment key={p.id}>
                      {nouveauGroupe && (
                        <tr className="border-b bg-muted/20">
                          <td colSpan={8} className="px-3 py-1 text-xs font-medium text-muted-foreground">
                            {p.group}
                          </td>
                        </tr>
                      )}
                      <tr className={cn("border-b last:border-b-0 hover:bg-muted/40", !p.active && "opacity-60")}>
                        <td className="max-w-[26rem] px-3 py-1">
                          <div className="flex items-center gap-1">
                            <ProduitFavori productId={p.id} nom={p.name} favori={p.favori} />
                            <Link
                              href={`/produits/${p.id}`}
                              className="block min-w-0 truncate font-medium hover:underline"
                              title={`${p.name} — voir les clients qui utilisent ce produit`}
                            >
                              {p.name}
                            </Link>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-xs text-muted-foreground">
                          {CYCLE_LABEL[p.billingCycle]}
                          {annuelSeulement && <span title="Montants à l'année pour ce produit"> · {suffix}</span>}
                        </td>
                        <td className="px-2 py-1 text-right">
                          <MoneyInput
                            id={p.id}
                            value={prix}
                            action={annuelSeulement ? updateProductSuggested : updateProductSuggestedMonthly}
                            label={annuelSeulement ? "Prix annuel" : "Prix mensuel"}
                          />
                        </td>
                        <td className="px-2 py-1 text-right">
                          <MoneyInput
                            id={p.id}
                            value={annuelSeulement ? msrp : msrp / months}
                            action={annuelSeulement ? updateProductMsrp : updateProductMsrpMonthly}
                            label={annuelSeulement ? "PDSF annuel" : "PDSF mensuel"}
                          />
                        </td>
                        <td className="px-2 py-1 text-right">
                          <MoneyInput
                            id={p.id}
                            value={cout}
                            action={annuelSeulement ? updateProductCost : updateProductCostMonthly}
                            label={annuelSeulement ? "Coûtant annuel" : "Coûtant mensuel"}
                          />
                        </td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-2 py-1 text-right font-medium tabular-nums",
                            profit < 0 && "text-destructive",
                          )}
                        >
                          {cad.format(profit)}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">
                          {p._count.services > 0 ? p._count.services : "—"}
                        </td>
                        <td className="px-3 py-1 text-right">
                          <ProductActiveToggle productId={p.id} active={p.active} />
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {page} de {pageCount} — {total} produits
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
