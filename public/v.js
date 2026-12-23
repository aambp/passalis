/* Lecture d'un lien de partage à usage unique : la clé est dans l'ancre (#), jamais envoyée au serveur. */
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const [id, key] = location.hash.slice(1).split(".");
  history.replaceState(null, "", "/v"); // retire la clé de la barre d'adresse et de l'historique
  const fail = (m) => { $("#intro").classList.add("hidden"); $("#err").textContent = m; $("#err").classList.remove("hidden"); };
  if (!id || !key) return fail("Lien incomplet.");
  const L = { user: "Identifiant", pass: "Mot de passe / code", url: "Adresse", note: "Note", holder: "Titulaire", number: "Numéro", exp: "Expiration", cvc: "Cryptogramme", pin: "PIN", kind: "Type", name: "Nom", ssid: "Réseau Wi-Fi", sec: "Sécurité" };
  $("#go").onclick = async () => {
    $("#go").disabled = true;
    try {
      const r = await fetch("/api/vault/share/" + encodeURIComponent(id), { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return fail(j.error || "Lien expiré ou déjà ouvert.");
      const u = unb64(j.blob);
      const k = await crypto.subtle.importKey("raw", unb64(key), "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12), additionalData: new TextEncoder().encode("passalis-share-v1") }, k, u.slice(12));
      const d = JSON.parse(new TextDecoder().decode(plain));
      const rows = Object.entries({ user: d.user, pass: d.pass, url: d.url, ...(d.f || {}), note: d.note }).filter(([, v]) => v);
      $("#out").innerHTML = `<h2 style="margin:0 0 8px">${esc(d.title || "Partage")}</h2>` + rows.map(([k2, v], i) =>
        `<div class="row"><span class="k">${esc(L[k2] || k2)}</span><span class="v">${esc(v)}</span><button class="text-btn" data-c="${i}">Copier</button></div>`).join("")
        + `<p class="muted small center" style="margin-top:12px">Ce lien est maintenant détruit.</p>`;
      $("#out").onclick = async (e) => { const b = e.target.closest("[data-c]"); if (b) { try { await navigator.clipboard.writeText(rows[+b.dataset.c][1]); b.textContent = "✓"; } catch {} } };
      $("#intro").classList.add("hidden"); $("#out").classList.remove("hidden");
    } catch { fail("Impossible de déchiffrer ce lien."); }
  };
})();
