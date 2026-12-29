"use client";

import { useRef, useState, useTransition } from "react";
import { Popover } from "@base-ui/react/popover";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// Date modifiable en ligne, avec notre propre calendrier.
//
// Celui du navigateur se ferme tout seul dès qu'on clique un jour, sans qu'on
// puisse l'en empêcher. Keven veut qu'il reste ouvert jusqu'à ce qu'il le ferme
// lui-même, et que ça s'enregistre à ce moment-là, sans bouton à cliquer
// (2026-12-29).
//
// Changer de mois ou d'année déplace la date (même jour, autre mois), comme le
// faisait le calendrier du navigateur. Échap ferme sans rien enregistrer.

const JOURS = ["D", "L", "M", "M", "J", "V", "S"];
const nomMois = new Intl.DateTimeFormat("fr-CA", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
// « janv. », « févr. »… pour la grille des douze mois.
const MOIS = Array.from({ length: 12 }, (_, m) =>
  new Intl.DateTimeFormat("fr-CA", { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, m, 1)),
  ),
);
const nomJour = new Intl.DateTimeFormat("fr-CA", {
  dateStyle: "full",
  timeZone: "UTC",
});

type Mois = { a: number; m: number }; // m : 0 à 11

const joursDansMois = ({ a, m }: Mois) =>
  new Date(Date.UTC(a, m + 1, 0)).getUTCDate();

const enIso = ({ a, m }: Mois, jour: number) =>
  `${String(a).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(jour).padStart(2, "0")}`;

/** Le mois et le jour d'une date, ou null si elle est vide ou à moitié tapée
 *  (l'année « 2 » donne 0002 en attendant la suite). */
function lire(iso: string): (Mois & { jour: number }) | null {
  const [a, m, jour] = iso.split("-").map(Number);
  if (!a || !m || !jour || a < 1900 || a > 9999) return null;
  return { a, m: m - 1, jour };
}

