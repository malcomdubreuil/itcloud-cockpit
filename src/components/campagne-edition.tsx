"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { modifierCampagne } from "@/app/(dashboard)/diffusion/campagnes/actions";
import { ChoixDestinataires } from "@/components/choix-destinataires";
import { Button } from "@/components/ui/button";
import type { CategorieDiffusion, ContactChoisissable } from "@/lib/diffusion";
import { cn } from "@/lib/utils";

const champ =
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

export function CampagneEdition({ campagne, categories, contacts, selection }: {
  campagne: { id: string; name: string; subject: string; bodyHtml: string };
  categories: CategorieDiffusion[];
  contacts: ContactChoisissable[];
  selection: string[];
}) {
  const [pending, start] = useTransition();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        start(async () => {
          const r = await modifierCampagne(campagne.id, d);
          if (r.ok) toast.success("Campagne enregistrée."); else toast.error(r.erreur);
        });
      }}
      className="space-y-3 rounded-md border p-4"
    >
      <p className="text-sm font-medium">Contenu</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          Nom interne
          <input name="name" defaultValue={campagne.name} className={champ} required />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          Objet du courriel
          <input name="subject" defaultValue={campagne.subject} className={champ} required />
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted-foreground">
        Message
        <textarea name="bodyHtml" defaultValue={campagne.bodyHtml} rows={12} required className={cn(champ, "h-auto py-2 font-mono text-xs leading-relaxed")} />
      </label>
      <ChoixDestinataires categories={categories} contacts={contacts} selectionInitiale={selection} />
      <Button type="submit" size="sm" disabled={pending}>
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Enregistrer
      </Button>
    </form>
  );
}
