import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { envoyerLienRetour } from "@/infrastructure/microsoft/envoi-campagne";
import { graphEstConfigure } from "@/infrastructure/microsoft/graph";
import { emailValide } from "@/lib/diffusion";

// Abonnement PUBLIC — destiné au formulaire « Abonnez-vous » du site web.
//
// POST /api/diffusion/abonnement   { "email": "...", "name": "..." }
//
// LCAP : un abonnement volontaire est un consentement EXPRÈS, mais il faut
// pouvoir le PROUVER. On conserve donc la source, la date et l'adresse IP.
//
// Deux précautions notables :
//  - on ne révèle jamais si une adresse est déjà dans la liste (ça permettrait
//    de tester l'appartenance de n'importe qui) : la réponse est la même ;
//  - une adresse désabonnée n'est PAS réabonnée par le formulaire : n'importe
//    qui peut y taper l'adresse d'un autre. On lui envoie un courriel avec un
//    lien, et c'est elle qui confirme.

const REPONSE_OK = {
  ok: true,
  message: "Merci ! Votre inscription est enregistrée.",
};

// Le formulaire vit sur un AUTRE domaine (god-info.com) que l'ERP. Le
// navigateur exige alors l'en-tête sur la requête préliminaire ET sur la
// réponse réelle : sans lui ici, le site recevrait une erreur CORS et
// l'inscription paraîtrait échouer alors qu'elle serait enregistrée.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function repondre(corps: unknown, status = 200) {
  return NextResponse.json(corps, { status, headers: CORS });
}

/** Le tenant : l'ERP est mono-tenant en v1. */
async function tenantId(): Promise<string | null> {
  const t = await prisma.tenant.findFirst({ select: { id: true } });
  return t?.id ?? null;
}

function ipDe(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || null;
  return req.headers.get("x-real-ip");
}

/** Une fois par jour au plus, pour qu'on ne puisse pas inonder quelqu'un en
 *  tapant son adresse en boucle. */
async function proposerRetour(tid: string, contactId: string, email: string, jeton: string) {
  const action = "mailing.resubscribe_link";
  const deja = await prisma.auditLog.count({
    where: { tenantId: tid, action, entityId: contactId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
  });
  if (deja || !graphEstConfigure()) return;
  await audit({ tenantId: tid, action, entityType: "MailingContact", entityId: contactId });
  try {
    await envoyerLienRetour(tid, email, jeton);
  } catch (e) {
    console.error("[diffusion/abonnement] lien de retour", e instanceof Error ? e.message : e);
  }
}

export async function POST(req: NextRequest) {
  let email = "";
  let name: string | null = null;
  let piege = "";

  try {
    const ct = req.headers.get("content-type") ?? "";
    if (ct.includes("application/json")) {
      const body = (await req.json()) as { email?: string; name?: string; site?: string };
      piege = String(body.site ?? "");
      email = String(body.email ?? "");
      name = body.name ? String(body.name).slice(0, 191) : null;
    } else {
      // Formulaire HTML classique (site web sans JavaScript)
      const form = await req.formData();
      email = String(form.get("email") ?? "");
      piege = String(form.get("site") ?? "");
      const n = form.get("name");
      name = n ? String(n).slice(0, 191) : null;
    }
  } catch {
    return repondre({ ok: false, message: "Requête invalide." }, 400);
  }

  // Champ caché du formulaire : seul un robot le remplit.
  if (piege) return repondre(REPONSE_OK);

  email = email.trim().toLowerCase();
  if (!emailValide(email)) {
    return repondre({ ok: false, message: "Cette adresse courriel semble invalide." }, 400);
  }

  const tid = await tenantId();
  if (!tid) {
    return repondre({ ok: false, message: "Service indisponible." }, 503);
  }

  const existant = await prisma.mailingContact.findFirst({
    where: { tenantId: tid, email },
    select: { id: true, name: true, unsubscribedAt: true, unsubToken: true },
  });
  // S'inscrire soi-même vaut mieux que le consentement tacite d'un client, et
  // remet dans la liste une adresse qu'on en avait retirée.
  const consentement = {
    consent: "EXPRES", consentSource: "site web", consentAt: new Date(), consentIp: ipDe(req),
  };

  if (existant?.unsubscribedAt) {
    // Reste désabonné ; mais la fiche doit exister pour que son lien marche.
    await prisma.mailingContact.update({ where: { id: existant.id }, data: { deletedAt: null, active: true } });
    await proposerRetour(tid, existant.id, email, existant.unsubToken);
    return repondre(REPONSE_OK);
  }
  if (existant) {
    await prisma.mailingContact.update({
      where: { id: existant.id },
      data: { ...consentement, name: existant.name ?? name, deletedAt: null, active: true, bouncedAt: null },
    });
    return repondre(REPONSE_OK);
  }

  await prisma.mailingContact.create({
    data: {
      tenantId: tid,
      email,
      name,
      // Preuve du consentement exprès — c'est elle qui protège en cas de plainte.
      ...consentement,
      unsubToken: randomBytes(24).toString("base64url"),
    },
  });

  return repondre(REPONSE_OK);
}

/** Requête préliminaire du navigateur, avant le vrai POST. */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Max-Age": "86400" },
  });
}
