"use client";

import { useTransition } from "react";
import { Building2, Loader2, Store, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setClientInternal } from "@/app/(dashboard)/clients/actions";
import { setClientReseller } from "@/app/(dashboard)/services/actions";

// Statuts rares d'un client : « Revendeur » et « Mon entreprise ». Ils ne
// s'affichent que sur les fiches concernées, où un clic les retire. Le bouton
// disparaît alors de la fiche : le message offre donc de revenir en arrière.

function RetirerStatut({
  clientId,
  action,
  icone: Icone,
  nom,
  retire,
  remis,
}: {
  clientId: string;
  action: (clientId: string, value: boolean) => Promise<void>;
  icone: LucideIcon;
  nom: string;
  retire: string;
  remis: string;
}) {
  const [pending, start] = useTransition();

  const changer = (value: boolean) =>
    start(async () => {
      try {
        await action(clientId, value);
        if (value) toast.success(remis);
        else {
          toast.success(retire, {
            duration: 15000,
            action: { label: "Annuler", onClick: () => changer(true) },
          });
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Échec");
      }
    });

  return (
    <Button
      size="sm"
      disabled={pending}
      title={`Retirer le statut « ${nom} »`}
      onClick={() => changer(false)}
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icone className="h-3.5 w-3.5" />}
      {nom}
    </Button>
  );
}

export function RetirerRevendeur({ clientId }: { clientId: string }) {
  return (
    <RetirerStatut
      clientId={clientId}
      action={setClientReseller}
      icone={Store}
      nom="Revendeur"
      retire="N'est plus un revendeur."
      remis="De nouveau revendeur."
    />
  );
}

export function RetirerInterne({ clientId }: { clientId: string }) {
  return (
    <RetirerStatut
      clientId={clientId}
      action={setClientInternal}
      icone={Building2}
      nom="Mon entreprise"
      retire="N'est plus marqué comme mon entreprise."
      remis="De nouveau marqué comme mon entreprise."
    />
  );
}
