/* Passalis — Coffre-fort chiffré de bout en bout.
 * Code maître → PBKDF2-SHA256 (600 000 itérations) → KEK → déchiffre la DEK (AES-GCM 256) → déchiffre chaque élément.
 * Le serveur ne reçoit que des blocs chiffrés. La DEK n'existe qu'en mémoire, le temps du déverrouillage. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const enc = new TextEncoder(), dec = new TextDecoder();
const ITER = 600000, LOCK_MS = 120000, CLIP_MS = 30000, LS = "ps-vault";
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const rid = () => [...rnd(16)].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

let P = null, meta = null, dek = null, items = new Map(), cache = { items: {}, since: 0 }, lockTimer = 0, hiddenAt = 0, cur = null, query = "";

/* ---------- Crypto ---------- */
async function kek(code, salt, iter) {
  const base = await crypto.subtle.importKey("raw", enc.encode(code.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(key, bytes, aad) {
  const iv = rnd(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return b64(out);
}
async function open_(key, s, aad) {
  const u = unb64(s);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12), additionalData: aad }, key, u.slice(12)));
}
const AAD_DEK = enc.encode("passalis-vault-dek-v1");
const aadItem = (id) => enc.encode("passalis-vault-item|" + id);
async function wrapDek(code, rawDek) {
  const salt = rnd(16);
  return { salt: b64(salt), iter: ITER, wrapped: await seal(await kek(code, salt, ITER), rawDek, AAD_DEK) };
}
async function unwrapDek(code, m) {
  const raw = await open_(await kek(code, unb64(m.salt), m.iter), m.wrapped, AAD_DEK); // lève une erreur si le code est faux
  const k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { k, raw };
}

