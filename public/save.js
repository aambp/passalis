/* Page /save : cible du favori « 🔖 Passalis » (Safari, tout navigateur). */
(() => {
  const $ = (s) => document.querySelector(s);
  const q = new URLSearchParams(location.search);
  const url = q.get("url") || "", text = q.get("text") || "";
  let auth = null; try { auth = JSON.parse(localStorage.getItem("ps-auth") || "null"); } catch {}
  try { const t = localStorage.getItem("ps-settings"); const th = t && JSON.parse(t).theme; if (th && th !== "auto") document.documentElement.dataset.theme = th; } catch {}
  if (!auth?.token) { $("#needLogin").classList.remove("hidden"); return; }
  $("#f").classList.remove("hidden");
  $("#src").textContent = url || text.slice(0, 200);
  $("#title").value = (q.get("title") || "").slice(0, 300);
  $("#note").value = text && url ? text.slice(0, 4000) : "";
  $("#note").focus();
  $("#f").onsubmit = async (e) => {
    e.preventDefault(); $("#go").disabled = true; $("#err").textContent = "";
    try {
      const r = await fetch("/api/saves", { method: "POST", headers: { Authorization: "Bearer " + auth.token, "Content-Type": "application/json" },
        body: JSON.stringify({ url, text: url ? "" : text, title: $("#title").value, note: $("#note").value, tags: $("#tags").value, source: "favori" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 401 ? "Session expirée : reconnecte-toi dans Passalis" : j.error || "Erreur");
      $("#f").classList.add("hidden"); $("#ok").classList.remove("hidden");
      setTimeout(() => window.close(), 1400);
    } catch (err) { $("#err").textContent = err.message; $("#go").disabled = false; }
  };
})();
