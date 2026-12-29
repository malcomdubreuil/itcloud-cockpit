"use client";

import { useOptimistic, useTransition } from "react";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { setProduitFavori } from "@/app/(dashboard)/produits/actions";

// Étoile devant un produit : l'ajoute aux favoris, ou l'en retire. La liste est
// commune à tout le monde.

export function ProduitFavori({
  productId,
  nom,
  favori,
}: {
  productId: string;
  nom: string;
  favori: boolean;
}) {
  const [optimiste, setOptimiste] = useOptimistic(favori);
  const [, start] = useTransition();

  return (
    <button
      type="button"
      aria-pressed={optimiste}
      aria-label={`Favori : ${nom}`}
      title={optimiste ? "Retirer des favoris" : "Ajouter aux favoris"}
      onClick={() =>
        start(async () => {
          setOptimiste(!optimiste);
          try {
            await setProduitFavori(productId, !optimiste);
          } catch {
            toast.error("Impossible de modifier les favoris.");
          }
        })
      }
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-muted"
    >
      <Star
        className={cn(
          "h-4 w-4",
          optimiste
            ? "fill-amber-400 text-amber-500"
            : "text-muted-foreground/50",
        )}
      />
    </button>
  );
}
