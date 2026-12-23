import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    tenantId: string;
    roleId: string;
    roleName: string;
    permissions: string[];
    sessionVersion: number;
  }

  interface Session {
    user: {
      id: string;
      tenantId: string;
      roleId: string;
      roleName: string;
      permissions: string[];
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** Absent des sessions ouvertes avant le 2026-12-23 : vaut 0. */
    sessionVersion?: number;
    userId: string;
    tenantId: string;
    roleId: string;
    roleName: string;
    permissions: string[];
  }
}
