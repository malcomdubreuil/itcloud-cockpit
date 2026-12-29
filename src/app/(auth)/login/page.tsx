import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { FormulaireConnexion } from "@/components/formulaire-connexion";

// Déjà connecté = on entre directement. Quelqu'un qui garde /login en favori
// se faisait redemander son mot de passe et son code à chaque visite, alors
// que sa session était encore bonne (2026-12-29).
//
// auth() relit le compte en base : une session coupée donne null, et on
// montre le formulaire au lieu de tourner en rond avec /dashboard.
export default async function LoginPage() {
  const session = await auth();
  if (session?.user) redirect("/dashboard");
  return <FormulaireConnexion />;
}
