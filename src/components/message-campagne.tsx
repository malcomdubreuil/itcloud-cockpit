"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { televerserImage } from "@/app/(dashboard)/diffusion/campagnes/actions";
import { ApercuMessage } from "@/components/apercu-message";
import { Button } from "@/components/ui/button";
import { repereImage } from "@/lib/corps-courriel";
import { lire } from "@/lib/tenter";

// Le message d'une campagne : le texte à gauche, le résultat à droite. Une
// image se met où est le curseur ; un repère « [image:…] » marque sa place
// dans le texte (le déplacer déplace l'image, l'effacer l'enlève).

// Deux fois la largeur du courriel : net sur un téléphone, sans plus.
const LARGEUR_MAX = 1088;

const versBlob = (c: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((r) => c.toBlob(r, type, 0.88));

/** Réduit l'image avant l'envoi : une photo de téléphone fait 5 Mo, et chaque
 *  destinataire devrait la télécharger. */
async function preparer(fichier: File): Promise<FormData> {
  const image = await createImageBitmap(fichier).catch(() => null);
  if (!image) throw new Error(`« ${fichier.name} » ne s'ouvre pas : choisis une image JPG ou PNG.`);
  let blob: Blob | null = fichier;
  let { width: l, height: h } = image;
  // Un GIF animé perdrait son animation : on le garde tel quel.
  if (fichier.type !== "image/gif") {
    const ratio = Math.min(1, LARGEUR_MAX / l);
    l = Math.round(l * ratio);
    h = Math.max(1, Math.round(h * ratio));
    const toile = document.createElement("canvas");
    toile.width = l;
    toile.height = h;
    const g = toile.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(image, 0, 0, l, h);
    // Le PNG garde le texte net et la transparence ; s'il est lourd (photo),
    // on passe en JPG sur fond blanc.
    blob = fichier.type === "image/png" ? await versBlob(toile, "image/png") : null;
    if (!blob || blob.size > 700_000) {
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = "#fff";
      g.fillRect(0, 0, l, h);
      blob = await versBlob(toile, "image/jpeg");
    }
  }
  if (!blob) throw new Error(`« ${fichier.name} » n'a pas pu être préparée.`);
  const fd = new FormData();
  fd.set("image", blob, "image");
  fd.set("largeur", String(l));
  fd.set("hauteur", String(h));
  return fd;
}

export function MessageCampagne({ initial = "", desactive = false }: { initial?: string; desactive?: boolean }) {
  const [corps, setCorps] = useState(initial);
  const [envoi, setEnvoi] = useState(false);
  const zone = useRef<HTMLTextAreaElement>(null);
  const choix = useRef<HTMLInputElement>(null);

  const ajouter = async (fichiers: File[]) => {
    if (!fichiers.length) return;
    setEnvoi(true);
    try {
      for (const f of fichiers) {
        const id = lire(await televerserImage(await preparer(f)));
        const t = zone.current!;
        const avant = t.value.slice(0, t.selectionStart).trimEnd();
        const apres = t.value.slice(t.selectionEnd).trimStart();
        const debut = (avant ? avant + "\n\n" : "") + repereImage(id) + "\n\n";
        t.value = debut + apres;
        t.setSelectionRange(debut.length, debut.length);
        setCorps(t.value);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'image n'a pas pu être ajoutée.");
    } finally {
      setEnvoi(false);
    }
  };
  const images = (l: FileList) => [...l].filter((f) => f.type.startsWith("image/"));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Message</span>
        <Button type="button" size="sm" variant="outline" disabled={desactive || envoi} onClick={() => choix.current?.click()}>
          {envoi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} Ajouter une image
        </Button>
        <input
          ref={choix}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          multiple
          hidden
          aria-label="Image à ajouter"
          onChange={(e) => {
            const f = [...(e.target.files ?? [])];
            e.target.value = "";
            void ajouter(f);
          }}
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <textarea
          ref={zone}
          name="bodyHtml"
          value={corps}
          onChange={(e) => setCorps(e.target.value)}
          onPaste={(e) => {
            // Copier depuis Word met aussi une image du texte : le texte gagne.
            const f = images(e.clipboardData.files);
            if (f.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); void ajouter(f); }
          }}
          onDrop={(e) => {
            const f = images(e.dataTransfer.files);
            if (f.length) { e.preventDefault(); void ajouter(f); }
          }}
          rows={16}
          // Verrouillé pendant l'ajout : ce qu'on taperait serait perdu.
          readOnly={envoi}
          disabled={desactive}
          required
          aria-label="Message"
          placeholder={"Bonjour,\n\nVoici les nouveautés…"}
          className="h-96 w-full rounded-md border border-input bg-transparent px-2 py-2 text-sm leading-relaxed focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        />
        <ApercuMessage corps={corps} className="h-96 w-full rounded-md border bg-white" />
      </div>
      <p className="text-xs text-muted-foreground">
        À droite : ce que les gens recevront. L&apos;image se place où est ton curseur. Garde aussi un peu de texte :
        certaines messageries cachent les images tant qu&apos;on ne les accepte pas.
      </p>
    </div>
  );
}
