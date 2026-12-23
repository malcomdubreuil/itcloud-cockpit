"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { correspondMots } from "@/lib/recherche";
import type { CategorieDiffusion, ContactChoisissable } from "@/lib/diffusion";
import { cn } from "@/lib/utils";

// À qui on écrit. Une seule règle : ce qui est COCHÉ reçoit le courriel, rien
// d'autre. Les filtres ne font que montrer une partie de la liste pour cocher
// plus vite (« tous ceux qui ont un site web »), et on décoche ensuite un par
// un. On peut enchaîner plusieurs filtres : les coches s'accumulent.

const champ =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

export function ChoixDestinataires({
  contacts,
  categories,
  selectionInitiale = [],
  desactive = false,
}: {
  contacts: ContactChoisissable[];
  categories: CategorieDiffusion[];
  selectionInitiale?: string[];
  desactive?: boolean;
}) {
  const [recherche, setRecherche] = useState("");
  const [categorie, setCategorie] = useState("");
  const [avecRevendeurs, setAvecRevendeurs] = useState(false);
  const [seulementCoches, setSeulementCoches] = useState(selectionInitiale.length > 0);
  // On ne garde que ceux encore joignables : un désabonné sort de lui-même.
  const [choisis, setChoisis] = useState<Set<string>>(() => {
    const valides = new Set(contacts.map((c) => c.id));
    return new Set(selectionInitiale.filter((id) => valides.has(id)));
  });

  const { visibles, caches } = useMemo(() => {
    const base = contacts.filter(
      (c) =>
        (!categorie || (categorie === "SANS_CLIENT" ? !c.client : c.categories.includes(categorie))) &&
        correspondMots([c.email, c.name, c.client, c.via].filter(Boolean).join(" "), recherche) &&
        (!seulementCoches || choisis.has(c.id)),
    );
    // Un client facturé par un revendeur appartient au revendeur : lui écrire
    // directement doit être un choix, pas un accident de « tout cocher ».
    const vus = avecRevendeurs ? base : base.filter((c) => !c.via || choisis.has(c.id));
    return { visibles: vus, caches: base.length - vus.length };
  }, [contacts, categorie, recherche, seulementCoches, choisis, avecRevendeurs]);

  const changer = (ids: string[], cocher: boolean) =>
    setChoisis((v) => {
      const n = new Set(v);
      for (const id of ids) if (cocher) n.add(id); else n.delete(id);
      return n;
    });
  const aCocher = visibles.filter((c) => !choisis.has(c.id)).map((c) => c.id);
  const aDecocher = visibles.filter((c) => choisis.has(c.id)).map((c) => c.id);
  const options = (d: "ITCLOUD" | "HEBERGEMENT") =>
    categories.filter((c) => c.division === d).map((c) => (
      <option key={c.cle} value={c.cle}>{c.label} ({c.nombre})</option>
    ));
  const nb = (f: (c: ContactChoisissable) => boolean) => contacts.filter(f).length;

  return (
    <fieldset disabled={desactive} className="space-y-2 rounded-md border bg-muted/40 p-3">
      <legend className="px-1 text-xs font-medium">Destinataires</legend>
      {[...choisis].map((id) => (
        <input key={id} type="hidden" name="contactIds" value={id} />
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <select value={categorie} onChange={(e) => setCategorie(e.target.value)} aria-label="Catégorie" className={cn(champ, "w-72")}>
          <option value="">Tous les abonnés ({contacts.length})</option>
          <optgroup label="ITCloud">
            <option value="ITCLOUD">Tous les clients ITCloud ({nb((c) => c.categories.includes("ITCLOUD"))})</option>
            {options("ITCLOUD")}
          </optgroup>
          <optgroup label="Hébergement">
            <option value="HEBERGEMENT">Tous les clients Hébergement ({nb((c) => c.categories.includes("HEBERGEMENT"))})</option>
            {options("HEBERGEMENT")}
          </optgroup>
          <optgroup label="Autres">
            <option value="SANS_CLIENT">Site web et ajoutés à la main ({nb((c) => !c.client)})</option>
          </optgroup>
        </select>
        <span className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2 h-3.5 w-3.5 opacity-40" />
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            // Entrée ici cherche ; elle ne doit pas enregistrer la campagne.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            placeholder="Chercher un nom, un client, un courriel…"
            aria-label="Chercher un destinataire"
            className={cn(champ, "w-72 pl-7")}
          />
        </span>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={avecRevendeurs} onChange={(e) => setAvecRevendeurs(e.target.checked)} className="h-4 w-4" />
          montrer les clients de revendeurs
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <strong className="tabular-nums">{choisis.size} coché{choisis.size > 1 ? "s" : ""}</strong>
        {aCocher.length > 0 && (
          <button type="button" onClick={() => changer(aCocher, true)} className="underline underline-offset-2">
            Cocher les {aCocher.length} affichés
          </button>
        )}
        {aDecocher.length > 0 && (
          <button type="button" onClick={() => changer(aDecocher, false)} className="text-muted-foreground underline underline-offset-2">
            Décocher les {aDecocher.length} affichés
          </button>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={seulementCoches} onChange={(e) => setSeulementCoches(e.target.checked)} className="h-4 w-4" />
          voir seulement les cochés
        </label>
      </div>

      <div className="max-h-80 overflow-y-auto rounded-md border bg-background">
        {visibles.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Personne à afficher avec ces filtres.</p>
        ) : (
          visibles.map((c) => (
            <label
              key={c.id}
              className={cn(
                "flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 text-sm last:border-b-0",
                choisis.has(c.id) ? "bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <input
                type="checkbox"
                checked={choisis.has(c.id)}
                onChange={(e) => changer([c.id], e.target.checked)}
                className="h-4 w-4 shrink-0"
              />
              <span className="min-w-0 flex-1 truncate">{c.email}</span>
              <span className="min-w-0 shrink truncate text-xs text-muted-foreground">
                {[c.name !== c.client && c.name, c.client].filter(Boolean).join(" · ")}
                {c.via && <em> · client de {c.via}</em>}
              </span>
            </label>
          ))
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Seuls les cochés reçoivent le courriel. Les désabonnés n&apos;apparaissent jamais.
        {caches > 0 && ` ${caches} client${caches > 1 ? "s" : ""} de revendeurs caché${caches > 1 ? "s" : ""}.`}
      </p>
    </fieldset>
  );
}
