"use client";

import { DateDifferee } from "@/components/date-differee";
import { cn } from "@/lib/utils";
import { updateServiceRenewalDate } from "@/app/(dashboard)/services/actions";

// Échéance modifiable directement sur la carte de service. Une date saisie à la
// main est « figée » : la synchronisation ITCloud ne la changera pas.
// La date et les jours restants suivent la valeur renvoyée par le serveur.

function daysUntilIso(iso: string): number | null {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return null;
  return Math.ceil((d.getTime() - Date.now()) / 86_400_000);
}

export function RenewalDateInput({
  id,
  value,
  manual,
  daysClassName,
}: {
  id: string;
  value: string; // ISO yyyy-mm-dd ("" si aucune)
  manual: boolean;
  daysClassName?: string;
}) {
  const days = daysUntilIso(value);

  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <span className="text-muted-foreground">Échéance</span>
      <DateDifferee
        value={value}
        action={(iso) => updateServiceRenewalDate(id, iso)}
        succes={(iso) =>
          `Échéance : ${iso} — la synchronisation ne la modifiera pas.`
        }
        label="Date d'échéance"
        title={
          manual
            ? "Échéance fixée à la main : la synchronisation ne la modifiera pas."
            : "Modifier l'échéance. La changer la fige (la synchro ne l'écrasera plus)."
        }
        className={cn(
          "h-6 rounded-md border bg-transparent px-1.5 text-xs tabular-nums",
          "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
          manual ? "border-primary/50 font-medium" : "border-input",
        )}
      />
      {days !== null && (
        <span className={daysClassName}>({days} j)</span>
      )}
    </span>
  );
}
