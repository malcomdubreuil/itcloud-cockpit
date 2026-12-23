"use client";

import { useActionState, useState } from "react";
import { activerCompte, type EtatActivation } from "@/app/(auth)/activation/[jeton]/actions";
import { CodesSecours } from "@/components/codes-secours";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const vide: EtatActivation = {};

export function FormulaireActivation(p: {
  jeton: string; courriel: string; nom: string; qr: string; secret: string; minimum: number;
}) {
  const [etat, action, pending] = useActionState(activerCompte.bind(null, p.jeton), vide);
  const [nom, setNom] = useState(p.nom);
  const [mdp, setMdp] = useState("");
  const [conf, setConf] = useState("");

  if (etat.codes) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Ton compte est prêt</CardTitle>
          <CardDescription>Dernière chose avant de te connecter : tes codes de secours.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CodesSecours codes={etat.codes} />
          {/* Chargement complet voulu : la page repart à neuf. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/login" className={buttonVariants({ className: "w-full" })}>J&apos;ai gardé mes codes, me connecter</a>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Activer mon compte</CardTitle>
        <CardDescription>{p.courriel}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-5">
          {/* Pour que le gestionnaire de mots de passe range le bon courriel. */}
          <input type="hidden" name="username" autoComplete="username" value={p.courriel} readOnly />
          <div className="space-y-1.5">
            <Label htmlFor="nom">Ton nom</Label>
            <Input id="nom" name="nom" required autoComplete="name" value={nom} onChange={(e) => setNom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="motDePasse">Choisis un mot de passe</Label>
            <Input id="motDePasse" name="motDePasse" type="password" required minLength={p.minimum} autoComplete="new-password"
              value={mdp} onChange={(e) => setMdp(e.target.value)} />
            <p className="text-xs text-muted-foreground">Au moins {p.minimum} caractères. Une petite phrase marche très bien.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirmation">Encore une fois</Label>
            <Input id="confirmation" name="confirmation" type="password" required autoComplete="new-password"
              value={conf} onChange={(e) => setConf(e.target.value)} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Branche ton application d&apos;authentification</p>
            <p className="text-xs text-muted-foreground">
              Ouvre Microsoft Authenticator (ou Google Authenticator) sur ton téléphone, ajoute un compte et
              balaye ce code.
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.qr} alt="Code QR à balayer" width={220} height={220} className="mx-auto rounded-md border bg-white" />
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Impossible de balayer ? Entre la clé à la main</summary>
              <p className="mt-1 break-all font-mono">{p.secret}</p>
            </details>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code">Le code à 6 chiffres affiché dans l&apos;application</Label>
            <Input id="code" name="code" required inputMode="numeric" maxLength={7} placeholder="123456" autoComplete="one-time-code" />
          </div>
          {etat.erreur && <p className="text-sm text-destructive" role="alert">{etat.erreur}</p>}
          <Button type="submit" className="w-full" disabled={pending}>{pending ? "Un instant…" : "Activer mon compte"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
