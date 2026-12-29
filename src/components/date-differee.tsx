"use client";

import { useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// Date modifiable en ligne, enregistrée seulement quand on a FINI de la choisir.
//
// Le navigateur signale un changement à chaque étape : changer de mois dans le
// calendrier, taper un seul chiffre du jour. Enregistrer à ce moment-là
// verrouillait le champ, donc fermait le calendrier avant qu'on ait pu choisir
// le jour (Keven, 2026-12-29).
//
// On enregistre donc en sortant du champ, avec Entrée ou avec le crochet.
// Échap remet la date d'avant.

export function DateDifferee({
  value,
  action,
  succes,
  label,
  title,
  effacable = false,
  className,
}: {
  value: string; // ISO aaaa-mm-jj ("" si aucune)
  action: (iso: string) => Promise<void>;
  succes: (iso: string) => string;
  label: string;
  title?: string;
  /** Vider le champ retire la date ; sinon la date d'avant revient. */
  effacable?: boolean;
  className?: string;
}) {
  const [brouillon, setBrouillon] = useState<string | null>(null);
  // Dernière date enregistrée. Elle suit le serveur (une facturation avance
  // l'échéance), mais sans l'attendre pour afficher ce qu'on vient d'enregistrer.
  const [actuelle, setActuelle] = useState(value);
  const [recue, setRecue] = useState(value);
  if (value !== recue) {
    setRecue(value);
    setActuelle(value);
  }
  const [pending, start] = useTransition();
  const champ = useRef<HTMLInputElement>(null);
  const enCours = useRef(false);

  const enregistrer = () => {
    const el = champ.current;
    if (!el || brouillon === null || enCours.current) return;
    const iso = el.value;
    // Date à moitié tapée : le navigateur la donne vide, ce n'est pas une
    // demande de la retirer.
    const incomplete = el.validity.badInput || (!iso && !effacable);
    if (incomplete || iso === actuelle) {
      setBrouillon(null);
      return;
    }
    enCours.current = true;
    start(async () => {
      try {
        await action(iso);
        start(() => setActuelle(iso));
        toast.success(succes(iso));
      } catch (e) {
        toast.error(
          e instanceof Error ? e.message : "Impossible de modifier l'échéance",
        );
      } finally {
        enCours.current = false;
        start(() => setBrouillon(null));
      }
    });
  };

  return (
    <span className="inline-flex items-center gap-1">
      <input
        ref={champ}
        type="date"
        value={brouillon ?? actuelle}
        disabled={pending}
        aria-label={label}
        title={title}
        onChange={(e) => setBrouillon(e.target.value)}
        onBlur={(e) => {
          // La fenêtre a perdu le focus, pas le champ : on n'a pas fini.
          if (document.activeElement === e.currentTarget) return;
          enregistrer();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            enregistrer();
          }
          if (e.key === "Escape") setBrouillon(null);
        }}
        className={cn(className, pending && "opacity-50")}
      />
      {brouillon !== null && brouillon !== actuelle && (
        <button
          type="button"
          disabled={pending}
          // Garde le focus dans le champ : c'est le clic qui enregistre.
          onMouseDown={(e) => e.preventDefault()}
          onClick={enregistrer}
          aria-label="Enregistrer la date"
          title="Enregistrer la date"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}
