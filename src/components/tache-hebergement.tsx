"use client";

import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { setTaskHebergement } from "@/app/(dashboard)/taches/actions";

// Case « Hébergement » d'une tâche : cochée, la tâche compte dans le tableau
// de bord de l'hébergement. Elle reste facturée ici, dans les tâches.

export function TacheHebergement({ taskId, coche }: { taskId: string; coche: boolean }) {
  const [optimiste, setOptimiste] = useOptimistic(coche);
  const [pending, start] = useTransition();

  return (
    <label
      className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
      title="Compter cette tâche dans le tableau de bord de l'hébergement"
    >
      <input
        type="checkbox"
        className="h-3.5 w-3.5"
        checked={optimiste}
        disabled={pending}
        onChange={(e) => {
          const valeur = e.target.checked;
          start(async () => {
            setOptimiste(valeur);
            try {
              await setTaskHebergement(taskId, valeur);
              toast.success(
                valeur
                  ? "Ajoutée au tableau de bord de l'hébergement."
                  : "Retirée du tableau de bord de l'hébergement.",
              );
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Échec");
            }
          });
        }}
      />
      Hébergement
    </label>
  );
}
