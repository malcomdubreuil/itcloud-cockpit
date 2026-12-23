"use client";

import { useState, useTransition } from "react";
import { Copy, KeyRound, LogOut, Plus, ShieldCheck, TriangleAlert, UserX } from "lucide-react";
import { toast } from "sonner";
import {
  ajouterUtilisateur, changerMonMotDePasse, deconnecterPartout, desactiverUtilisateur, nouveauLien, nouveauxCodesSecours,
} from "@/app/(dashboard)/parametres/utilisateurs/actions";
import { CodesSecours } from "@/components/codes-secours";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Utilisateur = {
  id: string; nom: string; courriel: string; mfa: boolean; derniere: string | null; lienEnAttente: boolean; codesRestants: number;
};
type Geste =
  | { type: "ajouter" }
  | { type: "lien"; u: Utilisateur }
  | { type: "desactiver"; u: Utilisateur }
  | { type: "codes" };

export function GestionUtilisateurs({ utilisateurs, moi, peutGerer }: { utilisateurs: Utilisateur[]; moi: string; peutGerer: boolean }) {
  const [geste, setGeste] = useState<Geste | null>(null);
  const [lien, setLien] = useState<{ url: string; pour: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [erreur, setErreur] = useState("");
  const [pending, start] = useTransition();
  const mien = utilisateurs.find((u) => u.id === moi);

  const ouvrir = (g: Geste) => { setErreur(""); setLien(null); setCodes(null); setGeste(g); };
  const fermer = () => { setGeste(null); setLien(null); setCodes(null); setErreur(""); };

  const confirmer = (form: FormData) =>
    start(async () => {
      if (!geste) return;
      const preuve = String(form.get("preuve") ?? "");
      setErreur("");
      if (geste.type === "codes") {
        const r = await nouveauxCodesSecours(preuve);
        if (r.ok) setCodes(r.codes); else setErreur(r.erreur);
      } else if (geste.type === "desactiver") {
        const r = await desactiverUtilisateur(geste.u.id, preuve);
        if (r.ok) { toast.success(`${geste.u.courriel} est désactivé.`); fermer(); } else setErreur(r.erreur);
      } else {
        const courriel = geste.type === "ajouter" ? String(form.get("courriel") ?? "") : geste.u.courriel;
        const r = geste.type === "ajouter" ? await ajouterUtilisateur({ courriel, preuve }) : await nouveauLien(geste.u.id, preuve);
        if (r.ok) setLien({ url: window.location.origin + r.lien, pour: courriel }); else setErreur(r.erreur);
      }
    });

  const titre = !geste ? "" :
    geste.type === "ajouter" ? "Ajouter une personne" :
    geste.type === "lien" ? `Nouveau lien pour ${geste.u.courriel}` :
    geste.type === "desactiver" ? `Désactiver ${geste.u.courriel}` : "Nouveaux codes de secours";
  const explication = !geste ? "" :
    geste.type === "ajouter" ? "Tu recevras un lien à lui envoyer. La personne y choisit son mot de passe et branche son application d'authentification." :
    geste.type === "lien" ? "Pour un mot de passe oublié ou un téléphone changé. Ses accès actuels restent bons tant que le lien n'a pas servi." :
    geste.type === "desactiver" ? "La personne est déconnectée partout et ne peut plus entrer. Son historique reste, et tu peux la rajouter plus tard." :
    "Les anciens codes cessent de fonctionner.";

  return (
    <>
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {utilisateurs.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {u.nom}{u.id === moi && <span className="font-normal text-muted-foreground"> (toi)</span>}
                </p>
                {u.nom !== u.courriel && <p className="text-xs text-muted-foreground">{u.courriel}</p>}
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                  {u.mfa ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><ShieldCheck className="h-3.5 w-3.5" /> Authentificateur branché</span>
                  ) : u.lienEnAttente ? (
                    <span>En attente d&apos;activation</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-destructive"><TriangleAlert className="h-3.5 w-3.5" /> Sans authentificateur</span>
                  )}
                  <span>{u.derniere ? `Dernière connexion : ${u.derniere}` : "Jamais connecté"}</span>
                </p>
              </div>
              {peutGerer && (
                <div className="flex flex-wrap gap-1">
                  <Button variant="ghost" size="sm" onClick={() => ouvrir({ type: "lien", u })}><KeyRound className="h-4 w-4" /> Nouveau lien</Button>
                  <Button
                    variant="ghost" size="sm" disabled={pending}
                    onClick={() => {
                      if (!window.confirm(`Déconnecter ${u.courriel} de tous ses appareils ?`)) return;
                      start(async () => {
                        const r = await deconnecterPartout(u.id);
                        if (!r.ok) { toast.error(r.erreur); return; }
                        if (u.id === moi) window.location.assign("/login");
                        else toast.success("Déconnecté partout.");
                      });
                    }}
                  ><LogOut className="h-4 w-4" /> Déconnecter partout</Button>
                  {u.id !== moi && (
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => ouvrir({ type: "desactiver", u })}><UserX className="h-4 w-4" /> Désactiver</Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      {peutGerer && <Button onClick={() => ouvrir({ type: "ajouter" })}><Plus className="h-4 w-4" /> Ajouter une personne</Button>}

      <Card>
        <CardHeader>
          <CardTitle>Mon compte</CardTitle>
          <CardDescription>Changer ton mot de passe te déconnecte de tous tes appareils.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <MotDePasse />
          {mien?.mfa && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
              <span>Codes de secours restants : <strong>{mien.codesRestants}</strong></span>
              <Button variant="outline" size="sm" onClick={() => ouvrir({ type: "codes" })}>En générer de nouveaux</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {geste && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-4 rounded-lg border bg-background p-5 shadow-lg" role="dialog" aria-modal="true" aria-label={titre}>
            <h3 className="text-lg font-semibold">{titre}</h3>
            {codes ? (
              <>
                <CodesSecours codes={codes} />
                <div className="flex justify-end"><Button onClick={fermer}>J&apos;ai gardé mes codes</Button></div>
              </>
            ) : lien ? (
              <>
                <p className="text-sm">Envoie ce lien à <strong>{lien.pour}</strong>. Il est bon 7 jours et sert une seule fois. Il ne sera plus affiché.</p>
                <p className="break-all rounded-md border bg-muted/40 p-3 font-mono text-xs">{lien.url}</p>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => navigator.clipboard.writeText(lien.url).then(() => toast.success("Lien copié."), () => toast.error("Copie impossible : sélectionne le lien."))}>
                    <Copy className="h-4 w-4" /> Copier
                  </Button>
                  <Button onClick={fermer}>Terminé</Button>
                </div>
              </>
            ) : (
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); confirmer(new FormData(e.currentTarget)); }}>
                <p className="text-sm text-muted-foreground">{explication}</p>
                {geste.type === "ajouter" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="gu-courriel">Son courriel</Label>
                    <Input id="gu-courriel" name="courriel" type="email" required autoFocus autoComplete="off" />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="gu-preuve">{mien?.mfa ? "Ton code à 6 chiffres, pour confirmer que c'est toi" : "Ton mot de passe, pour confirmer que c'est toi"}</Label>
                  <Input id="gu-preuve" name="preuve" required type={mien?.mfa ? "text" : "password"} inputMode={mien?.mfa ? "numeric" : undefined}
                    autoComplete={mien?.mfa ? "one-time-code" : "current-password"} />
                </div>
                {erreur && <p className="text-sm text-destructive" role="alert">{erreur}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" disabled={pending} onClick={fermer}>Annuler</Button>
                  <Button type="submit" disabled={pending} variant={geste.type === "desactiver" ? "destructive" : "default"}>
                    {pending ? "Un instant…" : geste.type === "desactiver" ? "Désactiver" : geste.type === "codes" ? "Générer" : "Obtenir le lien"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function MotDePasse() {
  const [erreur, setErreur] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        const v = (k: string) => String(d.get(k) ?? "");
        setErreur("");
        start(async () => {
          const r = await changerMonMotDePasse({ actuel: v("actuel"), nouveau: v("nouveau"), confirmation: v("confirmation") });
          if (r.ok) window.location.assign("/login"); else setErreur(r.erreur);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="mp-a">Mot de passe actuel</Label><Input id="mp-a" name="actuel" type="password" required autoComplete="current-password" /></div>
        <div className="space-y-1.5"><Label htmlFor="mp-n">Nouveau</Label><Input id="mp-n" name="nouveau" type="password" required autoComplete="new-password" /></div>
        <div className="space-y-1.5"><Label htmlFor="mp-c">Encore une fois</Label><Input id="mp-c" name="confirmation" type="password" required autoComplete="new-password" /></div>
      </div>
      {erreur && <p className="text-sm text-destructive" role="alert">{erreur}</p>}
      <Button type="submit" variant="outline" size="sm" disabled={pending}>{pending ? "Un instant…" : "Changer mon mot de passe"}</Button>
    </form>
  );
}
