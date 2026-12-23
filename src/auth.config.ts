import type { NextAuthConfig } from "next-auth";

// Partie edge-safe de la config Auth.js : importée par le middleware.
// Aucun import Prisma/Node ici — le provider Credentials (qui touche la BD)
// est ajouté dans src/auth.ts, côté serveur Node uniquement.

/** Les seules adresses ouvertes sans être connecté. Tout le reste est bloqué
 *  par le middleware — une page oubliée n'est donc jamais publique. */
export function estPublic(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname.startsWith("/activation/") || // le jeton du lien fait foi
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/api/cron") || // protégé par CRON_SECRET, pas par session
    pathname.startsWith("/api/n8n") || // protégé par x-api-key (N8N_API_KEY), pas par session
    // Liste de diffusion : le désabonnement DOIT fonctionner sans compte
    // (obligation LCAP) et le formulaire du site web poste sans session.
    // Le jeton du lien fait office d identification.
    pathname.startsWith("/desabonnement") ||
    pathname.startsWith("/api/diffusion")
  );
}

export const authConfig = {
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
    // « Une fois connecté, on reste connecté » (2026-12-23). Le délai repart à
    // chaque visite : il faut 90 jours SANS ouvrir l'ERP pour avoir à se
    // reconnecter. La contrepartie est sessionVersion, relu en base à chaque
    // requête (src/auth.ts) : une session se coupe immédiatement au besoin.
    maxAge: 90 * 24 * 60 * 60,
  },
  callbacks: {
    authorized({ auth, request }) {
      return estPublic(request.nextUrl.pathname) || !!auth?.user;
    },
    jwt({ token, user }) {
      if (user) {
        token.userId = user.id;
        token.tenantId = user.tenantId;
        token.roleId = user.roleId;
        token.roleName = user.roleName;
        token.permissions = user.permissions;
        token.sessionVersion = user.sessionVersion;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.userId as string;
      session.user.tenantId = token.tenantId as string;
      session.user.roleId = token.roleId as string;
      session.user.roleName = token.roleName as string;
      session.user.permissions = token.permissions as string[];
      return session;
    },
  },
  providers: [], // complété dans src/auth.ts
} satisfies NextAuthConfig;
