/* Passalis — onglet « Enregistrés » : liens, publications, textes et captures synchronisés entre appareils. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS_KEY = "ps-saves";
let P = null, list = [], since = 0, filter = "all", query = "", syncing = null, cur = null;
const shotUrls = new Map();

const load = () => { try { const j = JSON.parse(localStorage.getItem(LS_KEY) || "null"); if (j) { list = j.list || []; since = j.since || 0; } } catch {} };
const persist = () => { try { localStorage.setItem(LS_KEY, JSON.stringify({ list, since })); } catch {} };
const H = () => ({ ...P.authHeaders() });

async function api(path, opts = {}) {
  const r = await fetch("/api/saves" + path, { ...opts, headers: { ...H(), ...(opts.headers || {}) }, cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { P.setAuthExpired(); throw new Error("Session expirée : reconnecte-toi"); }
  if (!r.ok) throw new Error(j.error || "Erreur, réessaie");
  return j;
}

function upsert(s) { const i = list.findIndex((x) => x.id === s.id); if (i >= 0) list[i] = s; else list.unshift(s); list.sort((a, b) => b.updated - a.updated); }

async function sync() {
  if (!P || !P.getAuth()) return render();
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const j = await api(`?since=${since}`);
      if (!since) list = [];
      for (const s of j.saves) upsert(s);
      if (j.deleted?.length) list = list.filter((x) => !j.deleted.includes(x.id));
      since = j.now - 5000; persist(); render();
    } catch (e) { console.warn(e); }
    finally { syncing = null; }
  })();
  return syncing;
}

/* ---------- Images ---------- */
async function compress(file) {
  if (file.size < 600e3 && /jpe?g|webp/.test(file.type)) return file;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const b = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
    if (b && b.size < 1.7e6) return new File([b], "capture.jpg", { type: "image/jpeg" });
  }
  throw new Error("Image trop lourde");
}
async function shotSrc(id) {
  if (shotUrls.has(id)) return shotUrls.get(id);
  const p = fetch(`/api/saves/${id}/shot`, { headers: H() }).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : ""));
  shotUrls.set(id, p); return p;
}

/* ---------- Ajout ---------- */
async function add({ url, text, title, note, tags, file, source = "app" }) {
  if (!P.getAuth()) { P.openAccount(); P.toast("Connecte-toi pour garder des enregistrements sur tous tes appareils"); return false; }
  const fd = new FormData();
  if (url) fd.set("url", url); if (text) fd.set("text", text); if (title) fd.set("title", title);
  if (note) fd.set("note", note); if (tags) fd.set("tags", tags); fd.set("source", source);
  if (file) fd.set("shot", await compress(file));
  const j = await api("", { method: "POST", body: fd });
  upsert(j.save); persist(); render();
  P.haptic(20); P.toast(j.existed ? "Déjà enregistré : remonté en tête ✓" : "Enregistré ✓");
  return j.save;
}
async function fromPending(p) {
  try {
    if (p.text) return !!(await openAdd({ text: p.text }));
    const imgs = (p.files || []).filter((f) => f.type.startsWith("image/"));
    if (imgs.length === 1 && p.files.length === 1) return !!(await openAdd({ file: imgs[0] }));
    P.toast("On peut enregistrer un lien, un texte ou une image à la fois");
  } catch (e) { P.toast(e.message); }
  return false;
}

