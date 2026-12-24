/* Passalis — Espace code & presse-papiers partagé entre les appareils d'un même compte.
 * Cas d'usage : copier du code dans une machine virtuelle et le récupérer sur le poste local (et l'inverse).
 * Stocké sur le compte (non chiffré de bout en bout) : pour du code sensible, préférer le Coffre. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const LS = "ps-code", LS_PUSH = "ps-code-push";
let P = null, list = [], since = 0, filter = "all", query = "", syncing = null, wrap = true, lastPush = "";

const load = () => { try { const j = JSON.parse(localStorage.getItem(LS) || "null"); if (j) { list = j.list || []; since = j.since || 0; } } catch {} };
const persist = () => { try { localStorage.setItem(LS, JSON.stringify({ list: list.slice(0, 400), since })); } catch {} };

async function api(path, opts = {}) {
  const r = await fetch("/api/code" + path, { ...opts, headers: { ...P.authHeaders(), "Content-Type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { P.setAuthExpired(); throw new Error("Session expirée : reconnecte-toi"); }
  if (!r.ok) throw new Error(j.error || "Erreur réseau");
  return j;
}
function upsert(it) { const i = list.findIndex((x) => x.id === it.id); if (i >= 0) list[i] = it; else list.unshift(it); }
function order() { list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated - a.updated); }

async function sync() {
  if (!P?.getAuth()) return render();
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const j = await api(`?since=${since || 0}`);
      for (const it of j.items) upsert(it);
      if (j.deleted?.length) list = list.filter((x) => !j.deleted.includes(x.id));
      order(); since = j.now - 5000; persist(); render();
    } catch (e) { console.warn(e); } finally { syncing = null; }
  })();
  return syncing;
}

const myLabel = () => `${P.me?.name || ""}`.trim() || "cet appareil";
async function add(text, kind = "code", extra = {}) {
  if (!text.trim()) return;
  if (!P.getAuth()) { P.openAccount(); P.toast("Connecte-toi pour partager entre tes appareils"); return; }
  const j = await api("", { method: "POST", body: JSON.stringify({ text, kind, device: myLabel(), ...extra }) });
  if (j.item) { upsert(j.item); order(); persist(); render(); }
  return j;
}

/* ---------- Presse-papiers poussé automatiquement ---------- */
let pushOn = false;
async function pushClip(manual) {
  if (!navigator.clipboard?.readText) { if (manual) P.toast("Presse-papiers non disponible sur ce navigateur"); return; }
  try {
    const t = (await navigator.clipboard.readText()).trim();
    if (!t || t === lastPush) { if (manual) P.toast("Presse-papiers vide ou déjà envoyé"); return; }
    lastPush = t; const j = await add(t, "clip");
    if (manual && !j?.dup) P.toast("Presse-papiers envoyé ✓");
  } catch { if (manual) P.toast("Autorise l'accès au presse-papiers, ou utilise Coller"); }
}
function setPush(on) {
  pushOn = on; try { localStorage.setItem(LS_PUSH, on ? "1" : ""); } catch {}
  $("#codePushBtn")?.classList.toggle("on", on);
  $("#codePushState").textContent = on ? "Auto : au retour sur Passalis, ton presse-papiers est envoyé" : "";
  if (on) pushClip(true);
}

