import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { CampagneActions } from "@/components/campagne-actions";
import { CampagneEdition } from "@/components/campagne-edition";
import { EtatEnvoi } from "@/components/etat-envoi";
import { graphEstConfigure, lireConfigGraph } from "@/infrastructure/microsoft/graph";
import { reponsesActives } from "@/infrastructure/microsoft/reponses";
import { contactsChoisissables } from "@/infrastructure/db/diffusion";
import { corpsVersHtml, htmlVersTexte } from "@/lib/courriel";
import {
  calculerAvancement,
  decrireSegment,
  dureeLisible,
  STATUT_CAMPAGNE,
  STATUT_ENVOI,
  type Segment,
} from "@/lib/diffusion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Campagne" };

const PAR_PAGE = 100;

const quand = (d: Date) =>
  d.toLocaleString("fr-CA", { dateStyle: "short", timeStyle: "short", timeZone: "America/Toronto" });

export default async function CampagnePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ statut?: string; page?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const tenantId = session.user.tenantId;
  const { id } = await params;
  const { statut = "tous", page: pageRaw } = await searchParams;
  const page = Math.max(1, parseInt(pageRaw ?? "1") || 1);

  const c = await prisma.mailingCampaign.findFirst({
    where: { id, tenantId },
    select: {
      id: true, name: true, subject: true, bodyHtml: true, segment: true,
      status: true, sentCount: true, failCount: true, createdAt: true,
      startedAt: true, finishedAt: true, updatedAt: true,
    },
  });
  if (!c) notFound();

  // Les filtres de la liste : l'état d'envoi, ou ce que la personne a fait.
  const FILTRES: Record<string, Prisma.MailingDeliveryWhereInput> = {
    tous: {},
    ENVOYE: { status: "ENVOYE" }, EN_ATTENTE: { status: { in: ["EN_ATTENTE", "EN_ENVOI"] } },
    ECHEC: { status: "ECHEC" }, IGNORE: { status: "IGNORE" },
    ouvert: { openCount: { gt: 0 } },
    "pas-ouvert": { status: "ENVOYE", openCount: 0 },
    repondu: { repliedAt: { not: null } },
    desabonne: { unsubscribedAt: { not: null } },
  };
  const filtre = { campaignId: c.id, ...(FILTRES[statut] ?? {}) };
  const nb = (f: string) => prisma.mailingDelivery.count({ where: { campaignId: c.id, ...FILTRES[f] } });
  const partie = c.status === "ENVOYEE" || c.status === "EN_COURS";

  const [parStatut, totalFiltre, apercu, ouverts, repondus, desabonnes, reponsesOk, choix] = await Promise.all([
    prisma.mailingDelivery.groupBy({ by: ["status"], where: { campaignId: c.id }, _count: { _all: true } }),
    prisma.mailingDelivery.count({ where: filtre }),
    prisma.mailingDelivery.findMany({
      where: filtre,
      orderBy: statut === "ouvert" ? [{ lastOpenAt: "desc" }] : [{ sentAt: "desc" }, { email: "asc" }],
      skip: (page - 1) * PAR_PAGE,
      take: PAR_PAGE,
      select: {
        id: true, email: true, status: true, sentAt: true, error: true,
        openCount: true, lastOpenAt: true, repliedAt: true, unsubscribedAt: true,
        contact: { select: { name: true, client: { select: { companyName: true } } } },
      },
    }),
    nb("ouvert"), nb("repondu"), nb("desabonne"),
    reponsesActives(),
    partie ? null : contactsChoisissables(tenantId),
  ]);

  const compte = (s: string) =>
    parStatut.find((x) => x.status === s)?._count._all ?? 0;
  const envoyes = compte("ENVOYE");
  const echecs = compte("ECHEC");
  const ignores = compte("IGNORE");
  const enAttente = compte("EN_ATTENTE") + compte("EN_ENVOI");
  const deliveries = envoyes + echecs + ignores + enAttente;

  const avancement = calculerAvancement({
    envoyes, echecs, ignores, enAttente,
    debut: c.startedAt,
  });

  const pages = Math.max(1, Math.ceil(totalFiltre / PAR_PAGE));
  const lienListe = (o: Record<string, string>) => {
    const p = new URLSearchParams({ statut, page: String(page), ...o });
    return `/diffusion/campagnes/${c.id}?${p.toString()}`;
  };

  const seg = (c.segment ?? {}) as Segment;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/diffusion/campagnes"
          className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Campagnes
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{c.name}</h1>
          <Badge variant={c.status === "ENVOYEE" ? "secondary" : "outline"}>
            {STATUT_CAMPAGNE[c.status] ?? c.status}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Cible : {decrireSegment(seg)}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          {
            label: "Envoyés", value: `${envoyes}`,
            sub: enAttente > 0
              ? `${enAttente} à venir`
              : [echecs && `${echecs} échec${echecs > 1 ? "s" : ""}`, ignores && `${ignores} ignoré${ignores > 1 ? "s" : ""}`].filter(Boolean).join(" · ") || "—",
          },
          { label: "Ont ouvert", value: String(ouverts), sub: envoyes ? `${Math.round((ouverts / envoyes) * 100)} % des envoyés` : "—" },
          { label: "Ont répondu", value: reponsesOk ? String(repondus) : "—", sub: reponsesOk ? "vérifié aux 10 minutes" : "à activer dans Paramètres" },
          { label: "Se sont désabonnés", value: String(desabonnes), sub: envoyes ? `${envoyes - desabonnes} restent abonnés` : "—" },
        ].map(({ label, value, sub }) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
              <p className="text-xs text-muted-foreground">{sub}</p>
            </CardHeader>
          </Card>
        ))}
      </div>

      {/* Historique de l'envoi : quand il a commencé, quand il s'est terminé,
          combien de temps il a pris. Sans ça, une campagne envoyée ne laisse
          aucune trace de son déroulement. */}
      {(c.startedAt || c.finishedAt) && (
        <p className="text-sm text-muted-foreground">
          {c.startedAt && (
            <>
              Envoi lancé le{" "}
              <strong>
                {c.startedAt.toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" })}
              </strong>
            </>
          )}
          {c.finishedAt && c.startedAt && (
            <>
              , terminé le{" "}
              <strong>
                {c.finishedAt.toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short", timeZone: "America/Toronto" })}
              </strong>{" "}
              — durée{" "}
              {dureeLisible(
                (c.finishedAt.getTime() - c.startedAt.getTime()) / 60000,
              )}
            </>
          )}
          {!c.finishedAt && avancement.cadence && (
            <> · cadence observée {Math.round(avancement.cadence)} messages/minute</>
          )}
          .
        </p>
      )}

      <CampagneActions
        campaignId={c.id}
        status={c.status}
        peutSupprimer={c.sentCount === 0}
        enAttente={enAttente}
        adresseEssai={graphEstConfigure() ? lireConfigGraph().sender : null}
      />

      {!graphEstConfigure() && (
        <div className="rounded-md border bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
          <strong>Microsoft 365 n&apos;est pas encore branché.</strong> Tout se
          prépare normalement — contenu, cible, liste figée — mais aucun
          courriel ne peut partir. Voir{" "}
          <Link href="/diffusion/parametres" className="underline">
            Diffusion → Paramètres
          </Link>
          .
        </div>
      )}

      {c.status === "EN_COURS" && (
        <EtatEnvoi
          enAttente={enAttente}
          traites={avancement.traites}
          total={avancement.total}
          pourcentage={avancement.pourcentage}
          cadence={avancement.cadence}
          minutesRestantes={avancement.minutesRestantes}
        />
      )}

      {choix ? (
        <CampagneEdition
          key={c.updatedAt.getTime()}
          campagne={{ id: c.id, name: c.name, subject: c.subject, bodyHtml: c.bodyHtml }}
          categories={choix.categories}
          contacts={choix.contacts}
          selection={seg.contactIds ?? []}
        />
      ) : (
        <details className="rounded-md border p-4 text-sm">
          <summary className="cursor-pointer font-medium">Voir le message envoyé — « {c.subject} »</summary>
          <pre className="mt-3 font-sans whitespace-pre-wrap text-muted-foreground">{htmlVersTexte(corpsVersHtml(c.bodyHtml))}</pre>
        </details>
      )}

      {envoyes > 0 && (
        <p className="text-xs text-muted-foreground">
          Les ouvertures sont une bonne indication, pas une certitude : certaines messageries bloquent les images
          (ouvert, mais pas compté), et Apple Mail les charge parfois tout seul. Ouvrir la copie dans tes
          « Éléments envoyés » compte aussi.
        </p>
      )}

      {/* ── Liste des destinataires ─────────────────────────────── */}
      {deliveries > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="text-lg font-semibold">Destinataires</h2>
            {/* Filtrer par statut : sur 300 lignes, « montre-moi les échecs »
                est la question qu'on se pose, pas « montre-moi tout ». */}
            <div className="flex flex-wrap gap-1 text-sm">
              {[
                ["tous", `Tous (${deliveries})`],
                ["ouvert", `Ouvert (${ouverts})`],
                ["pas-ouvert", `Pas ouvert (${envoyes - ouverts})`],
                ...(repondus ? [["repondu", `Répondu (${repondus})`]] : []),
                ...(desabonnes ? [["desabonne", `Désabonné (${desabonnes})`]] : []),
                ...(enAttente ? [["EN_ATTENTE", `À venir (${enAttente})`]] : []),
                ...(echecs ? [["ECHEC", `Échecs (${echecs})`]] : []),
                ...(ignores ? [["IGNORE", `Ignorés (${ignores})`]] : []),
              ].map(([v, label]) => (
                <Link
                  key={v}
                  href={lienListe({ statut: v, page: "1" })}
                  className={cn(
                    "rounded-md px-2 py-1",
                    statut === v
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {label}
                </Link>
              ))}
            </div>
          </div>

          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {apercu.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  Aucun destinataire dans cet état.
                </p>
              ) : (
                apercu.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-56">
                      <span className="block truncate">{d.email}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {d.contact.client?.companyName ?? d.contact.name ?? ""}
                      </span>
                    </span>
                    {d.status === "ENVOYE" && (
                      <span className={cn("text-xs", d.openCount ? "font-medium" : "text-muted-foreground")}>
                        {d.openCount
                          ? `Ouvert ${d.openCount} fois · ${quand(d.lastOpenAt!)}`
                          : "Pas ouvert"}
                      </span>
                    )}
                    {d.repliedAt && <Badge>A répondu</Badge>}
                    {d.unsubscribedAt && <Badge variant="destructive">Désabonné</Badge>}
                    <Badge
                      variant={
                        d.status === "ENVOYE"
                          ? "secondary"
                          : d.status === "ECHEC"
                            ? "destructive"
                            : "outline"
                      }
                    >
                      {STATUT_ENVOI[d.status] ?? d.status}
                    </Badge>
                    <span className="w-40 text-right text-xs tabular-nums text-muted-foreground">
                      {d.sentAt ? quand(d.sentAt) : "—"}
                    </span>
                    {/* La raison de l'echec, en clair : sans elle, un echec
                        n'apprend rien et ne se corrige pas. */}
                    {d.error && (
                      <span className="w-full text-xs break-words text-destructive">
                        {d.error}
                      </span>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {pages > 1 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Page {page} de {pages} — {totalFiltre} ligne
                {totalFiltre > 1 ? "s" : ""}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  disabled={page <= 1}
                  render={<Link href={lienListe({ page: String(page - 1) })} />}
                >
                  Précédent
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  disabled={page >= pages}
                  render={<Link href={lienListe({ page: String(page + 1) })} />}
                >
                  Suivant
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
