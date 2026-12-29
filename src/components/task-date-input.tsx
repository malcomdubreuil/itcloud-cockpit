"use client";

import { DateDifferee } from "@/components/date-differee";
import { updateTaskDueDate } from "@/app/(dashboard)/taches/actions";
import { cn } from "@/lib/utils";

// Prochaine échéance d'une tâche : date modifiable + nombre de jours restants,
// coloré selon l'urgence (calculée proportionnellement à la période).

export function TaskDateInput({
  taskId,
  value,
  days,
  daysClassName,
}: {
  taskId: string;
  value: string | null; // ISO AAAA-MM-JJ
  days: number | null;
  daysClassName?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <DateDifferee
        value={value ?? ""}
        action={(iso) => updateTaskDueDate(taskId, iso)}
        succes={(iso) => (iso ? `Échéance : ${iso}` : "Échéance retirée")}
        label="Prochaine échéance"
        title="Prochaine échéance : avance automatiquement d'une période à chaque facturation."
        effacable
        className={cn(
          "h-7 rounded-md border border-input bg-transparent px-2 text-xs tabular-nums",
          "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        )}
      />
      {days !== null && (
        <span className={cn("text-xs tabular-nums", daysClassName)}>
          {days} j
        </span>
      )}
    </span>
  );
}