/* ---------- API ---------- */
async function api(path, opts = {}) {
  const r = await fetch("/api/vault" + path, { ...opts, headers: { ...P.authHeaders(), "Content-Type": "application/json", ...(opts.headers || {}) }, cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { P.setAuthExpired(); throw new Error("Session expirée : reconnecte-toi"); }
  if (!r.ok) throw new Error(j.error || "Erreur réseau");
  return j;
}
const loadCache = () => { try { cache = JSON.parse(localStorage.getItem(LS) || "null") || { items: {}, since: 0 }; } catch { cache = { items: {}, since: 0 }; } };
const saveCache = () => { try { localStorage.setItem(LS, JSON.stringify(cache)); } catch {} };

async function fetchMeta() {
  try { meta = (await api("/meta")).meta; cache.meta = meta; saveCache(); }
  catch (e) { meta = cache.meta || null; if (!meta) throw e; }
}
async function pull() {
  try {
    const j = await api(`/items?since=${cache.since || 0}`);
    for (const it of j.items) cache.items[it.id] = { blob: it.blob, updated: it.updated, created: it.created };
    for (const id of j.deleted || []) delete cache.items[id];
    cache.since = j.now - 5000; saveCache();
  } catch (e) { console.warn("Coffre hors ligne", e); }
  if (dek) await decryptAll();
}
async function decryptAll() {
  const next = new Map();
  for (const [id, c] of Object.entries(cache.items)) {
    try { next.set(id, { id, ...JSON.parse(dec.decode(await open_(dek.k, c.blob, aadItem(id)))), updated: c.updated }); }
    catch { next.set(id, { id, type: "note", title: "⚠️ Élément illisible", broken: true, updated: c.updated }); }
  }
  items = next; render();
}
async function putItem(it) {
  const id = it.id || rid();
  const { id: _i, updated: _u, broken: _b, ...data } = it;
  const blob = await seal(dek.k, enc.encode(JSON.stringify(data)), aadItem(id));
  const j = await api("/items/" + id, { method: "PUT", body: JSON.stringify({ blob }) });
  cache.items[id] = { blob, updated: j.updated }; saveCache();
  items.set(id, { ...data, id, updated: j.updated }); render();
  return id;
}
async function delItem(id) {
  await api("/items/" + id, { method: "DELETE" });
  delete cache.items[id]; saveCache(); items.delete(id); render();
}

/* ---------- Verrouillage ---------- */
function lock(msg) {
  dek = null; items = new Map(); cur = null;
  ["#dlgVaultItem", "#dlgVaultMenu"].forEach((s) => { const d = $(s); if (d?.open) d.close(); });
  clearTimeout(lockTimer); render();
  if (msg) P.toast(msg);
}
function touch() { if (!dek) return; clearTimeout(lockTimer); lockTimer = setTimeout(() => lock("Coffre verrouillé"), LOCK_MS); }

/* ---------- Mots de passe ---------- */
function generate(len = 20, sym = true) {
  const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", sym ? "!@#$%&*-_=+?" : ""].filter(Boolean);
  const all = sets.join("");
  const pick = (s) => { const r = new Uint32Array(1); let x; do crypto.getRandomValues(r), x = r[0]; while (x >= 4294967296 - (4294967296 % s.length)); return s[x % s.length]; };
  const out = sets.map(pick); // au moins un de chaque
  while (out.length < len) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join("");
}
function strength(pw) {
  if (!pw) return "";
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const bits = pw.length * Math.log2([0, 26, 52, 62, 90][kinds] || 26);
  return bits < 40 ? "🔴 faible" : bits < 70 ? "🟠 moyen" : "🟢 solide";
}
let clipTimer = 0;
async function copySecret(v) {
  if (!v) return;
  await P.copy(v);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(async () => { try { if ((await navigator.clipboard.readText()) === v) await navigator.clipboard.writeText(""); } catch { try { await navigator.clipboard.writeText(""); } catch {} } }, CLIP_MS);
}

/* ---------- Rendu ---------- */
const TYPES = { login: ["🔑", "Identifiant"], link: ["🔗", "Lien"], note: ["📝", "Note"], code: ["🔢", "Code"] };
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : "https://" + u).hostname.replace(/^www\./, ""); } catch { return u; } };
function render() {
  const pane = $('[data-pane="vault"]'); if (!pane || !P) return;
  const logged = !!P.getAuth();
  const show = (id) => ["#vLogin", "#vSetup", "#vLocked", "#vOpen"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
  if (!logged) return show("#vLogin");
  if (!meta) return show("#vSetup");
  if (!dek) return show("#vLocked");
  show("#vOpen");
  const q = query.toLowerCase();
  const list = [...items.values()].filter((x) => !q || [x.title, x.user, x.url, x.note].join(" ").toLowerCase().includes(q))
    .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (a.title || "").localeCompare(b.title || "", "fr"));
  $("#vEmpty").classList.toggle("hidden", list.length > 0);
  $("#vEmpty b").textContent = items.size ? "Aucun résultat" : "Coffre vide";
  $("#vList").innerHTML = list.map((x) => {
    const sub = x.type === "login" ? [x.user, x.url && host(x.url)].filter(Boolean).join(" · ") : x.type === "link" ? host(x.url || "") : x.type === "code" ? "••••••" : (x.note || "").split("\n")[0].slice(0, 60);
    const quick = x.type === "login" ? "pass" : x.type === "code" ? "code" : x.type === "link" ? "url" : "";
    return `<div class="item vitem" data-id="${x.id}"><span class="thumb emoji">${TYPES[x.type]?.[0] || "🔒"}</span>
      <div class="info"><div class="t">${x.fav ? "⭐ " : ""}${P.esc(x.title || "Sans titre")}</div><div class="s">${P.esc(sub || TYPES[x.type]?.[1] || "")}</div></div>
      ${quick ? `<button class="ghost mini vq" data-q="${quick}" title="Copier">📋</button>` : ""}</div>`;
  }).join("");
}

