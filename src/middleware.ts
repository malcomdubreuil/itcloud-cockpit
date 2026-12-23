import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authConfig, estPublic } from "@/auth.config";

// Middleware : rate limiting + garde d'authentification (doc §8).
// Compteurs en mémoire — une seule instance Node (next start sur le VPS),
// pas de Redis disponible sur cet hébergement.

const WINDOW_MS = 60_000;
const LIMITS: { prefix: string; max: number; methode?: string }[] = [
  // La connexion passe par une action serveur (POST /login), pas par
  // /api/auth : sans cette ligne, les essais n'étaient pas limités du tout.
  { prefix: "/login", max: 10, methode: "POST" },
  { prefix: "/activation", max: 20, methode: "POST" },
  { prefix: "/api/auth", max: 10 },
  // Gmail et Outlook chargent les images de tous leurs abonnés depuis les
  // mêmes adresses : une limite basse ferait perdre des ouvertures.
  { prefix: "/api/diffusion/ouverture", max: 3000 },
  { prefix: "/api/diffusion/image", max: 3000 },
  { prefix: "/api/diffusion/abonnement", max: 10 },
  { prefix: "/api", max: 100 }, // API : 100/min
];

const counters = new Map<string, { count: number; resetAt: number }>();

function rateLimit(req: NextRequest): NextResponse | null {
  const rule = LIMITS.find(
    (r) => req.nextUrl.pathname.startsWith(r.prefix) && (!r.methode || r.methode === req.method),
  );
  if (!rule) return null;

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = `${rule.prefix}:${ip}`;
  const now = Date.now();

  const entry = counters.get(key);
  if (!entry || entry.resetAt <= now) {
    // Ménage des compteurs expirés, pour que la table ne grossisse pas sans fin.
    if (counters.size > 5000) for (const [k, v] of counters) if (v.resetAt <= now) counters.delete(k);
    counters.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }

  entry.count += 1;
  if (entry.count > rule.max) {
    return new NextResponse("Trop de requêtes", { status: 429 });
  }
  return null;
}

const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const limited = rateLimit(req);
  if (limited) return limited;

  // La garde se fait ICI. Dès qu'on passe une fonction à auth(), Auth.js
  // calcule « authorized » mais n'en tient plus compte : pendant des mois ce
  // middleware laissait tout passer, et seules les pages se protégeaient.
  const { pathname } = req.nextUrl;
  if (!req.auth?.user && !estPublic(pathname)) {
    const api = pathname.startsWith("/api/") && !pathname.startsWith("/api/quickbooks/");
    if (api) return NextResponse.json({ erreur: "Non authentifié" }, { status: 401 });
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new NextResponse("Session expirée : reconnecte-toi.", { status: 401 });
    }
    // Même hôte que la requête (l'ERP répond avec et sans « www ») : le
    // témoin de session est propre à chaque hôte.
    const hote = req.headers.get("host") ?? req.nextUrl.host;
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0] ?? req.nextUrl.protocol.replace(":", "");
    return NextResponse.redirect(`${proto}://${hote}/login`);
  }
  return NextResponse.next();
});

export const config = {
  // Tout sauf les assets statiques
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|jpg|ico)).*)"],
};
