// Le corps d'un courriel de diffusion, partagé par l'aperçu à l'écran et par
// l'envoi : ce qu'on voit en écrivant est ce que les gens reçoivent.

/** Largeur utile du gabarit (600 px moins les marges). */
const LARGEUR = 544;

const ID_IMAGE = /^(\d{1,5})x(\d{1,5})-[0-9a-f]{12}\.(jpg|png|gif)$/;

export function idImageValide(id: string): boolean {
  return ID_IMAGE.test(id);
}

/** Le repère écrit dans le message à l'endroit où l'image doit apparaître. */
export function repereImage(id: string): string {
  return `[image:${id}]`;
}

export function echapper(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Remplace chaque repère par son image. La largeur est écrite en attribut :
 *  Outlook ignore « max-width » et afficherait l'image pleine grandeur. */
function poserImages(html: string, base: string): string {
  return html.replace(/\[image:([^\]\s]+)\]/g, (repere, id: string) => {
    const m = ID_IMAGE.exec(id);
    if (!m) return repere;
    const l = Math.min(Number(m[1]), LARGEUR);
    return `<img src="${base}/api/diffusion/image/${id}" width="${l}" alt="" style="display:block;width:100%;max-width:${l}px;height:auto;border:0;">`;
  });
}

/** Le champ « Message » accepte du texte simple OU du HTML. On détecte : si
 *  aucune balise n'est présente, on convertit les sauts de ligne — sinon on
 *  respecte le HTML écrit. */
export function corpsVersHtml(corps: string, base = ""): string {
  const aDuHtml = /<(p|br|div|a|ul|ol|li|h[1-6]|strong|em|table|img)\b/i.test(corps);
  const html = aDuHtml
    ? corps
    : corps
        .replace(/\r\n/g, "\n")
        .split(/\n{2,}/)
        .map((par) => `<p>${echapper(par).replace(/\n/g, "<br>")}</p>`)
        .join("\n");
  return poserImages(html, base);
}
