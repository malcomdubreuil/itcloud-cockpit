"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { assertCan } from "@/application/policies/can";
import {
  confirmerIdentite, creerLien, genererCodesSecours, hacher, refusMotDePasse, tropDEssais,
} from "@/infrastructure/auth/comptes";

// En production, Next masque le texte des erreurs lancées par une action :
// les refus destinés à la personne sont donc retournés, pas lancés.
type Refus = { ok: false; erreur: string };
type Lien = { ok: true; lien: string } | Refus;
type Fait = { ok: true } | Refus;

const PAGE = "/parametres/utilisateurs";

async function moi(permission = true) {
  const session = await auth();
  if (!session?.user) throw new Error("Non authentifié");
  if (permission) assertCan(session.user, "users:write");
  return session.user;
}

export async function ajouterUtilisateur(input: { courriel: string; preuve: string }): Promise<Lien> {
  const user = await moi();
  const p = z.string().trim().toLowerCase().email().max(190).safeParse(input.courriel);
  if (!p.success) return { ok: false, erreur: "Ce courriel n'est pas valide." };
  const courriel = p.data;
  const refus = await confirmerIdentite(user.id, input.preuve);
  if (refus) return { ok: false, erreur: refus };

  const deja = await prisma.user.findUnique({ where: { email: courriel } });
  if (deja && (!deja.deletedAt || deja.tenantId !== user.tenantId)) {
    return { ok: false, erreur: "Ce courriel a déjà un compte." };
  }
  // Tout le monde a les mêmes droits que la personne qui ajoute.
  // Le mot de passe est aléatoire et inconnu de tous : seul le lien ouvre.
  const passwordHash = await hacher(randomBytes(32).toString("hex"));
  const cree = deja
    ? await prisma.user.update({
        where: { id: deja.id },
        data: {
          deletedAt: null, passwordHash, roleId: user.roleId,
          mfaEnabled: false, mfaSecretEnc: null, mfaKeyVersion: null, sessionVersion: { increment: 1 },
        },
      })
    : await prisma.user.create({
        data: { tenantId: user.tenantId, email: courriel, name: courriel, passwordHash, roleId: user.roleId },
      });
  const lien = await creerLien(cree.id);
  await audit({
    tenantId: user.tenantId, userId: user.id,
    action: deja ? "user.reactivate" : "user.create", entityType: "User", entityId: cree.id, after: { email: courriel },
  });
  revalidatePath(PAGE);
  return { ok: true, lien };
}

async function collegue(tenantId: string, id: string) {
  return prisma.user.findFirst({ where: { id, tenantId, deletedAt: null } });
}

/** Mot de passe oublié ou téléphone changé : la personne refait les deux. Ses
 *  accès actuels restent bons tant que le lien n'a pas servi. */
export async function nouveauLien(id: string, preuve: string): Promise<Lien> {
  const user = await moi();
  const cible = await collegue(user.tenantId, id);
  if (!cible) return { ok: false, erreur: "Compte introuvable." };
  const refus = await confirmerIdentite(user.id, preuve);
  if (refus) return { ok: false, erreur: refus };
  const lien = await creerLien(cible.id);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.setup_link", entityType: "User", entityId: cible.id, after: { email: cible.email } });
  revalidatePath(PAGE);
  return { ok: true, lien };
}

export async function desactiverUtilisateur(id: string, preuve: string): Promise<Fait> {
  const user = await moi();
  if (id === user.id) return { ok: false, erreur: "Tu ne peux pas désactiver ton propre compte." };
  const cible = await collegue(user.tenantId, id);
  if (!cible) return { ok: false, erreur: "Compte introuvable." };
  const refus = await confirmerIdentite(user.id, preuve);
  if (refus) return { ok: false, erreur: refus };
  await prisma.user.update({
    where: { id: cible.id },
    data: { deletedAt: new Date(), sessionVersion: { increment: 1 }, setupTokenHash: null, setupExpiresAt: null, mfaPendingEnc: null },
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.deactivate", entityType: "User", entityId: cible.id, before: { email: cible.email } });
  revalidatePath(PAGE);
  return { ok: true };
}

/** Coupe toutes les sessions d'un compte (ordinateur volé, poste oublié). */
export async function deconnecterPartout(id: string): Promise<Fait> {
  const user = await moi();
  const cible = await collegue(user.tenantId, id);
  if (!cible) return { ok: false, erreur: "Compte introuvable." };
  await prisma.user.update({ where: { id: cible.id }, data: { sessionVersion: { increment: 1 } } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.revoke_sessions", entityType: "User", entityId: cible.id, after: { email: cible.email } });
  revalidatePath(PAGE);
  return { ok: true };
}

export async function changerMonMotDePasse(input: { actuel: string; nouveau: string; confirmation: string }): Promise<Fait> {
  const user = await moi(false);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (await tropDEssais(u)) return { ok: false, erreur: "Trop d'essais ratés. Réessaie dans 15 minutes." };
  if (!(await bcrypt.compare(input.actuel, u.passwordHash))) {
    await audit({ tenantId: u.tenantId, userId: u.id, action: "auth.login_failed" });
    return { ok: false, erreur: "Le mot de passe actuel n'est pas bon." };
  }
  const refus = refusMotDePasse(input.nouveau, u.email);
  if (refus) return { ok: false, erreur: refus };
  if (input.nouveau !== input.confirmation) return { ok: false, erreur: "Les deux nouveaux mots de passe sont différents." };
  await prisma.user.update({
    where: { id: u.id },
    data: { passwordHash: await hacher(input.nouveau), sessionVersion: { increment: 1 } },
  });
  await audit({ tenantId: u.tenantId, userId: u.id, action: "auth.password_changed", entityType: "User", entityId: u.id });
  return { ok: true };
}

export async function nouveauxCodesSecours(preuve: string): Promise<{ ok: true; codes: string[] } | Refus> {
  const user = await moi(false);
  const refus = await confirmerIdentite(user.id, preuve);
  if (refus) return { ok: false, erreur: refus };
  const { clairs, hashes } = genererCodesSecours();
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.recoveryCode.createMany({ data: hashes.map((hash) => ({ userId: user.id, hash })) }),
  ]);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "auth.recovery_codes_renewed", entityType: "User", entityId: user.id });
  revalidatePath(PAGE);
  return { ok: true, codes: clairs };
}
