/* GOD-INFO — infolettre.js : inscription à la liste de diffusion, au pied de
   chaque page. Envoie l'adresse à l'ERP (/api/diffusion/abonnement).
   Copie de référence : itcloud-cockpit/docs/site-web/infolettre.js */
(function () {
  "use strict";
  const bas = document.querySelector(".footer__bottom");
  if (!bas) return;
  const ERP = (document.currentScript && document.currentScript.dataset.erp) || "https://www.erp.god-info.com"; // avec www : sans, le serveur redirige et le navigateur bloque l’envoi
  const racine = /\/blog\//.test(location.pathname) ? "../" : "";

  const style = document.createElement("style");
  style.textContent =
    ".infolettre{border-top:1px solid rgba(255,255,255,.12);padding:1.6rem 0;display:flex;flex-wrap:wrap;gap:1rem 2.2rem;align-items:center;justify-content:space-between}" +
    ".infolettre p{margin:0;font-size:.9rem;line-height:1.5}.infolettre .footer__titre{margin:0 0 .3rem}" +
    ".infolettre form{display:flex;flex-wrap:wrap;gap:.6rem;flex:0 1 26rem}" +
    ".infolettre input[type=email]{flex:1 1 13rem;min-width:0;padding:.7rem .9rem;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:#fff;color:#12263a;font:inherit;font-size:1rem}" +
    ".infolettre button{padding:.7rem 1.2rem;border:0;border-radius:8px;background:#fff;color:#12263a;font:inherit;font-weight:700;cursor:pointer}" +
    ".infolettre button:disabled{opacity:.6}.infolettre__etat{flex:1 1 100%;color:#fff}.infolettre__etat:empty{display:none}" +
    ".infolettre__piege{position:absolute;left:-9999px}";
  document.head.append(style);

  const bloc = document.createElement("div");
  bloc.className = "infolettre";
  bloc.innerHTML =
    '<div><h2 class="footer__titre">Infolettre</h2><p>Nos nouvelles et conseils, de temps en temps. Désabonnement en un clic.<br>' +
    '<a href="' + racine + 'confidentialite.html">Politique de confidentialité</a></p></div>' +
    '<form novalidate><input type="email" name="email" required autocomplete="email" placeholder="Votre courriel" aria-label="Votre courriel">' +
    '<div class="infolettre__piege" aria-hidden="true"><input type="text" name="site" tabindex="-1" autocomplete="off"></div>' +
    '<button type="submit">S\u2019abonner</button><p class="infolettre__etat" role="status"></p></form>';
  bas.before(bloc);

  const form = bloc.querySelector("form");
  const etat = bloc.querySelector(".infolettre__etat");
  const bouton = bloc.querySelector("button");
  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!form.email.checkValidity()) {
      etat.textContent = "Vérifiez votre adresse courriel.";
      form.email.focus();
      return;
    }
    bouton.disabled = true;
    etat.textContent = "Un instant…";
    try {
      const r = await fetch(ERP + "/api/diffusion/abonnement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.email.value, site: form.site.value }),
      });
      const d = await r.json();
      etat.textContent = d.message || "Un problème est survenu. Réessayez dans une minute.";
      if (d.ok) form.reset();
    } catch {
      etat.textContent = "Un problème est survenu. Réessayez dans une minute, ou écrivez-nous.";
    }
    bouton.disabled = false;
  });
})();
