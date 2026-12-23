import { cache } from "react";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "@/auth.config";
import { prisma } from "@/infrastructure/db/prisma";
import { audit } from "@/infrastructure/db/audit";
import { hacher, tropDEssais, utiliserCodeSecours, verifierTotp } from "@/infrastructure/auth/comptes";

class InvalidCredentialsError extends CredentialsSignin {
  code = "identifiants_invalides";
}
class MfaRequiredError extends CredentialsSignin {
  code = "mfa_requise";
}
class MfaInvalidError extends CredentialsSignin {
  code = "mfa_invalide";
}
class TropDEssaisError extends CredentialsSignin {
  code = "trop_essais";
}

// Comparé quand le courriel n'existe pas, pour que la réponse prenne le même
// temps. (L'ancien leurre n'avait pas la bonne longueur : bcrypt répondait
// aussitôt, et on pouvait deviner quels courriels ont un compte.)
const leurre = hacher("compte-inexistant");

/** L'état du compte, relu une seule fois par requête. */
const compteDeSession = cache((id: string) =>
  prisma.user.findUnique({
    where: { id },
    select: {
      name: true, email: true, deletedAt: true, sessionVersion: true, tenantId: true, roleId: true,
      role: { select: { name: true, permissions: true } },
    },
  }),
);

const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
  totp: z.string().optional(),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    // Côté serveur seulement (le middleware n'a pas accès à la base). La
    // session dure des mois : elle est donc revalidée ici à chaque requête.
    // null = session coupée, on retombe sur la page de connexion.
    async jwt(params) {
      const token = authConfig.callbacks.jwt(params);
      if (params.user) return token;
      const u = await compteDeSession(token.userId as string);
      if (!u || u.deletedAt || u.sessionVersion !== (token.sessionVersion ?? 0)) return null;
      token.name = u.name;
      token.email = u.email;
      token.tenantId = u.tenantId;
      token.roleId = u.roleId;
      token.roleName = u.role.name;
      token.permissions = (u.role.permissions as string[]) ?? [];
      return token;
    },
  },
  providers: [
    Credentials({
      credentials: {
        email: {},
        password: {},
        totp: {},
      },
      async authorize(raw, request) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidCredentialsError();
        const { email, password, totp } = parsed.data;
        const ip = request.headers.get("x-forwarded-for")?.slice(0, 100) ?? undefined;
        const userAgent = request.headers.get("user-agent")?.slice(0, 180) ?? undefined;

        const user = await prisma.user.findUnique({
          where: { email },
          include: { role: true },
        });

        if (!user || user.deletedAt) {
          await bcrypt.compare(password, await leurre);
          throw new InvalidCredentialsError();
        }
        if (await tropDEssais(user)) throw new TropDEssaisError();

        const passwordOk = await bcrypt.compare(password, user.passwordHash);
        if (!passwordOk) {
          await audit({
            tenantId: user.tenantId,
            userId: user.id,
            action: "auth.login_failed",
            ip, userAgent,
          });
          throw new InvalidCredentialsError();
        }

        if (user.mfaEnabled && user.mfaSecretEnc) {
          if (!totp) throw new MfaRequiredError();
          // Six chiffres = l'application ; autre chose = un code de secours.
          const secours = !/^[\d\s]+$/.test(totp) && (await utiliserCodeSecours(user.id, totp));
          if (secours) {
            await audit({ tenantId: user.tenantId, userId: user.id, action: "auth.recovery_code_used", ip, userAgent });
          } else if (!(await verifierTotp(user, totp))) {
            await audit({
              tenantId: user.tenantId,
              userId: user.id,
              action: "auth.mfa_failed",
              ip, userAgent,
            });
            throw new MfaInvalidError();
          }
        }

        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });
        await audit({
          tenantId: user.tenantId,
          userId: user.id,
          action: "auth.login",
          ip, userAgent,
        });

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          tenantId: user.tenantId,
          roleId: user.roleId,
          roleName: user.role.name,
          permissions: (user.role.permissions as string[]) ?? [],
          sessionVersion: user.sessionVersion,
        };
      },
    }),
  ],
});
