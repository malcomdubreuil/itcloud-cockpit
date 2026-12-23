import { prisma } from "@/infrastructure/db/prisma";
import { graphEstConfigure, lireConfigGraph, obtenirJeton, permissionsDuJeton } from "@/infrastructure/microsoft/graph";
import { estReponseA } from "@/lib/diffusion";

// Qui a répondu ? On parcourt la boîte d'envoi : un message reçu d'un
// destinataire, après l'envoi, dont le sujet est « RE: <sujet de la campagne> ».
//
// Permission demandée : Mail.ReadBasic.All — expéditeur, sujet et date, JAMAIS
// le contenu des courriels. Sans elle, tout le reste fonctionne ; seule la
// colonne « réponses » reste vide.

const JOURS = 30;
const INTERVALLE_MS = 10 * 60_000;
let dernier = 0;

export async function reponsesActives(): Promise<boolean> {
  if (!graphEstConfigure()) return false;
  try {
    const p = await permissionsDuJeton();
    return p.some((x) => ["Mail.ReadBasic.All", "Mail.ReadBasic", "Mail.Read", "Mail.ReadWrite"].includes(x));
  } catch {
    return false;
  }
}

/** Appelé par le cron de la diffusion ; ne fait le travail qu'aux 10 minutes. */
export async function releverReponses(opts?: { force?: boolean }): Promise<number> {
  if (!opts?.force && Date.now() - dernier < INTERVALLE_MS) return 0;
  dernier = Date.now();
  if (!(await reponsesActives())) return 0;

  const envois = await prisma.mailingDelivery.findMany({
    where: { status: "ENVOYE", repliedAt: null, sentAt: { gte: new Date(Date.now() - JOURS * 86_400_000) } },
    select: { id: true, email: true, sentAt: true, campaign: { select: { subject: true } } },
  });
  if (!envois.length) return 0;
  const parCourriel = new Map<string, typeof envois>();
  for (const e of envois) {
    const k = e.email.toLowerCase();
    parCourriel.set(k, [...(parCourriel.get(k) ?? []), e]);
  }
  const depuis = new Date(Math.min(...envois.map((e) => e.sentAt!.getTime()))).toISOString();

  const cfg = lireConfigGraph();
  const jeton = await obtenirJeton(cfg);
  let url: string | null =
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.sender)}/messages?` +
    new URLSearchParams({
      $filter: `receivedDateTime ge ${depuis}`, $orderby: "receivedDateTime asc",
      $select: "from,subject,receivedDateTime", $top: "500",
    });
  let trouvees = 0;
  for (let page = 0; url && page < 20; page++) {
    const r: Response = await fetch(url, { headers: { Authorization: `Bearer ${jeton}` }, cache: "no-store" });
    if (!r.ok) throw new Error(`Lecture des réponses refusée par Microsoft (${r.status})`);
    const data = (await r.json()) as {
      value: { from?: { emailAddress?: { address?: string } }; subject?: string | null; receivedDateTime: string }[];
      "@odata.nextLink"?: string;
    };
    for (const m of data.value) {
      const recu = new Date(m.receivedDateTime);
      for (const e of parCourriel.get(m.from?.emailAddress?.address?.toLowerCase() ?? "") ?? []) {
        if (recu <= e.sentAt! || !estReponseA(m.subject ?? "", e.campaign.subject)) continue;
        const { count } = await prisma.mailingDelivery.updateMany({ where: { id: e.id, repliedAt: null }, data: { repliedAt: recu } });
        trouvees += count;
      }
    }
    url = data["@odata.nextLink"] ?? null;
  }
  return trouvees;
}