/* ---------- Fiche ---------- */
function setType(t) {
  $("#viType").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  $("#dlgVaultItem").dataset.type = t;
  $("#viPassLbl").textContent = t === "code" ? "Code" : "Mot de passe";
}
function openItem(x) {
  touch();
  cur = x || { type: "login" };
  setType(cur.type || "login");
  $("#viTitle").value = cur.title || ""; $("#viUser").value = cur.user || ""; $("#viPass").value = cur.pass || "";
  $("#viUrl").value = cur.url || ""; $("#viNote").value = cur.note || ""; $("#viFav").checked = !!cur.fav;
  $("#viPass").type = "password"; $("#viStrength").textContent = strength(cur.pass);
  $("#viDel").classList.toggle("hidden", !cur.id);
  $("#viHead").textContent = cur.id ? "Élément du coffre" : "Nouvel élément";
  $("#dlgVaultItem").showModal();
  setTimeout(() => !cur.id && $("#viTitle").focus(), 120);
}
async function saveItem() {
  const t = $("#dlgVaultItem").dataset.type;
  const x = { ...(cur || {}), type: t, title: $("#viTitle").value.trim(), fav: $("#viFav").checked, note: $("#viNote").value };
  x.user = t === "login" ? $("#viUser").value.trim() : "";
  x.pass = t === "login" || t === "code" ? $("#viPass").value : "";
  x.url = t === "login" || t === "link" ? $("#viUrl").value.trim() : "";
  if (!x.title && !x.url && !x.pass && !x.note) return P.toast("Rien à enregistrer");
  if (!x.title) x.title = x.url ? host(x.url) : x.user || TYPES[t][1];
  if (!x.created) x.created = Date.now();
  const b = $("#viSave"); b.disabled = true;
  try { await putItem(x); $("#dlgVaultItem").close(); P.toast("Enregistré dans le coffre 🔒"); }
  catch (e) { P.toast(e.message); } finally { b.disabled = false; }
}

/* ---------- Création / déverrouillage / changement de code ---------- */
async function setup() {
  const a = $("#vNewCode").value, b2 = $("#vNewCode2").value;
  if (a.length < 6) return P.toast("6 caractères minimum");
  if (a !== b2) return P.toast("Les deux codes ne correspondent pas");
  if (!$("#vAck").checked) return P.toast("Coche la case : sans le code, le coffre est irrécupérable");
  const btn = $("#vSetupBtn"); btn.disabled = true; btn.textContent = "Création…";
  try {
    const raw = rnd(32);
    const m = await wrapDek(a, raw);
    await api("/meta", { method: "PUT", body: JSON.stringify(m) });
    meta = { ...m, version: 1 }; cache = { items: {}, since: 0, meta }; saveCache();
    dek = { k: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]), raw };
    $("#vNewCode").value = $("#vNewCode2").value = "";
    touch(); render(); P.toast("Coffre créé 🔒");
  } catch (e) { P.toast(e.message); } finally { btn.disabled = false; btn.textContent = "Créer mon coffre"; }
}
async function unlock() {
  const code = $("#vCode").value; if (!code) return;
  const btn = $("#vUnlockBtn"); btn.disabled = true; btn.textContent = "…";
  try {
    if (!meta) await fetchMeta();
    try { dek = await unwrapDek(code, meta); }
    catch (e) { const old = meta.wrapped; await fetchMeta().catch(() => {}); if (meta.wrapped === old) throw e; dek = await unwrapDek(code, meta); } // code changé sur un autre appareil
    $("#vCode").value = ""; touch();
    await decryptAll(); pull();
  } catch (e) {
    dek = null; $("#vCode").value = ""; P.haptic?.([40, 60, 40]);
    P.toast(e.name === "OperationError" ? "Code incorrect" : e.message);
  } finally { btn.disabled = false; btn.textContent = "Déverrouiller"; }
}
async function changeCode() {
  const a = prompt("Nouveau code maître (6 caractères minimum)"); if (!a) return;
  if (a.length < 6) return P.toast("6 caractères minimum");
  if (prompt("Confirme le nouveau code") !== a) return P.toast("Les codes ne correspondent pas");
  try {
    const m = await wrapDek(a, dek.raw);
    await api("/meta", { method: "PUT", body: JSON.stringify({ ...m, replace: true }) });
    meta = { ...m, version: 1 }; cache.meta = meta; saveCache();
    P.toast("Code maître changé ✓");
  } catch (e) { P.toast(e.message); }
}

