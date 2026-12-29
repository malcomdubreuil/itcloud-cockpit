"use client";

import { useActionState, useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loginAction, type LoginState } from "@/app/(auth)/login/actions";

const initialState: LoginState = {};

export function FormulaireConnexion() {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  // Gardés ici : React vide le formulaire après chaque envoi, et il fallait
  // retaper son mot de passe pour pouvoir entrer le code.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <Image
            src="/logo-god-info-compact.png"
            alt="God-Info — Solutions informatiques"
            width={760}
            height={251}
            priority
            className="mb-3 h-16 w-auto dark:hidden"
          />
          <Image
            src="/logo-god-info-compact-sombre.png"
            alt=""
            aria-hidden
            width={760}
            height={251}
            priority
            className="mb-3 hidden h-16 w-auto dark:block"
          />
          <CardTitle className="text-xl">Cockpit</CardTitle>
          <CardDescription>Connecte-toi à ton espace de gestion</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={formAction} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Courriel</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="toi@entreprise.ca"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Mot de passe</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {state.mfaRequired && (
              <div className="space-y-2">
                <Label htmlFor="totp">Code de ton application d&apos;authentification</Label>
                <Input
                  id="totp"
                  name="totp"
                  autoFocus
                  required
                  maxLength={20}
                  placeholder="123456"
                  autoComplete="one-time-code"
                />
                <p className="text-xs text-muted-foreground">
                  Téléphone perdu ? Entre un de tes codes de secours à la place.
                </p>
              </div>
            )}
            {state.error && (
              <p className="text-sm text-destructive" role="alert">
                {state.error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? "Connexion…" : "Se connecter"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