/* ---------- Coloration légère (SQL, C/JS…) ---------- */
const KW = /^(select|insert|update|delete|from|where|join|inner|left|right|outer|on|group|order|by|having|into|values|set|as|and|or|not|null|is|in|like|between|case|when|then|else|end|create|alter|drop|table|view|index|union|all|distinct|exists|declare|begin|commit|rollback|with|limit|top|count|sum|avg|min|max|cast|convert|function|return|if|while|for|var|let|const|def|class|import|from|export|async|await|true|false|new|public|private|void|int|string|bool)$/i;
function esc(s) { return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
function highlight(code) {
  const toks = []; let i = 0; const n = code.length;
  const push = (cls, txt) => toks.push(cls ? `<span class="t-${cls}">${esc(txt)}</span>` : esc(txt));
  while (i < n) {
    const c = code[i], two = code.slice(i, i + 2);
    if (two === "/*") { const e = code.indexOf("*/", i + 2); const end = e < 0 ? n : e + 2; push("com", code.slice(i, end)); i = end; continue; }
    if (two === "//" || two === "--" || c === "#") { let e = code.indexOf("\n", i); if (e < 0) e = n; push("com", code.slice(i, e)); i = e; continue; }
    if (c === '"' || c === "'" || c === "`") { let j = i + 1; while (j < n && code[j] !== c) { if (code[j] === "\\") j++; j++; } push("str", code.slice(i, Math.min(j + 1, n))); i = j + 1; continue; }
    if (/[A-Za-z_@]/.test(c)) { let j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(code[j])) j++; const w = code.slice(i, j); push(KW.test(w) ? "kw" : "", w); i = j; continue; }
    if (/[0-9]/.test(c)) { let j = i + 1; while (j < n && /[0-9.xXa-fA-F]/.test(code[j])) j++; push("num", code.slice(i, j)); i = j; continue; }
    push("", c); i++;
  }
  return toks.join("");
}

/* ---------- Copier (efface le presse-papiers après 60 s pour le code) ---------- */
let clipTimer = 0;
async function copy(text, wipe) {
  await P.copy(text);
  if (wipe) { clearTimeout(clipTimer); clipTimer = setTimeout(async () => { try { if ((await navigator.clipboard.readText()) === text) await navigator.clipboard.writeText(""); } catch {} }, 60000); }
}

/* ---------- Rendu ---------- */
function render() {
  const pane = $('[data-pane="code"]'); if (!pane || !P) return;
  const logged = !!P.getAuth();
  $("#codeLogin").classList.toggle("hidden", logged);
  $("#codeMain").classList.toggle("hidden", !logged);
  if (!logged) return;
  const q = query.toLowerCase();
  const items = list.filter((x) => (filter === "all" || (filter === "pin" ? x.pinned : x.kind === "clip")) && (!q || (x.text + " " + (x.title || "")).toLowerCase().includes(q)));
  $("#codeEmpty").classList.toggle("hidden", items.length > 0);
  $("#codeEmpty b").textContent = list.length ? "Aucun résultat" : "Rien de partagé pour l'instant";
  $("#codeList").innerHTML = items.slice(0, 200).map((x) => {
    const long = x.text.length > 600;
    const body = long ? x.text.slice(0, 600) : x.text;
    return `<div class="citem ${x.pinned ? "pin" : ""}" data-id="${x.id}">
      <div class="chead"><span class="cmeta">${x.pinned ? "📌 " : x.kind === "clip" ? "📋 " : "{ } "}${P.esc(x.title || x.device || (x.kind === "clip" ? "Presse-papiers" : "Extrait"))} · ${P.fmtAgo(x.updated)}</span>
        <span class="cacts"><button class="ghost mini" data-a="copy" title="Copier">📋</button><button class="ghost mini" data-a="pin" title="${x.pinned ? "Désépingler" : "Garder"}">${x.pinned ? "📌" : "📍"}</button><button class="ghost mini" data-a="edit" title="Modifier">✏️</button><button class="ghost mini" data-a="del" title="Supprimer">🗑️</button></span></div>
      <pre class="ccode ${wrap ? "wrap" : ""}"><code>${highlight(body)}</code>${long ? `<button class="text-btn cmore" data-a="more">Voir tout (${x.text.length} car.)</button>` : ""}</pre>
    </div>`;
  }).join("");
}

