"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";

export type LoginState = {
  error?: string;
  mfaRequired?: boolean;
};

const MESSAGES: Record<string, string> = {
  identifiants_invalides: "Courriel ou mot de passe invalide.",
  mfa_requise: "",
  mfa_invalide: "Code invalide ou déjà utilisé. Attends le prochain code et réessaie.",
  trop_essais: "Trop d'essais ratés. Réessaie dans 15 minutes.",
};

export async function loginAction(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      // Omis quand il est vide : signIn() passe par URLSearchParams, qui
      // enverrait sinon le mot « undefined » comme code.
      ...(formData.get("totp") ? { totp: formData.get("totp") } : {}),
      redirectTo: "/dashboard",
    });
    return {};
  } catch (error) {
    if (error instanceof AuthError) {
      const code =
        error.type === "CredentialsSignin" && "code" in error
          ? (error as { code: string }).code
          : "identifiants_invalides";
      return {
        error: MESSAGES[code] ?? MESSAGES.identifiants_invalides,
        mfaRequired: code === "mfa_requise" || code === "mfa_invalide",
      };
    }
    // NEXT_REDIRECT (connexion réussie) doit remonter à Next.js
    throw error;
  }
}