/* ---------- Rendu ---------- */
const allTags = () => [...new Set(list.flatMap((s) => s.tags))].sort();
function matches(s) {
  if (filter === "unread" && s.read) return false;
  if (filter.startsWith("#") && !s.tags.includes(filter.slice(1))) return false;
  if (!query) return true;
  const hay = [s.title, s.note, s.url, s.site, s.text, s.descr, s.tags.join(" ")].join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
const deco = document.createElement("textarea");
const unent = (t) => (t && t.includes("&") ? ((deco.innerHTML = t), deco.value) : t);
const label = (s) => unent(s.title) || (s.text ? s.text.split("\n")[0].slice(0, 120) : "") || s.url || "Capture";
const ICON = { link: "🔗", text: "📝", image: "🖼️" };
function siteIcon(s) {
  const h = (s.site || "").toLowerCase() + " " + (s.url || "");
  if (/facebook|fb\.watch/.test(h)) return "📘"; if (/instagram/.test(h)) return "📸"; if (/youtu/.test(h)) return "▶️";
  if (/tiktok/.test(h)) return "🎵"; if (/twitter|x\.com/.test(h)) return "𝕏"; return ICON[s.kind] || "🔗";
}

function render() {
  const pane = $('[data-pane="saved"]'); if (!pane) return;
  const logged = P && P.getAuth();
  $("#savedLogin").classList.toggle("hidden", !!logged);
  $("#savedMain").classList.toggle("hidden", !logged);
  if (!logged) return;
  const tags = allTags();
  const unread = list.filter((s) => !s.read).length;
  $("#savedFilters").innerHTML = [["all", `Tous ${list.length || ""}`], ["unread", `Non lus ${unread || ""}`], ...tags.map((t) => ["#" + t, "#" + t])]
    .map(([k, l]) => `<button type="button" data-f="${P.esc(k)}" class="${filter === k ? "on" : ""}">${P.esc(l)}</button>`).join("");
  const items = list.filter(matches);
  $("#savedEmpty").classList.toggle("hidden", items.length > 0);
  $("#savedEmpty b").textContent = list.length ? "Aucun résultat" : "Rien d'enregistré pour l'instant";
  $("#savedList").innerHTML = items.slice(0, 300).map((s) => `
    <div class="item saved ${s.read ? "" : "fresh"}" data-id="${s.id}">
      ${s.shot ? `<img class="thumb" data-shot="${s.id}" alt="">` : s.image ? `<img class="thumb" src="${P.esc(s.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=thumb>${siteIcon(s)}</span>'">` : `<span class="thumb emoji">${siteIcon(s)}</span>`}
      <div class="info">
        <div class="t">${P.esc(label(s))}</div>
        <div class="s">${P.esc(s.site || (s.kind === "text" ? "Texte" : s.kind === "image" ? "Capture" : ""))} · ${P.fmtAgo(s.created)}</div>
        ${s.note ? `<div class="s note">📝 ${P.esc(s.note)}</div>` : ""}
        ${s.tags.length ? `<div class="tagline">${s.tags.map((t) => `<span>#${P.esc(t)}</span>`).join("")}</div>` : ""}
      </div>
      <button class="ghost mini more" aria-label="Actions">⋯</button>
    </div>`).join("");
  $$("#savedList img[data-shot]").forEach(async (img) => { img.src = await shotSrc(img.dataset.shot); });
}

/* ---------- Ouvrir / actions ---------- */
async function setRead(s, read) {
  if (s.read === read) return;
  s.read = read; render();
  try { upsert((await api("/" + s.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ read }) })).save); persist(); render(); } catch (e) { P.toast(e.message); }
}
function open(s) {
  if (s.url) { window.open(s.url, "_blank", "noopener"); setRead(s, true); }
  else openDetail(s);
}
async function openDetail(s) {
  cur = s;
  const d = $("#dlgSaved");
  $("#svTitle").value = unent(s.title) || "";
  $("#svNote").value = s.note || "";
  $("#svTags").value = s.tags.join(", ");
  $("#svMeta").innerHTML = [s.url ? `<a href="${P.esc(s.url)}" target="_blank" rel="noopener noreferrer">${P.esc(s.url)}</a>` : "", s.descr ? P.esc(unent(s.descr)) : "",
    s.text ? `<div class="svtext">${P.linkify(s.text)}</div>` : ""].filter(Boolean).join("<br>");
  const img = $("#svShot"); img.classList.toggle("hidden", !s.shot && !s.image);
  img.src = s.shot ? await shotSrc(s.id) : s.image || "";
  $("#svRead").textContent = s.read ? "Marquer non lu" : "Marquer lu";
  $("#svOpen").classList.toggle("hidden", !s.url);
  $("#svRefresh").classList.toggle("hidden", !s.url);
  if (!d.open) d.showModal();
}
async function saveDetail() {
  const s = cur; if (!s) return;
  try {
    const j = await api("/" + s.id, { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: $("#svTitle").value, note: $("#svNote").value, tags: $("#svTags").value }) });
    upsert(j.save); persist(); render(); $("#dlgSaved").close(); P.toast("Modifié ✓");
  } catch (e) { P.toast(e.message); }
}