/* ---------- Édition ---------- */
let editId = null;
function openEdit(x) {
  editId = x?.id || null;
  $("#ceTitle").value = x?.title || "";
  $("#ceText").value = x?.text || "";
  $("#ceHead").textContent = x ? "Modifier l'extrait" : "Nouvel extrait";
  $("#dlgCode").showModal();
  setTimeout(() => (x ? $("#ceTitle") : $("#ceText")).focus(), 120);
}
async function saveEdit() {
  const text = $("#ceText").value, title = $("#ceTitle").value.trim();
  if (!text.trim()) return P.toast("Vide");
  try {
    if (editId) { const j = await api("/" + editId, { method: "PATCH", body: JSON.stringify({ text, title }) }); upsert(j.item); }
    else { const j = await add(text, "code", { title, pinned: true }); if (!j) return; }
    order(); persist(); render(); $("#dlgCode").close(); P.toast("Enregistré ✓");
  } catch (e) { P.toast(e.message); }
}

function wire() {
  $("#codeLoginBtn").onclick = () => P.openAccount();
  $("#codeSearch").oninput = (e) => { query = e.target.value.trim(); render(); };
  $("#codeFilters").onclick = (e) => { const b = e.target.closest("[data-f]"); if (b) { filter = b.dataset.f; $$set(); render(); } };
  const $$set = () => $("#codeFilters").querySelectorAll("[data-f]").forEach((b) => b.classList.toggle("on", b.dataset.f === filter));
  $$set();
  $("#codeNew").onclick = () => openEdit(null);
  $("#codePaste").onclick = async () => {
    try { const t = (await navigator.clipboard.readText()).trim(); if (!t) return P.toast("Presse-papiers vide"); await add(t, "clip"); P.toast("Envoyé ✓"); }
    catch { openEdit(null); P.toast("Colle ton texte ici"); }
  };
  $("#codePushBtn").onclick = () => setPush(!pushOn);
  $("#codeWrap").onclick = () => { wrap = !wrap; $("#codeWrap").classList.toggle("on", wrap); render(); };
  $("#codeList").onclick = async (e) => {
    const row = e.target.closest(".citem"); if (!row) return;
    const x = list.find((i) => i.id === row.dataset.id); if (!x) return;
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "more") { e.target.closest("pre").innerHTML = `<code>${highlight(x.text)}</code>`; return; }
    if (a === "copy" || !a) { await copy(x.text, true); P.toast("Copié ✓ (presse-papiers vidé dans 1 min)"); P.haptic?.(15); return; }
    if (a === "pin") { try { const j = await api("/" + x.id, { method: "PATCH", body: JSON.stringify({ pinned: !x.pinned }) }); upsert(j.item); order(); persist(); render(); } catch (err) { P.toast(err.message); } return; }
    if (a === "edit") return openEdit(x);
    if (a === "del") { if (!confirm("Supprimer cet élément ?")) return; try { await api("/" + x.id, { method: "DELETE" }); list = list.filter((i) => i.id !== x.id); persist(); render(); } catch (err) { P.toast(err.message); } }
  };
  $("#ceSave").onclick = saveEdit;
  $("#ceClear").onclick = () => { $("#ceText").value = ""; $("#ceText").focus(); };
  window.addEventListener("passalis:tab", (e) => { if (e.detail === "code") { sync(); if (pushOn) pushClip(false); } });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { if ($('[data-pane="code"]:not(.hidden)')) { sync(); if (pushOn) pushClip(false); } } });
  window.addEventListener("focus", () => { if (pushOn && $('[data-pane="code"]:not(.hidden)')) pushClip(false); });
}

let inited = false;
function init() { if (inited || !window.__passalis) return; inited = true; P = window.__passalis; load(); try { pushOn = !!localStorage.getItem(LS_PUSH); } catch {} wire(); if (pushOn) $("#codePushBtn")?.classList.add("on"); render(); sync(); }
function onAuth() { if (!P) return; if (!P.getAuth()) { list = []; since = 0; try { localStorage.removeItem(LS); } catch {} } else { since = 0; sync(); } render(); }
window.PassalisCode = { init, onAuth, sync };
init();
})();
