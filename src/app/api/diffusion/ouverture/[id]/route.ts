import { prisma } from "@/infrastructure/db/prisma";

// Image invisible placée au bas de chaque courriel : quand la messagerie
// l'affiche, on note une ouverture. Publique — l'identifiant de l'envoi (UUID
// aléatoire) ne révèle rien et ne permet que de compter.
//
// Chiffre INDICATIF : une messagerie qui bloque les images ne compte jamais, et
// Apple Mail charge parfois les images sans que la personne ait lu.

export const dynamic = "force-dynamic";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.replace(/\.gif$/, "");
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    const maintenant = new Date();
    try {
      // Une même lecture recharge souvent l'image deux ou trois fois : on ne
      // compte une nouvelle ouverture qu'après une minute.
      const { count } = await prisma.mailingDelivery.updateMany({
        where: {
          id, status: "ENVOYE",
          OR: [{ lastOpenAt: null }, { lastOpenAt: { lt: new Date(maintenant.getTime() - 60_000) } }],
        },
        data: { openCount: { increment: 1 }, lastOpenAt: maintenant },
      });
      if (count) {
        await prisma.mailingDelivery.updateMany({ where: { id, firstOpenAt: null }, data: { firstOpenAt: maintenant } });
      }
    } catch (e) {
      console.error("[diffusion/ouverture]", e);
    }
  }
  return new Response(GIF, {
    headers: { "Content-Type": "image/gif", "Content-Length": String(GIF.length), "Cache-Control": "no-store, max-age=0" },
  });
}
