import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { authenticator } from "otplib";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { decrypt } from "@/infrastructure/crypto/aes";

// Comptes, codes d'authentification et liens d'activation.
//
// Règles : un compte par personne ; le MFA se branche à l'activation, on ne
// peut pas la finir sans ; un code ne sert qu'une fois ; trop d'essais ratés
// bloquent la CONNEXION du compte un quart d'heure (les appareils déjà
// connectés continuent de fonctionner).

export const EMETTEUR = "ERP God-Info";
export const JOURS_LIEN = 7;
export const MOT_DE_PASSE_MIN = 12;
const ESSAIS_MAX = 8;
const FENETRE_ESSAIS_MS = 15 * 60_000;
const PAS_S = 30;

// ± 1 pas : tolère un téléphone décalé d'une demi-minute.
const totp = authenticator.clone({ window: 1 });

export const empreinte = (s: string) => createHash("sha256").update(s).digest("hex");

/** Vérifie un code à 6 chiffres et le « brûle » : la même fenêtre de temps ne
 *  repasse pas, même si deux requêtes arrivent en même temps. */
export async function verifierTotp(
  user: { id: string; mfaSecretEnc: string | null },
  saisie: string,
): Promise<boolean> {
  const code = saisie.replace(/\s/g, "");
  if (!user.mfaSecretEnc || !/^\d{6}$/.test(code)) return false;
  const pas = Math.floor(Date.now() / 1000 / PAS_S);
  const delta = totp.checkDelta(code, decrypt(user.mfaSecretEnc));
  if (delta === null) return false;
  const utilise = pas + delta;
  const { count } = await prisma.user.updateMany({
    where: { id: user.id, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: utilise } }] },
    data: { mfaLastStep: utilise },
  });
  return count === 1;
}

/** Le premier code, contre un secret pas encore confirmé. */
export function codeValidePour(secret: string, saisie: string): boolean {
  const code = saisie.replace(/\s/g, "");
  return /^\d{6}$/.test(code) && totp.checkDelta(code, secret) !== null;
}

const normaliserSecours = (s: string) => s.toUpperCase().replace(/[^A-Z2-7]/g, "");

/** Un code de secours, utilisable une seule fois. */
export async function utiliserCodeSecours(userId: string, saisie: string): Promise<boolean> {
  const code = normaliserSecours(saisie);
  if (code.length !== 12) return false;
  const { count } = await prisma.recoveryCode.updateMany({
    where: { userId, hash: empreinte(code), usedAt: null },
    data: { usedAt: new Date() },
  });
  return count > 0;
}

/** Huit codes neufs, à montrer une seule fois. 60 bits chacun. */
export function genererCodesSecours(): { clairs: string[]; hashes: string[] } {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clairs = Array.from({ length: 8 }, () => {
    const c = Array.from(randomBytes(12), (o) => alphabet[o & 31]).join("");
    return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
  });
  return { clairs, hashes: clairs.map((c) => empreinte(normaliserSecours(c))) };
}

/** Trop d'échecs récents (mot de passe ou code) sur ce compte ? */
export async function tropDEssais(user: { id: string; tenantId: string }): Promise<boolean> {
  const n = await prisma.auditLog.count({
    where: {
      tenantId: user.tenantId,
      userId: user.id,
      action: { in: ["auth.login_failed", "auth.mfa_failed"] },
      createdAt: { gte: new Date(Date.now() - FENETRE_ESSAIS_MS) },
    },
  });
  return n >= ESSAIS_MAX;
}

/** Les gestes sensibles (ajouter quelqu'un, donner un lien, désactiver)
 *  redemandent une preuve : la session dure des mois, et un poste laissé
 *  ouvert ne doit pas suffire à se créer un accès. Retourne le refus. */
export async function confirmerIdentite(userId: string, saisie: string): Promise<string | null> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (await tropDEssais(user)) return "Trop d'essais ratés. Réessaie dans 15 minutes.";
  const ok = user.mfaEnabled
    ? await verifierTotp(user, saisie)
    : await bcrypt.compare(saisie, user.passwordHash);
  if (ok) return null;
  await audit({ tenantId: user.tenantId, userId, action: user.mfaEnabled ? "auth.mfa_failed" : "auth.login_failed" });
  return user.mfaEnabled
    ? "Code invalide ou déjà utilisé. Attends le prochain code et réessaie."
    : "Mot de passe invalide.";
}

/** Un nouveau lien d'activation : remplace le précédent, expire, sert une fois. */
export async function creerLien(userId: string): Promise<string> {
  const jeton = randomBytes(32).toString("base64url");
  await prisma.user.update({
    where: { id: userId },
    data: {
      setupTokenHash: empreinte(jeton),
      setupExpiresAt: new Date(Date.now() + JOURS_LIEN * 86_400_000),
      mfaPendingEnc: null,
    },
  });
  return `/activation/${jeton}`;
}

export async function compteDuLien(jeton: string) {
  if (!/^[\w-]{43}$/.test(jeton)) return null;
  return prisma.user.findFirst({
    where: { setupTokenHash: empreinte(jeton), setupExpiresAt: { gt: new Date() }, deletedAt: null },
  });
}

export function refusMotDePasse(mdp: string, courriel: string): string | null {
  if (mdp.length < MOT_DE_PASSE_MIN) return `Le mot de passe doit avoir au moins ${MOT_DE_PASSE_MIN} caractères.`;
  // bcrypt ignore tout ce qui dépasse 72 octets.
  if (Buffer.byteLength(mdp, "utf8") > 72) return "Le mot de passe est trop long (72 caractères maximum).";
  const bas = mdp.toLowerCase();
  if (bas.includes(courriel.split("@")[0].toLowerCase()) || /god-?info/.test(bas) || new Set(bas).size < 5) {
    return "Trop facile à deviner : évite ton nom, ton courriel et « god-info ».";
  }
  return null;
}

export const hacher = (mdp: string) => bcrypt.hash(mdp, 12);
