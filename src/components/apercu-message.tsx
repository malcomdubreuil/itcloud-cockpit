import { corpsVersHtml } from "@/lib/corps-courriel";

/** Le message tel que les gens le recevront (sans le pied de page). Isolé dans
 *  un cadre : le HTML d'une campagne ne touche pas au reste de l'ERP. */
export function ApercuMessage({ corps, className }: { corps: string; className?: string }) {
  return (
    <iframe
      title="Aperçu du message"
      sandbox=""
      className={className}
      srcDoc={`<!DOCTYPE html><meta charset="utf-8"><body style="margin:0 auto;padding:20px 28px;max-width:544px;background:#fff;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2430;">${corpsVersHtml(corps)}`}
    />
  );
}
