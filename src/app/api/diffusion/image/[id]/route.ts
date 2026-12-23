import { prisma } from "@/infrastructure/db/prisma";
import { idImageValide } from "@/lib/corps-courriel";

// Images des courriels de diffusion. Publique : la messagerie du destinataire
// n'a pas de session. Une image ne change jamais, on la laisse donc en cache.

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const image = idImageValide(id)
    ? await prisma.mailingImage.findUnique({ where: { id }, select: { data: true } })
    : null;
  if (!image) return new Response("Image introuvable", { status: 404 });
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": TYPES[id.split(".")[1]],
      "Content-Length": String(image.data.length),
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
