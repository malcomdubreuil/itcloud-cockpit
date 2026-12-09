"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Cloud, Globe, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { setDivision } from "@/app/(dashboard)/division-actions";
import type { DivisionCode } from "@/lib/division";

// Bascule entre les deux « entreprises » de l'ERP. Le tableau de bord, les
// clients, les revendeurs, les produits et les services ne montrent que la
// division choisie. Le choix est mémorisé dans un cookie.
//
// Tâches, Diffusion et Notes ne sont plus ici (2026-12-08) : ce sont des pages
// du menu, pas des entreprises.

const ICONS = {
  ITCLOUD: Cloud,
  HEBERGEMENT: Globe,
} as const;

export function DivisionSwitch({
  current,
  divisions,
}: {
  current: DivisionCode;
  divisions: readonly { code: DivisionCode; label: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const pick = (code: DivisionCode) => {
    if (code === current || pending) return;
    start(async () => {
      await setDivision(code);
      router.refresh();
    });
  };

  return (
    <div className="p-2">
      {/* Deux boutons côte à côte : à deux, ils tiennent dans la barre. */}
      <div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-1">
        {divisions.map(({ code, label }) => {
          const Icon = ICONS[code] ?? Cloud;
          const active = code === current;
          return (
            <button
              key={code}
              type="button"
              onClick={() => pick(code)}
              disabled={pending}
              aria-pressed={active}
              title={`Basculer vers ${label}`}
              className={cn(
                "flex min-w-0 items-center justify-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
                pending && "opacity-60",
              )}
            >
              {pending && active ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <Icon className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
