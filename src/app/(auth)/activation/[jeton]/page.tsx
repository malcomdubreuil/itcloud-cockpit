import type { Metadata } from "next";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import { prisma } from "@/infrastructure/db/prisma";
import { decrypt, encrypt } from "@/infrastructure/crypto/aes";
import { compteDuLien, EMETTEUR, MOT_DE_PASSE_MIN } from "@/infrastructure/auth/comptes";
import { FormulaireActivation } from "@/components/formulaire-activation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Activer mon compte", robots: { index: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ jeton: string }> };

export default async function ActivationPage({ params }: Props) {
  const { jeton } = await params;
  const user = await compteDuLien(jeton);

  let contenu: React.ReactNode;
  if (!user) {
    contenu = (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Lien expiré</CardTitle>
          <CardDescription>
            Ce lien a expiré ou a déjà servi. Demande à ton collègue de t&apos;en donner un nouveau
            (Paramètres → Utilisateurs).
          </CardDescription>
        </CardHeader>
      </Card>
    );
  } else {
    // Le secret reste le même si la page est rechargée : le code QR déjà
    // balayé dans l'application continue d'être le bon.
    let secret: string;
    if (user.mfaPendingEnc) secret = decrypt(user.mfaPendingEnc);
    else {
      secret = authenticator.generateSecret(32);
      await prisma.user.update({ where: { id: user.id }, data: { mfaPendingEnc: encrypt(secret).ciphertext } });
    }
    const qr = await QRCode.toDataURL(authenticator.keyuri(user.email, EMETTEUR, secret), { width: 220, margin: 1 });
    contenu = (
      <FormulaireActivation
        jeton={jeton}
        courriel={user.email}
        nom={user.name === user.email ? "" : user.name}
        qr={qr}
        secret={secret.match(/.{1,4}/g)!.join(" ")}
        minimum={MOT_DE_PASSE_MIN}
      />
    );
  }
  return <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">{contenu}</main>;
}
