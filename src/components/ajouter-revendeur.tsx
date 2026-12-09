"use client";

import { useState, useTransition } from "react";
import { Loader2, Plus, Store } from "lucide-react";
import { toast } from "sonner";
import { ajouterRevendeur } from "@/app/(dashboard)/clients/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// « Ajouter un revendeur » (Keven, 2026-12-08). Un revendeur est une fiche
// client marquée « revendeur » : on tape son nom, et soit la fiche existe déjà
// (elle devient revendeur), soit elle est créée. Ses clients s'y rattachent
// ensuite par « Facturé via », sur leur propre fiche.
export function AjouterRevendeur({ clients, avecCote }: { clients: string[]; avecCote: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  const envoyer = (form: HTMLFormElement) => {
    const d = new FormData(form);
    const champ = (k: string) => String(d.get(k) ?? "");
    start(async () => {
      const r = await ajouterRevendeur({
        nom: champ("nom"), cote: champ("cote"),
        contact: champ("contact"), telephone: champ("telephone"), courriel: champ("courriel"),
      });
      if (!r.ok) {
        toast.error(r.erreur);
        return;
      }
      toast.success(r.existant ? `${r.nom} est maintenant un revendeur.` : `Revendeur ${r.nom} créé.`);
      setOpen(false);
    });
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> Ajouter un revendeur
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => e.target === e.currentTarget && !pending && setOpen(false)}
        >
          <div className="w-full max-w-md rounded-lg border bg-background p-5 shadow-lg">
            <div className="mb-1 flex items-center gap-2">
              <Store className="h-5 w-5" />
              <h3 className="text-lg font-semibold">Ajouter un revendeur</h3>
            </div>
            <p className="mb-4 text-sm text-muted-foreground">
              Si ce nom est déjà un client, sa fiche devient revendeur. Sinon, la fiche est créée.
              Ses clients se rattachent ensuite par « Facturé via », sur leur propre fiche.
            </p>

            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                envoyer(e.currentTarget);
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="ar-nom">Nom du revendeur *</Label>
                <Input id="ar-nom" name="nom" required autoFocus list="ar-clients" autoComplete="off" placeholder="ex. Forte Développement" />
                <datalist id="ar-clients">
                  {clients.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              {avecCote && (
                <div className="space-y-1.5">
                  <Label htmlFor="ar-cote">Cote par licence, par mois</Label>
                  <div className="flex items-center gap-2">
                    <Input id="ar-cote" name="cote" inputMode="decimal" placeholder="ex. 1,00" className="w-28 text-right" />
                    <span className="text-sm text-muted-foreground">$</span>
                  </div>
                  <p className="text-xs text-muted-foreground">Ce que tu lui laisses sur chaque licence. Vide = aucune cote.</p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ar-contact">Personne-ressource</Label>
                  <Input id="ar-contact" name="contact" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ar-tel">Téléphone</Label>
                  <Input id="ar-tel" name="telephone" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ar-courriel">Courriel</Label>
                <Input id="ar-courriel" name="courriel" type="email" />
                <p className="text-xs text-muted-foreground">
                  Personne-ressource, téléphone et courriel ne servent que pour une nouvelle fiche.
                </p>
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
                  Annuler
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Store className="h-4 w-4" />}
                  Ajouter
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