/* ---------- Ajout manuel ---------- */
let addFile = null, addResolve = null;
function openAdd(pre = {}) {
  if (!P.getAuth()) { P.openAccount(); return Promise.resolve(false); }
  addFile = pre.file || null;
  $("#adText").value = pre.text || pre.url || "";
  $("#adTitle").value = ""; $("#adNote").value = ""; $("#adTags").value = filter.startsWith("#") ? filter.slice(1) : "";
  renderTagPick(); adapt();
  $("#dlgSaveAdd").showModal();
  setTimeout(() => (isLink() || addFile ? $("#adTitle") : $("#adText")).focus(), 120);
  return new Promise((r) => (addResolve = r));
}

const isLink = () => /https?:\/\/\S+/i.test($("#adText").value);
/** N'affiche titre + note que pour un lien ou une capture : une note se suffit à elle-même. */
function adapt() {
  const t = $("#adText"), link = isLink();
  t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, innerHeight * 0.4) + "px";
  $("#adLinkFields").classList.toggle("hidden", !(link || addFile));
  $("#adKind").textContent = addFile ? "🖼️ capture jointe ✕" : link ? "🔗 lien" : t.value.trim() ? "📝 note" : "";
  $("#adKind").style.cursor = addFile ? "pointer" : "";
}
function renderTagPick() {
  const cur = new Set($("#adTags").value.split(/[,#]/).map((x) => x.trim().toLowerCase()).filter(Boolean));
  $("#adTagChips").innerHTML = allTags().slice(0, 12).map((t) => `<button type="button" data-t="${P.esc(t)}" class="${cur.has(t) ? "on" : ""}">#${P.esc(t)}</button>`).join("");
}

/* ---------- Clés : extension & Raccourci iPhone ---------- */
async function renderKeys() {
  const box = $("#keysList");
  try {
    const { keys } = await api("/keys");
    box.innerHTML = keys.length ? keys.map((k) => `<div class="trow"><span>🔑 ${P.esc(k.label)}<br><small class="muted">créée ${P.fmtAgo(k.created)}${k.last_used ? " · utilisée " + P.fmtAgo(k.last_used) : ""}</small></span><button class="text-btn danger" data-del="${k.id}">Révoquer</button></div>`).join("")
      : `<p class="muted small">Aucune clé pour l'instant.</p>`;
  } catch (e) { box.textContent = e.message; }
}
async function newKey() {
  const labelTxt = $("#keyLabel").value.trim() || "Raccourci iPhone";
  try {
    const { key } = await api("/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: labelTxt }) });
    $("#keyOut").classList.remove("hidden"); $("#keyVal").textContent = key; $("#keyLabel").value = "";
    renderKeys();
  } catch (e) { P.toast(e.message); }
}
const BOOKMARKLET = `javascript:(()=>{const u=encodeURIComponent;window.open('${location.origin}/save?url='+u(location.href)+'&title='+u(document.title)+'&text='+u(String(getSelection()).slice(0,3000)),'passalis','width=440,height=620')})()`;

/* ---------- Câblage ---------- */
function wire() {
  $("#savedSearch").addEventListener("input", (e) => { query = e.target.value.trim(); render(); });
  $("#savedFilters").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { filter = b.dataset.f; render(); } });
  $("#savedList").addEventListener("click", (e) => {
    const it = e.target.closest(".item"); if (!it) return;
    const s = list.find((x) => x.id === it.dataset.id); if (!s) return;
    if (e.target.closest(".more")) openDetail(s); else open(s);
  });
  $("#btnSavedAdd").onclick = () => openAdd();
  $("#btnSavedLogin").onclick = () => P.openAccount();
  $("#btnSavedTools").onclick = () => { $("#keyOut").classList.add("hidden"); $("#bmLink").href = BOOKMARKLET; renderKeys(); $("#dlgSaveTools").showModal(); };
  $("#svSave").onclick = saveDetail;
  $("#svOpen").onclick = () => cur && open(cur);
  $("#svRead").onclick = () => { if (cur) { setRead(cur, !cur.read); $("#dlgSaved").close(); } };
  $("#svCopy").onclick = () => cur && P.copy(cur.url || cur.text || cur.title || "");
  $("#svSend").onclick = () => { if (!cur) return; $("#dlgSaved").close(); P.setTab("send"); P.setPending({ text: [cur.title, cur.url || cur.text].filter(Boolean).join("\n") }); };
  $("#svRefresh").onclick = async () => {
    if (!cur) return;
    try { const j = await api("/" + cur.id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh: true }) }); upsert(j.save); persist(); render(); openDetail(j.save); P.toast("Aperçu actualisé"); }
    catch (e) { P.toast(e.message); }
  };
  $("#svVault").onclick = async () => {
    if (!cur || !window.PassalisVault) return;
    const s = { ...cur, title: $("#svTitle").value || cur.title, note: $("#svNote").value || cur.note };
    try {
      if (!(await window.PassalisVault.fromSave(s))) { $("#dlgSaved").close(); return; }
      await api("/" + cur.id, { method: "DELETE" }); list = list.filter((x) => x.id !== cur.id); persist(); render(); $("#dlgSaved").close();
    } catch (e) { P.toast(e.message); }
  };
  $("#svDelete").onclick = async () => {
    if (!cur || !confirm("Supprimer cet enregistrement de tous tes appareils ?")) return;
    try { await api("/" + cur.id, { method: "DELETE" }); list = list.filter((x) => x.id !== cur.id); persist(); render(); $("#dlgSaved").close(); P.toast("Supprimé"); }
    catch (e) { P.toast(e.message); }
  };
  $("#adPaste").onclick = async () => { try { const t = (await navigator.clipboard.readText()).trim(); if (t) { $("#adText").value = t; adapt(); } else P.toast("Presse-papiers vide"); } catch { P.toast("Colle avec un appui long dans le champ"); $("#adText").focus(); } };
  $("#adPick").onclick = () => $("#adFile").click();
  $("#adFile").onchange = (e) => { addFile = e.target.files[0] || null; e.target.value = ""; adapt(); };
  $("#adKind").onclick = () => { if (addFile) { addFile = null; adapt(); } };
  $("#adText").addEventListener("input", adapt);
  $("#adTags").addEventListener("input", renderTagPick);
  $("#adTagChips").onclick = (e) => {
    const b = e.target.closest("[data-t]"); if (!b) return;
    const set = $("#adTags").value.split(/[,#]/).map((x) => x.trim()).filter(Boolean);
    const i = set.findIndex((x) => x.toLowerCase() === b.dataset.t);
    if (i >= 0) set.splice(i, 1); else set.push(b.dataset.t);
    $("#adTags").value = set.join(", "); renderTagPick();
  };
  $("#adForm").onsubmit = async (e) => {
    e.preventDefault();
    const raw = $("#adText").value.trim();
    if (!raw && !addFile) return P.toast("Colle un lien, un texte ou choisis une image");
    const isUrl = /^https?:\/\/\S+$/i.test(raw);
    const btn = $("#adSubmit"); btn.disabled = true;
    try {
      const extra = isLink() || addFile;
      const s = await add({ url: isUrl ? raw : "", text: isUrl ? "" : raw, title: extra ? $("#adTitle").value.trim() : "", note: extra ? $("#adNote").value.trim() : "", tags: $("#adTags").value, file: addFile });
      $("#dlgSaveAdd").close(); addResolve?.(s); addResolve = null;
    } catch (err) { P.toast(err.message); } finally { btn.disabled = false; }
  };
  $("#dlgSaveAdd").addEventListener("close", () => { addResolve?.(false); addResolve = null; });
  $("#btnKeyNew").onclick = newKey;
  $("#keyCopy").onclick = () => P.copy($("#keyVal").textContent);
  $("#bmCopy").onclick = () => P.copy(BOOKMARKLET);
  $("#keysList").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-del]"); if (!b || !confirm("Révoquer cette clé ? L'extension ou le Raccourci qui l'utilise ne pourra plus enregistrer.")) return;
    try { await api("/keys/" + b.dataset.del, { method: "DELETE" }); renderKeys(); } catch (err) { P.toast(err.message); }
  });
  window.addEventListener("passalis:tab", (e) => { if (e.detail === "saved") sync(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
}

let inited = false;
function init() {
  if (inited || !window.__passalis) return;
  inited = true; P = window.__passalis;
  load(); wire(); render(); sync();
}
function onAuth() {
  if (!P) return;
  if (!P.getAuth()) { list = []; since = 0; try { localStorage.removeItem(LS_KEY); } catch {} }
  else { since = 0; sync(); }
  render();
}
window.PassalisSaves = { init, sync, onAuth, fromPending, add };
init();
})();
