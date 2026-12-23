// En production, Next remplace le texte des erreurs lancées par une action
// serveur par un message générique en anglais : « Cette adresse est déjà dans
// la liste » n'arrivait jamais à l'écran. On RETOURNE donc le refus.
export type Resultat<T> = { ok: true; valeur: T } | { ok: false; erreur: string };

export async function tenter<T>(fn: () => Promise<T>): Promise<Resultat<T>> {
  try {
    return { ok: true, valeur: await fn() };
  } catch (e) {
    // redirect() et notFound() passent par une exception : on la laisse filer.
    if (e && typeof e === "object" && "digest" in e) throw e;
    const nom = e instanceof Error ? e.constructor.name : "";
    if (!(e instanceof Error) || nom.startsWith("Prisma")) {
      console.error(e);
      return { ok: false, erreur: "Un problème est survenu. Réessaie dans un instant." };
    }
    return { ok: false, erreur: e.message };
  }
}

/** Côté écran : la valeur, ou une erreur dont le texte est lisible. */
export function lire<T>(r: Resultat<T>): T {
  if (!r.ok) throw new Error(r.erreur);
  return r.valeur;
}
