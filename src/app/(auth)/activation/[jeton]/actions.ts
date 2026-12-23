"use server";

import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { decrypt, encrypt } from "@/infrastructure/crypto/aes";
import {
  codeValidePour, compteDuLien, empreinte, genererCodesSecours, hacher, refusMotDePasse,
} from "@/infrastructure/auth/comptes";

export type EtatActivation = { erreur?: string; codes?: string[]; courriel?: string };

/** Termine l'activation : mot de passe choisi ET application d'authentification
 *  prouvée par un premier code. Tout passe en une fois, ou rien. */
export async function activerCompte(jeton: string, _prev: EtatActivation, form: FormData): Promise<EtatActivation> {
  const user = await compteDuLien(jeton);
  if (!user?.mfaPendingEnc) {
    return { erreur: "Ce lien a expiré ou a déjà servi. Demande-en un nouveau." };
  }
  const nom = String(form.get("nom") ?? "").trim().slice(0, 100);
  const mdp = String(form.get("motDePasse") ?? "");
  if (!nom) return { erreur: "Entre ton nom." };
  const refus = refusMotDePasse(mdp, user.email);
  if (refus) return { erreur: refus };
  if (mdp !== String(form.get("confirmation") ?? "")) return { erreur: "Les deux mots de passe sont différents." };
  const secret = decrypt(user.mfaPendingEnc);
  if (!codeValidePour(secret, String(form.get("code") ?? ""))) {
    return { erreur: "Le code à 6 chiffres n'est pas bon. Prends celui qui est affiché maintenant dans l'application." };
  }

  const passwordHash = await hacher(mdp);
  const { clairs, hashes } = genererCodesSecours();
  const { ciphertext, keyVersion } = encrypt(secret);
  const fait = await prisma.$transaction(async (tx) => {
    // La condition sur le jeton fait qu'un lien ne sert qu'une fois, même si
    // le formulaire est envoyé deux fois en même temps.
    const { count } = await tx.user.updateMany({
      where: { id: user.id, setupTokenHash: empreinte(jeton), setupExpiresAt: { gt: new Date() }, deletedAt: null },
      data: {
        name: nom, passwordHash,
        mfaEnabled: true, mfaSecretEnc: ciphertext, mfaKeyVersion: keyVersion, mfaLastStep: null, mfaPendingEnc: null,
        setupTokenHash: null, setupExpiresAt: null,
        sessionVersion: { increment: 1 },
      },
    });
    if (count !== 1) return false;
    await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
    await tx.recoveryCode.createMany({ data: hashes.map((hash) => ({ userId: user.id, hash })) });
    return true;
  });
  if (!fait) return { erreur: "Ce lien a expiré ou a déjà servi. Demande-en un nouveau." };
  await audit({ tenantId: user.tenantId, userId: user.id, action: "auth.account_activated", entityType: "User", entityId: user.id });
  return { codes: clairs, courriel: user.email };
}
