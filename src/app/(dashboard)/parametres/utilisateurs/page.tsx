import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { can } from "@/application/policies/can";
import { prisma } from "@/infrastructure/db/prisma";
import { GestionUtilisateurs } from "@/components/gestion-utilisateurs";

export const metadata: Metadata = { title: "Utilisateurs" };

export default async function UtilisateursPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { id: moi, tenantId } = session.user;

  const users = await prisma.user.findMany({
    where: { tenantId, deletedAt: null, ...(can(session.user, "users:write") ? {} : { id: moi }) },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, name: true, email: true, mfaEnabled: true, lastLoginAt: true, setupExpiresAt: true,
      _count: { select: { recoveryCodes: { where: { usedAt: null } } } },
    },
  });
  const maintenant = new Date();

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/parametres" className="text-sm text-muted-foreground hover:text-foreground">← Paramètres</Link>
        <h1 className="mt-1 text-2xl font-semibold">Utilisateurs</h1>
        <p className="text-sm text-muted-foreground">
          Un compte par personne. Tout le monde voit et fait les mêmes choses.
        </p>
      </div>
      <GestionUtilisateurs
        peutGerer={can(session.user, "users:write")}
        moi={moi}
        utilisateurs={users.map((u) => ({
          id: u.id, nom: u.name, courriel: u.email, mfa: u.mfaEnabled,
          derniere: u.lastLoginAt?.toLocaleString("fr-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto" }) ?? null,
          lienEnAttente: !!u.setupExpiresAt && u.setupExpiresAt > maintenant,
          codesRestants: u._count.recoveryCodes,
        }))}
      />
    </div>
  );
}