/* ---------- Sauvegarde chiffrée ---------- */
function exportVault() {
  const data = { app: "passalis-vault", v: 1, exported: new Date().toISOString(), meta: { salt: meta.salt, iter: meta.iter, wrapped: meta.wrapped },
    items: Object.entries(cache.items).map(([id, c]) => ({ id, blob: c.blob })) };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = `passalis-coffre-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  P.toast("Sauvegarde chiffrée téléchargée (illisible sans ton code)");
}
async function importVault(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== "passalis-vault" || !d.meta || !Array.isArray(d.items)) throw new Error("Fichier de sauvegarde invalide");
    const code = prompt("Code maître de cette sauvegarde"); if (!code) return;
    let k; try { k = await unwrapDek(code, d.meta); } catch { throw new Error("Code incorrect pour cette sauvegarde"); }
    if (!confirm(`Remplacer le coffre actuel par cette sauvegarde (${d.items.length} éléments) ?`)) return;
    await api("/meta", { method: "PUT", body: JSON.stringify({ ...d.meta, replace: true, reset: true }) });
    for (const it of d.items) await api("/items/" + it.id, { method: "PUT", body: JSON.stringify({ blob: it.blob }) });
    meta = { ...d.meta, version: 1 }; dek = k; cache = { items: {}, since: 0, meta }; saveCache();
    await pull(); touch(); P.toast("Coffre restauré ✓");
  } catch (e) { P.toast(e.message); }
}

/* ---------- Câblage ---------- */
function wire() {
  $("#vLoginBtn").onclick = () => P.openAccount();
  $("#vSetupBtn").onclick = setup;
  $("#vUnlockForm").onsubmit = (e) => { e.preventDefault(); unlock(); };
  $("#vLockBtn").onclick = () => lock();
  $("#vAdd").onclick = () => openItem();
  $("#vSearch").oninput = (e) => { query = e.target.value.trim(); touch(); render(); };
  $("#vList").onclick = (e) => {
    const row = e.target.closest(".vitem"); if (!row) return;
    const x = items.get(row.dataset.id); if (!x) return;
    touch();
    const q = e.target.closest(".vq");
    if (q) return copySecret(q.dataset.q === "url" ? x.url : x.pass);
    openItem(x);
  };
  $("#viType").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) setType(b.dataset.t); };
  $("#viEye").onclick = () => { const i = $("#viPass"); i.type = i.type === "password" ? "text" : "password"; touch(); };
  $("#viGen").onclick = () => { const i = $("#viPass"); i.value = generate(20, true); i.type = "text"; $("#viStrength").textContent = strength(i.value); touch(); };
  $("#viPass").oninput = (e) => { $("#viStrength").textContent = strength(e.target.value); touch(); };
  $("#viCopyUser").onclick = () => copySecret($("#viUser").value);
  $("#viCopyPass").onclick = () => copySecret($("#viPass").value);
  $("#viOpenUrl").onclick = () => { const u = $("#viUrl").value.trim(); if (u) window.open(/^https?:/.test(u) ? u : "https://" + u, "_blank", "noopener,noreferrer"); };
  $("#viSave").onclick = saveItem;
  $("#viDel").onclick = async () => { if (cur?.id && confirm("Supprimer définitivement cet élément du coffre ?")) { try { await delItem(cur.id); $("#dlgVaultItem").close(); P.toast("Supprimé"); } catch (e) { P.toast(e.message); } } };
  $("#vMenuBtn").onclick = () => $("#dlgVaultMenu").showModal();
  $("#vmChange").onclick = () => { $("#dlgVaultMenu").close(); changeCode(); };
  $("#vmExport").onclick = () => { $("#dlgVaultMenu").close(); exportVault(); };
  $("#vmImport").onclick = () => $("#vImportFile").click();
  $("#vImportFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; $("#dlgVaultMenu").close(); if (f) importVault(f); };
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => { if ($('[data-pane="vault"]:not(.hidden)')) touch(); }, { passive: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (dek && hiddenAt && Date.now() - hiddenAt > 30000) lock("Coffre verrouillé");
  });
  window.addEventListener("passalis:tab", async (e) => {
    if (e.detail !== "vault") return;
    if (P.getAuth()) { try { await fetchMeta(); } catch {} if (dek) pull(); }
    render(); if (meta && !dek) setTimeout(() => $("#vCode").focus(), 150);
  });
}

let inited = false;
function init() { if (inited || !window.__passalis) return; inited = true; P = window.__passalis; loadCache(); meta = cache.meta || null; wire(); render(); }
function onAuth() { if (!P) return; lock(); if (!P.getAuth()) { meta = null; cache = { items: {}, since: 0 }; try { localStorage.removeItem(LS); } catch {} } else { cache = { items: {}, since: 0 }; meta = null; fetchMeta().then(render).catch(() => {}); } render(); }
window.PassalisVault = { init, onAuth, lock };
init();
})();