function aujourdhui(): Mois & { jour: number } {
  const d = new Date();
  return { a: d.getFullYear(), m: d.getMonth(), jour: d.getDate() };
}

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
  /** Offre « Retirer la date ». */
  effacable?: boolean;
  className?: string;
}) {
  // Dernière date enregistrée. Elle suit le serveur (une facturation avance
  // l'échéance), mais sans l'attendre pour afficher ce qu'on vient d'enregistrer.
  const [actuelle, setActuelle] = useState(value);
  const [recue, setRecue] = useState(value);
  if (value !== recue) {
    setRecue(value);
    setActuelle(value);
  }

  const [ouvert, setOuvert] = useState(false);
  const [brouillon, setBrouillon] = useState(value);
  const [retiree, setRetiree] = useState(false);
  const [vue, setVue] = useState<Mois>({ a: 2000, m: 0 });
  // Grille des douze mois à la place des jours (clic sur « mars 2027 »).
  const [grilleMois, setGrilleMois] = useState(false);
  // Le 31 passé par février doit redevenir le 31 en mars.
  const [jourVoulu, setJourVoulu] = useState(1);
  const [pending, start] = useTransition();
  const champ = useRef<HTMLInputElement>(null);

  const choisir = (iso: string) => {
    setBrouillon(iso);
    setRetiree(false);
    const d = lire(iso);
    if (d) {
      setVue({ a: d.a, m: d.m });
      setJourVoulu(d.jour);
    }
  };

  const decaler = (mois: number) => {
    const d = new Date(Date.UTC(vue.a, vue.m + mois, 1));
    const v = { a: d.getUTCFullYear(), m: d.getUTCMonth() };
    setVue(v);
    if (lire(brouillon)) {
      setBrouillon(enIso(v, Math.min(jourVoulu, joursDansMois(v))));
    }
  };

  const ouvrir = () => {
    const d = lire(actuelle) ?? aujourdhui();
    setBrouillon(actuelle);
    setRetiree(false);
    setVue({ a: d.a, m: d.m });
    setJourVoulu(d.jour);
    setGrilleMois(false);
    setOuvert(true);
  };

  const fermer = (enregistrer: boolean) => {
    setOuvert(false);
    // Vide sans avoir cliqué « Retirer » = date à moitié tapée : on la laisse.
    if (!enregistrer || brouillon === actuelle || (!brouillon && !retiree)) return;
    const iso = brouillon;
    const avant = actuelle;
    setActuelle(iso);
    start(async () => {
      try {
        await action(iso);
        toast.success(succes(iso));
      } catch (e) {
        start(() => setActuelle(avant));
        toast.error(
          e instanceof Error ? e.message : "Impossible de modifier l'échéance",
        );
      }
    });
  };

  const decalage = new Date(Date.UTC(vue.a, vue.m, 1)).getUTCDay();
  const nbJours = joursDansMois(vue);
  const now = aujourdhui();
  const isoAujourdhui = enIso(now, now.jour);

  const fleche =
    "flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";

  return (
    <Popover.Root
      open={ouvert}
      onOpenChange={(o, details) =>
        o ? ouvrir() : fermer(details.reason !== "escape-key")
      }
    >
      <Popover.Trigger
        disabled={pending}
        aria-label={`${label} : ${actuelle || "aucune"}`}
        title={title}
        className={cn(
          "inline-flex items-center gap-1.5",
          className,
          pending && "opacity-50",
        )}
      >
        {(ouvert ? brouillon : actuelle) || "aaaa-mm-jj"}
        <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="isolate z-50" align="start" sideOffset={4}>
          <Popover.Popup
            initialFocus={champ}
            aria-label={label}
            className="w-64 rounded-lg bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            <input
              ref={champ}
              type="date"
              value={brouillon}
              aria-label={`${label}, au clavier`}
              onChange={(e) => choisir(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  fermer(true);
                }
              }}
              className="mb-2 h-8 w-full rounded-md border border-input bg-transparent px-2 tabular-nums focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-calendar-picker-indicator]:hidden"
            />
            <div className="flex items-center">
              {!grilleMois && (
                <button type="button" className={fleche} onClick={() => decaler(-12)} aria-label="Année précédente" title="Année précédente">
                  <ChevronsLeft className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                className={fleche}
                onClick={() => decaler(grilleMois ? -12 : -1)}
                aria-label={grilleMois ? "Année précédente" : "Mois précédent"}
                title={grilleMois ? "Année précédente" : "Mois précédent"}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="flex flex-1 justify-center">
                <button
                  type="button"
                  onClick={() => setGrilleMois(!grilleMois)}
                  aria-expanded={grilleMois}
                  title={grilleMois ? "Revenir aux jours" : "Voir tous les mois"}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium hover:bg-muted"
                >
                  {grilleMois ? vue.a : nomMois.format(new Date(Date.UTC(vue.a, vue.m, 1)))}
                  <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground", grilleMois && "rotate-180")} />
                </button>
              </span>
              <button
                type="button"
                className={fleche}
                onClick={() => decaler(grilleMois ? 12 : 1)}
                aria-label={grilleMois ? "Année suivante" : "Mois suivant"}
                title={grilleMois ? "Année suivante" : "Mois suivant"}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {!grilleMois && (
                <button type="button" className={fleche} onClick={() => decaler(12)} aria-label="Année suivante" title="Année suivante">
                  <ChevronsRight className="h-4 w-4" />
                </button>
              )}
            </div>
            {/* Hauteur fixe (six semaines) : la fenêtre ne bouge pas d'un mois
                à l'autre, ni en passant à la grille des mois. */}
            <div className="mt-1 h-54">
              {grilleMois ? (
                <div className="grid h-full grid-cols-3 gap-1">
                  {MOIS.map((nom, m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        decaler(m - vue.m);
                        setGrilleMois(false);
                      }}
                      aria-current={m === vue.m ? "date" : undefined}
                      className={cn(
                        "rounded-md",
                        m === vue.m
                          ? "bg-primary font-medium text-primary-foreground"
                          : "hover:bg-muted",
                        m !== vue.m && vue.a === now.a && m === now.m && "font-semibold ring-1 ring-border ring-inset",
                      )}
                    >
                      {nom}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-7 text-center text-xs tabular-nums">
                  {JOURS.map((j, i) => (
                    <span key={i} className="py-1 text-muted-foreground" aria-hidden>
                      {j}
                    </span>
                  ))}
                  {Array.from({ length: 42 }, (_, i) => {
                    const jour = i - decalage + 1;
                    if (jour < 1 || jour > nbJours) return <span key={i} className="h-8" />;
                    const iso = enIso(vue, jour);
                    const choisi = iso === brouillon;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => choisir(iso)}
                        aria-pressed={choisi}
                        aria-label={nomJour.format(new Date(`${iso}T00:00:00Z`))}
                        className={cn(
                          "h-8 rounded-md",
                          choisi
                            ? "bg-primary font-medium text-primary-foreground"
                            : "hover:bg-muted",
                          !choisi && iso === isoAujourdhui && "font-semibold ring-1 ring-border ring-inset",
                        )}
                      >
                        {jour}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              {effacable && brouillon ? (
                <button
                  type="button"
                  className="underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => {
                    setBrouillon("");
                    setRetiree(true);
                  }}
                >
                  Retirer la date
                </button>
              ) : (
                <span>Enregistré en fermant</span>
              )}
              <Popover.Close className="rounded-md px-2 py-1 font-medium text-foreground hover:bg-muted">
                Fermer
              </Popover.Close>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
