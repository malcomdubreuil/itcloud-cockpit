"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Les codes de secours, montrés une seule fois. */
export function CodesSecours({ codes }: { codes: string[] }) {
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Garde ces codes en lieu sûr (gestionnaire de mots de passe, papier). Si tu perds ton téléphone,
        chacun permet de te connecter <strong>une fois</strong>. Ils ne seront plus jamais affichés.
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border bg-muted/40 p-3 font-mono text-sm">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          navigator.clipboard.writeText(codes.join("\n")).then(
            () => toast.success("Codes copiés."),
            () => toast.error("Copie impossible : note-les à la main."),
          )
        }
      >
        <Copy className="h-4 w-4" /> Copier les codes
      </Button>
    </div>
  );
}
