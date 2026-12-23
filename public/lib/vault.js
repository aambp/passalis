/* Passalis — Coffre-fort chiffré de bout en bout.
 * Code maître → PBKDF2-SHA256 (600 000) → KEK → DEK (AES-GCM 256) → éléments du coffre perso.
 * Coffres partagés : clé propre à chaque coffre, chiffrée pour chaque membre avec sa clé publique RSA-OAEP ;
 * la clé privée est chiffrée par la DEK. Face ID / empreinte : passkey avec extension PRF, qui chiffre la DEK
 * localement sur l'appareil. Pièces jointes : chiffrées avec une clé propre à l'élément. Le serveur ne voit rien en clair. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const enc = new TextEncoder(), dec = new TextDecoder();
const ITER = 600000, LOCK_MS = 120000, CLIP_MS = 30000, LS = "ps-vault", BIO = "ps-vault-bio";
const b64 = (u8) => { u8 = new Uint8Array(u8); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const rid = () => [...rnd(16)].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
const aesKey = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

let P = null, meta = null, dek = null, priv = null, spaces = [], items = new Map(), cache = { items: {}, since: 0 };
let lockTimer = 0, hiddenAt = 0, cur = null, query = "", view = "all", pendingFiles = [];

/* ================= Crypto ================= */
async function kek(code, salt, iter) {
  const base = await crypto.subtle.importKey("raw", enc.encode(code.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function sealBytes(key, bytes, aad) {
  const iv = rnd(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
const seal = async (key, bytes, aad) => b64(await sealBytes(key, bytes, aad));
async function openBytes(key, u, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12), additionalData: aad }, key, u.slice(12)));
}
const open_ = (key, s, aad) => openBytes(key, unb64(s), aad);
const AAD_DEK = enc.encode("passalis-vault-dek-v1"), AAD_PRIV = enc.encode("passalis-vault-priv-v1"), AAD_BIO = enc.encode("passalis-vault-bio-v1");
const aadItem = (id) => enc.encode("passalis-vault-item|" + id);
const aadFile = (fid) => enc.encode("passalis-vault-file|" + fid);
async function wrapDek(code, rawDek) {
  const salt = rnd(16);
  return { salt: b64(salt), iter: ITER, wrapped: await seal(await kek(code, salt, ITER), rawDek, AAD_DEK) };
}
async function unwrapDek(code, m) {
  const raw = await open_(await kek(code, unb64(m.salt), m.iter), m.wrapped, AAD_DEK); // erreur si code faux
  return { k: await aesKey(raw), raw };
}
async function newKeyPair(dekKey) {
  const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const pub = b64(await crypto.subtle.exportKey("spki", kp.publicKey));
  const privS = await seal(dekKey, new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey)), AAD_PRIV);
  return { pub, priv: privS, privKey: kp.privateKey };
}
async function wrapFor(pubB64, raw) {
  const pk = await crypto.subtle.importKey("spki", unb64(pubB64), RSA, false, ["encrypt"]);
  return b64(await crypto.subtle.encrypt(RSA, pk, raw));
}

/* ================= API & cache ================= */
async function api(path, opts = {}) {
  const r = await fetch("/api/vault" + path, { ...opts, headers: { ...P.authHeaders(), ...(opts.raw ? {} : { "Content-Type": "application/json" }), ...(opts.headers || {}) }, cache: "no-store" });
  if (opts.bin && r.ok) return new Uint8Array(await r.arrayBuffer());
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
async function loadSpaces() {
  let list = cache.spaces || [];
  try { list = (await api("/spaces")).spaces; cache.spaces = list; saveCache(); } catch {}
  const out = [];
  for (const s of list) {
    try { const raw = new Uint8Array(await crypto.subtle.decrypt(RSA, priv, unb64(s.wrapped))); out.push({ ...s, key: await aesKey(raw), raw }); }
    catch { /* clé illisible : coffre ignoré */ }
  }
  spaces = out;
  if (view !== "all" && view !== "perso" && view !== "weak" && !spaces.some((s) => s.id === view)) view = "all";
}
async function pull() {
  try {
    const j = await api(`/items?since=${cache.since || 0}`);
    for (const it of j.items) cache.items[it.id] = { blob: it.blob, space: it.space || null, updated: it.updated };
    for (const id of j.deleted || []) delete cache.items[id];
    const ok = new Set(j.spaces || []); // retiré d'un coffre partagé : on oublie ses éléments
    for (const [id, c] of Object.entries(cache.items)) if (c.space && !ok.has(c.space)) delete cache.items[id];
    cache.since = j.now - 5000; saveCache();
  } catch (e) { console.warn("Coffre hors ligne", e); }
  if (dek) await decryptAll();
}
const keyFor = (space) => (space ? spaces.find((s) => s.id === space)?.key : dek?.k);
async function decryptAll() {
  const next = new Map();
  for (const [id, c] of Object.entries(cache.items)) {
    const k = keyFor(c.space); if (!k) continue;
    try { next.set(id, { ...JSON.parse(dec.decode(await open_(k, c.blob, aadItem(id)))), id, space: c.space, updated: c.updated }); }
    catch { next.set(id, { id, space: c.space, type: "note", title: "⚠️ Élément illisible", broken: true, updated: c.updated }); }
  }
  items = next; render();
}
async function putItem(it) {
  const id = it.id || rid(), space = it.space || null;
  const { id: _i, updated: _u, broken: _b, space: _s, _new: _n, ...data } = it;
  const blob = await seal(keyFor(space), enc.encode(JSON.stringify(data)), aadItem(id));
  const j = await api("/items/" + id, { method: "PUT", body: JSON.stringify({ blob, space, files: (data.files || []).map((f) => f.fid) }) });
  cache.items[id] = { blob, space, updated: j.updated }; saveCache();
  items.set(id, { ...data, id, space, updated: j.updated }); render();
  return id;
}
async function delItem(x) {
  for (const f of x.files || []) await api("/files/" + f.fid, { method: "DELETE" }).catch(() => {});
  await api("/items/" + x.id, { method: "DELETE" });
  delete cache.items[x.id]; saveCache(); items.delete(x.id); render();
}

/* ================= Ouverture / verrouillage ================= */
async function afterUnlock(d) {
  dek = d;
  if (meta.priv) {
    try { priv = await crypto.subtle.importKey("pkcs8", await open_(dek.k, meta.priv, AAD_PRIV), RSA, false, ["decrypt"]); } catch { priv = null; }
  }
  if (!meta.pub) { // 1er déverrouillage depuis l'ajout du partage : on crée la paire de clés
    try { const kp = await newKeyPair(dek.k); await api("/keys", { method: "PUT", body: JSON.stringify({ pub: kp.pub, priv: kp.priv }) }); priv = kp.privKey; meta.pub = kp.pub; meta.priv = kp.priv; cache.meta = meta; saveCache(); } catch {}
  }
  if (priv) await loadSpaces();
  touch(); await decryptAll(); pull();
}
function lock(msg) {
  dek = null; priv = null; spaces = []; items = new Map(); cur = null;
  ["#dlgVaultItem", "#dlgVaultMenu", "#dlgVaultSpace"].forEach((s) => { const d = $(s); if (d?.open) d.close(); });
  clearTimeout(lockTimer); render();
  if (msg) P.toast(msg);
}
function touch() { if (!dek) return; clearTimeout(lockTimer); lockTimer = setTimeout(() => lock("Coffre verrouillé"), LOCK_MS); }

async function setup() {
  const a = $("#vNewCode").value, b2 = $("#vNewCode2").value;
  if (a.length < 6) return P.toast("6 caractères minimum");
  if (a !== b2) return P.toast("Les deux codes ne correspondent pas");
  if (!$("#vAck").checked) return P.toast("Coche la case : sans le code, le coffre est irrécupérable");
  const btn = $("#vSetupBtn"); btn.disabled = true; btn.textContent = "Création…";
  try {
    const raw = rnd(32), k = await aesKey(raw);
    const m = await wrapDek(a, raw);
    const kp = await newKeyPair(k);
    await api("/meta", { method: "PUT", body: JSON.stringify({ ...m, pub: kp.pub, priv: kp.priv }) });
    meta = { ...m, pub: kp.pub, priv: kp.priv, version: 1 }; cache = { items: {}, since: 0, meta }; saveCache();
    $("#vNewCode").value = $("#vNewCode2").value = "";
    await afterUnlock({ k, raw });
    P.toast("Coffre créé 🔒");
    if (bioSupported()) setTimeout(() => { if (confirm("Activer Face ID / l'empreinte pour ouvrir le coffre sur cet appareil ?")) enableBio(); }, 400);
  } catch (e) { P.toast(e.message); } finally { btn.disabled = false; btn.textContent = "Créer mon coffre"; }
}
async function unlock() {
  const code = $("#vCode").value; if (!code) return;
  const btn = $("#vUnlockBtn"); btn.disabled = true; btn.textContent = "…";
  try {
    if (!meta) await fetchMeta();
    let d;
    try { d = await unwrapDek(code, meta); }
    catch (e) { const old = meta.wrapped; await fetchMeta().catch(() => {}); if (meta.wrapped === old) throw e; d = await unwrapDek(code, meta); } // code changé ailleurs
    $("#vCode").value = "";
    await afterUnlock(d);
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
    meta = { ...meta, ...m }; cache.meta = meta; saveCache();
    P.toast("Code maître changé ✓ (Face ID reste actif)");
  } catch (e) { P.toast(e.message); }
}

/* ================= Face ID / empreinte (passkey + PRF) ================= */
const bioSupported = () => !!window.PublicKeyCredential && !window.Capacitor?.isNativePlatform?.(); // WebView Android : pas de passkeys
const bioInfo = () => { try { const b = JSON.parse(localStorage.getItem(BIO) || "null"); return b && b.uid === P.getAuth()?.user?.id ? b : null; } catch { return null; } };
async function prfGet(cid, salt) {
  const a = await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, allowCredentials: [{ type: "public-key", id: unb64(cid) }],
    userVerification: "required", timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
  const r = a.getClientExtensionResults()?.prf?.results?.first;
  if (!r) throw new Error("Cet appareil ne permet pas encore Face ID pour le coffre (iOS 18 / Android récent requis)");
  return new Uint8Array(r);
}
async function enableBio() {
  if (!dek) return;
  try {
    const salt = rnd(32), u = P.getAuth().user;
    const c = await navigator.credentials.create({ publicKey: {
      rp: { name: "Passalis", id: location.hostname }, user: { id: rnd(16), name: u.email, displayName: "Coffre Passalis" },
      challenge: rnd(32), pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" }, timeout: 60000,
      extensions: { prf: { eval: { first: salt } } } } });
    const ext = c.getClientExtensionResults()?.prf;
    if (ext && ext.enabled === false) throw new Error("Cet appareil ne permet pas encore Face ID pour le coffre");
    const cid = b64(c.rawId);
    const out = ext?.results?.first ? new Uint8Array(ext.results.first) : await prfGet(cid, salt);
    const wrapped = await seal(await aesKey(out.slice(0, 32)), dek.raw, AAD_BIO);
    localStorage.setItem(BIO, JSON.stringify({ uid: u.id, cid, salt: b64(salt), wrapped }));
    P.toast("Face ID / empreinte activé pour le coffre ✓"); render();
  } catch (e) { if (e.name !== "NotAllowedError") P.toast(e.message || "Activation impossible"); }
}
async function unlockBio() {
  const b = bioInfo(); if (!b) return;
  try {
    if (!meta) await fetchMeta();
    const out = await prfGet(b.cid, unb64(b.salt));
    const raw = await open_(await aesKey(out.slice(0, 32)), b.wrapped, AAD_BIO);
    await afterUnlock({ k: await aesKey(raw), raw });
  } catch (e) {
    if (e.name === "OperationError") { localStorage.removeItem(BIO); P.toast("Face ID n'est plus valable (coffre restauré ?) : utilise ton code puis réactive-le"); render(); }
    else if (e.name !== "NotAllowedError") P.toast(e.message);
  }
}
function disableBio() { localStorage.removeItem(BIO); P.toast("Face ID désactivé sur cet appareil"); render(); }

/* ================= Mots de passe & 2FA ================= */
function generate(len = 20, sym = true) {
  const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", sym ? "!@#$%&*-_=+?" : ""].filter(Boolean);
  const all = sets.join("");
  const pick = (s) => { const r = new Uint32Array(1); let x; do { crypto.getRandomValues(r); x = r[0]; } while (x >= 4294967296 - (4294967296 % s.length)); return s[x % s.length]; };
  const out = sets.map(pick);
  while (out.length < len) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join("");
}
const bits = (pw) => pw.length * Math.log2([26, 26, 52, 62, 90][[/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length]);
const strength = (pw) => (!pw ? "" : bits(pw) < 45 ? "🔴 faible" : bits(pw) < 70 ? "🟠 moyen" : "🟢 solide");
function parseOtp(s) {
  s = (s || "").trim(); if (!s) return null;
  let secret = s, digits = 6, period = 30, algo = "SHA-1";
  if (/^otpauth:/i.test(s)) { try { const u = new URL(s); secret = u.searchParams.get("secret") || ""; digits = +u.searchParams.get("digits") || 6; period = +u.searchParams.get("period") || 30; algo = { SHA256: "SHA-256", SHA512: "SHA-512" }[(u.searchParams.get("algorithm") || "").toUpperCase()] || "SHA-1"; } catch { return null; } }
  secret = secret.replace(/[\s=-]/g, "").toUpperCase();
  if (!/^[A-Z2-7]{8,}$/.test(secret)) return null;
  return { secret, digits, period, algo };
}
function b32(s) { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let n = 0, val = 0; const out = []; for (const c of s) { val = ((val << 5) | A.indexOf(c)) & 0xffff; n += 5; if (n >= 8) { out.push((val >>> (n - 8)) & 255); n -= 8; } } return new Uint8Array(out); }
async function totp(o) {
  const ctr = Math.floor(Date.now() / 1000 / o.period), msg = new Uint8Array(8), dv = new DataView(msg.buffer);
  dv.setUint32(0, Math.floor(ctr / 2 ** 32)); dv.setUint32(4, ctr >>> 0);
  const k = await crypto.subtle.importKey("raw", b32(o.secret), { name: "HMAC", hash: o.algo }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg)), off = h[h.length - 1] & 15;
  const n = (((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]) % 10 ** o.digits;
  return { code: String(n).padStart(o.digits, "0"), left: o.period - (Math.floor(Date.now() / 1000) % o.period) };
}
let clipTimer = 0;
async function copySecret(v) {
  if (!v) return;
  await P.copy(v);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(async () => { try { if ((await navigator.clipboard.readText()) === v) await navigator.clipboard.writeText(""); } catch { try { await navigator.clipboard.writeText(""); } catch {} } }, CLIP_MS);
}

/* ================= Rendu ================= */
const TYPES = { login: ["🔑", "Identifiant"], link: ["🔗", "Lien"], note: ["📝", "Note"], code: ["🔢", "Code"] };
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : "https://" + u).hostname.replace(/^www\./, ""); } catch { return u; } };
const spaceName = (id) => (id ? spaces.find((s) => s.id === id)?.name || "Partagé" : "Perso");
function risks() {
  const count = new Map(), out = new Map();
  for (const x of items.values()) if (x.type === "login" && x.pass) count.set(x.pass, (count.get(x.pass) || 0) + 1);
  for (const x of items.values()) {
    if (x.type !== "login" || !x.pass) continue;
    const r = []; if (count.get(x.pass) > 1) r.push("réutilisé"); if (bits(x.pass) < 45) r.push("faible");
    if (r.length) out.set(x.id, r);
  }
  return out;
}
function render() {
  const pane = $('[data-pane="vault"]'); if (!pane || !P) return;
  const logged = !!P.getAuth();
  const show = (id) => ["#vLogin", "#vSetup", "#vLocked", "#vOpen"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
  $("#vmBio").textContent = bioInfo() ? "👤 Désactiver Face ID / empreinte sur cet appareil" : "👤 Activer Face ID / empreinte sur cet appareil";
  $("#vmBio").classList.toggle("hidden", !bioSupported());
  if (!logged) return show("#vLogin");
  if (!meta) return show("#vSetup");
  if (!dek) { $("#vBioBtn").classList.toggle("hidden", !bioInfo()); return show("#vLocked"); }
  show("#vOpen");
  const rk = risks();
  const chips = [["all", "Tout"], ["perso", "👤 Perso"], ...spaces.map((s) => [s.id, "👪 " + s.name]), ...(rk.size ? [["weak", `⚠️ À sécuriser ${rk.size}`]] : [])];
  $("#vSpaces").innerHTML = chips.map(([k, l]) => `<button type="button" data-v="${k}" class="${view === k ? "on" : ""}">${P.esc(l)}</button>`).join("")
    + `<button type="button" data-v="+" title="Créer un coffre partagé">＋ Partager</button>`;
  const sp = spaces.find((s) => s.id === view);
  $("#vSpaceBar").classList.toggle("hidden", !sp);
  if (sp) $("#vSpaceInfo").textContent = `Partagé avec ${sp.members.map((m) => m.name || m.email.split("@")[0]).join(", ")}`;
  const q = query.toLowerCase();
  const list = [...items.values()].filter((x) =>
    (view === "all" || (view === "perso" ? !x.space : view === "weak" ? rk.has(x.id) : x.space === view)) &&
    (!q || [x.title, x.user, x.url, x.note].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (a.title || "").localeCompare(b.title || "", "fr"));
  $("#vEmpty").classList.toggle("hidden", list.length > 0);
  $("#vEmpty b").textContent = items.size ? "Aucun résultat" : "Coffre vide";
  $("#vList").innerHTML = list.map((x) => {
    const sub = x.type === "login" ? [x.user, x.url && host(x.url)].filter(Boolean).join(" · ") : x.type === "link" ? host(x.url || "") : x.type === "code" ? "••••••" : (x.note || "").split("\n")[0].slice(0, 60);
    const tags = [x.space && view === "all" ? `<span class="vtag">👪 ${P.esc(spaceName(x.space))}</span>` : "", x.otp ? `<span class="vtag">2FA</span>` : "", x.files?.length ? `<span class="vtag">📎 ${x.files.length}</span>` : "",
      ...(rk.get(x.id) || []).map((r) => `<span class="vtag warn">⚠️ ${r}</span>`)].join("");
    const quick = x.type === "login" ? "pass" : x.type === "code" ? "code" : x.type === "link" ? "url" : "";
    return `<div class="item vitem" data-id="${x.id}"><span class="thumb emoji">${TYPES[x.type]?.[0] || "🔒"}</span>
      <div class="info"><div class="t">${x.fav ? "⭐ " : ""}${P.esc(x.title || "Sans titre")}</div><div class="s">${P.esc(sub || TYPES[x.type]?.[1] || "")}</div>${tags ? `<div class="tagline">${tags}</div>` : ""}</div>
      ${x.otp ? `<button class="ghost mini vq" data-q="otp" title="Copier le code 2FA">⏱️</button>` : ""}${quick ? `<button class="ghost mini vq" data-q="${quick}" title="Copier">📋</button>` : ""}</div>`;
  }).join("");
}

/* ================= Fiche ================= */
let otpTimer = 0;
function setType(t) {
  $("#viType").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  $("#dlgVaultItem").dataset.type = t;
  $("#viPassLbl").textContent = t === "code" ? "Code" : "Mot de passe";
}
async function tickOtp() {
  clearTimeout(otpTimer);
  const o = parseOtp($("#viOtp").value);
  $("#viOtpLive").classList.toggle("hidden", !o);
  if (!o || !$("#dlgVaultItem").open) return;
  const t = await totp(o);
  $("#viOtpCode").textContent = t.code.replace(/(\d{3})(?=\d)/g, "$1 ");
  $("#viOtpLeft").textContent = t.left + " s";
  otpTimer = setTimeout(tickOtp, 1000);
}
function renderFiles() {
  const files = cur.files || [];
  $("#viFiles").innerHTML = files.map((f, i) => `<div class="vfile"><button type="button" class="text-btn" data-open="${i}">${f.type?.startsWith("image/") ? "🖼️" : "📄"} ${P.esc(f.name)}</button><small class="muted">${Math.max(1, Math.round(f.size / 1024))} Ko</small><button type="button" class="text-btn danger" data-rm="${i}">✕</button></div>`).join("");
}
function openItem(x) {
  touch();
  cur = x ? { ...x, files: [...(x.files || [])] } : { type: "login", id: rid(), _new: true, space: spaces.some((s) => s.id === view) ? view : null };
  pendingFiles = [];
  setType(cur.type || "login");
  $("#viTitle").value = cur.title || ""; $("#viUser").value = cur.user || ""; $("#viPass").value = cur.pass || "";
  $("#viUrl").value = cur.url || ""; $("#viNote").value = cur.note || ""; $("#viFav").checked = !!cur.fav; $("#viOtp").value = cur.otp || "";
  $("#viPass").type = "password"; $("#viStrength").textContent = strength(cur.pass || "");
  $("#viDel").classList.toggle("hidden", !!cur._new);
  $("#viHead").textContent = cur._new ? "Nouvel élément" : "Élément du coffre";
  $("#viSpaceRow").classList.toggle("hidden", !spaces.length);
  $("#viSpace").innerHTML = [`<option value="">👤 Coffre perso</option>`, ...spaces.map((s) => `<option value="${s.id}">👪 ${P.esc(s.name)}</option>`)].join("");
  $("#viSpace").value = cur.space || "";
  $("#viOtpWrap").open = !!cur.otp;
  renderFiles();
  $("#dlgVaultItem").showModal(); tickOtp();
  setTimeout(() => cur?._new && $("#viTitle").focus(), 120);
}
async function saveItem() {
  const t = $("#dlgVaultItem").dataset.type;
  const x = { ...cur, type: t, title: $("#viTitle").value.trim(), fav: $("#viFav").checked, note: $("#viNote").value };
  x.user = t === "login" ? $("#viUser").value.trim() : "";
  x.pass = t === "login" || t === "code" ? $("#viPass").value : "";
  x.url = t === "login" || t === "link" ? $("#viUrl").value.trim() : "";
  x.otp = t === "login" ? $("#viOtp").value.trim() : "";
  if (x.otp && !parseOtp(x.otp)) return P.toast("Clé 2FA invalide (clé secrète ou lien otpauth://)");
  x.space = $("#viSpace").value || null;
  if (!x.title && !x.url && !x.pass && !x.note && !x.files?.length) return P.toast("Rien à enregistrer");
  if (!x.title) x.title = x.url ? host(x.url) : x.user || TYPES[t][1];
  if (!x.created) x.created = Date.now();
  const b = $("#viSave"); b.disabled = true;
  try { await putItem(x); pendingFiles = []; $("#dlgVaultItem").close(); P.toast("Enregistré dans le coffre 🔒"); }
  catch (e) { P.toast(e.message); } finally { b.disabled = false; }
}

/* ---------- Pièces jointes ---------- */
async function shrinkImage(file) {
  if (!file.type.startsWith("image/") || (file.size < 900e3 && /jpe?g|webp/.test(file.type))) return file;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.72, 0.6]) { const b = await new Promise((r) => c.toBlob(r, "image/jpeg", q)); if (b && b.size < 1.55e6) return new File([b], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }); }
  throw new Error("Image trop lourde");
}
async function attach(file) {
  touch();
  try {
    const f = await shrinkImage(file);
    if (f.size > 1.6e6) throw new Error("Fichier trop lourd (1,6 Mo max) : envoie une photo ou un PDF plus léger");
    cur.fk ||= b64(rnd(32));
    const fid = rid();
    const body = await sealBytes(await aesKey(unb64(cur.fk)), new Uint8Array(await f.arrayBuffer()), aadFile(fid));
    const space = $("#viSpace").value;
    await api(`/files/${fid}${space ? "?space=" + space : ""}`, { method: "PUT", body, raw: true, headers: { "Content-Type": "application/octet-stream" } });
    (cur.files ||= []).push({ fid, name: f.name.slice(0, 120), type: f.type, size: f.size });
    pendingFiles.push(fid); renderFiles();
  } catch (e) { P.toast(e.message); }
}
async function openFile(f) {
  touch();
  try {
    const data = await api("/files/" + f.fid, { bin: true });
    const plain = await openBytes(await aesKey(unb64(cur.fk)), data, aadFile(f.fid));
    const url = URL.createObjectURL(new Blob([plain], { type: f.type || "application/octet-stream" }));
    if (f.type?.startsWith("image/")) { $("#viPreview").src = url; $("#viPreview").classList.remove("hidden"); }
    else { const a = document.createElement("a"); a.href = url; a.download = f.name; a.target = "_blank"; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch { P.toast("Impossible d'ouvrir ce fichier"); }
}

/* ================= Coffres partagés ================= */
async function createSpace() {
  const name = prompt("Nom du coffre partagé (ex. Famille)", "Famille"); if (!name?.trim()) return;
  if (!priv || !meta.pub) return P.toast("Clés de partage indisponibles : verrouille puis rouvre le coffre");
  try {
    const raw = rnd(32);
    const { id } = await api("/spaces", { method: "POST", body: JSON.stringify({ name: name.trim(), wrapped: await wrapFor(meta.pub, raw) }) });
    await loadSpaces(); view = id; render(); openSpace();
    P.toast("Coffre partagé créé : ajoute un membre");
  } catch (e) { P.toast(e.message); }
}
function openSpace() {
  const sp = spaces.find((s) => s.id === view); if (!sp) return;
  const me = P.getAuth().user.id, owner = sp.owner === me;
  $("#vsName").textContent = "👪 " + sp.name;
  $("#vsMembers").innerHTML = sp.members.map((m) => `<div class="trow"><span>${m.id === sp.owner ? "👑" : "👤"} ${P.esc(m.name || m.email)}<br><small class="muted">${P.esc(m.email)}</small></span>${owner && m.id !== sp.owner ? `<button class="text-btn danger" data-rmm="${m.id}">Retirer</button>` : ""}</div>`).join("");
  $("#vsAddRow").classList.toggle("hidden", !owner);
  $("#vsRename").classList.toggle("hidden", !owner);
  $("#vsDelete").textContent = owner ? "Supprimer ce coffre partagé" : "Quitter ce coffre partagé";
  if (!$("#dlgVaultSpace").open) $("#dlgVaultSpace").showModal();
}
async function addMember() {
  const sp = spaces.find((s) => s.id === view); const email = $("#vsEmail").value.trim();
  if (!sp || !email) return;
  try {
    const u = await api("/pubkey?email=" + encodeURIComponent(email));
    if (!confirm(`Partager « ${sp.name} » avec ${u.name || u.email} ? Cette personne pourra lire et modifier tout son contenu.`)) return;
    await api(`/spaces/${sp.id}/members`, { method: "POST", body: JSON.stringify({ user: u.user, wrapped: await wrapFor(u.pub, sp.raw) }) });
    $("#vsEmail").value = ""; await loadSpaces(); render(); openSpace(); P.toast("Membre ajouté ✓");
  } catch (e) { P.toast(e.message); }
}
async function removeMember(uid) {
  const sp = spaces.find((s) => s.id === view);
  if (!sp || !confirm("Retirer ce membre ? Il ne verra plus ce coffre. (Pense à changer les mots de passe qu'il connaissait.)")) return;
  try { await api(`/spaces/${sp.id}/members/${uid}`, { method: "DELETE" }); await loadSpaces(); render(); openSpace(); } catch (e) { P.toast(e.message); }
}
async function deleteSpace() {
  const sp = spaces.find((s) => s.id === view); if (!sp) return;
  const me = P.getAuth().user.id, owner = sp.owner === me;
  if (!confirm(owner ? `Supprimer « ${sp.name} » et tout son contenu pour tous les membres ?` : `Quitter « ${sp.name} » ?`)) return;
  try {
    await api(owner ? `/spaces/${sp.id}` : `/spaces/${sp.id}/members/${me}`, { method: "DELETE" });
    for (const [id, c] of Object.entries(cache.items)) if (c.space === sp.id) delete cache.items[id];
    saveCache(); $("#dlgVaultSpace").close(); view = "all"; await loadSpaces(); await decryptAll();
  } catch (e) { P.toast(e.message); }
}
async function renameSpace() {
  const sp = spaces.find((s) => s.id === view); if (!sp) return;
  const name = prompt("Nouveau nom", sp.name); if (!name?.trim()) return;
  try { await api(`/spaces/${sp.id}`, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) }); await loadSpaces(); render(); openSpace(); } catch (e) { P.toast(e.message); }
}

/* ================= Import CSV (iCloud, Chrome, Bitwarden, Firefox…) ================= */
function parseCSV(t) {
  t = t.replace(/^\uFEFF/, "");
  const first = t.split(/\r?\n/, 1)[0], sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
async function importCSV(file) {
  touch();
  try {
    const rows = parseCSV(await file.text()); if (rows.length < 2) throw new Error("Fichier vide ou illisible");
    const h = rows[0].map((x) => x.trim().toLowerCase());
    const col = (...names) => { for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; } return -1; };
    const C = { title: col("title", "name", "nom", "titre"), url: col("url", "login_uri", "website", "web site", "site"), user: col("username", "login_username", "login", "user name", "email", "e-mail", "identifiant"),
      pass: col("password", "login_password", "mot de passe"), note: col("notes", "note", "extra", "comments"), otp: col("otpauth", "login_totp", "totp", "otp", "one-time password") };
    if (C.pass < 0 && C.url < 0) throw new Error("Colonnes non reconnues : exporte en CSV depuis iCloud, Chrome, Bitwarden ou Firefox");
    const space = spaces.some((s) => s.id === view) ? view : null;
    const seen = new Set([...items.values()].map((x) => [x.title, x.user, x.url].join("|").toLowerCase()));
    const get = (r, i) => (i >= 0 ? (r[i] || "").trim() : "");
    if (!confirm(`Importer ${rows.length - 1} éléments dans le coffre ${spaceName(space)} ?`)) return;
    let n = 0, skip = 0;
    for (const r of rows.slice(1)) {
      const x = { type: "login", title: get(r, C.title), url: get(r, C.url), user: get(r, C.user), pass: get(r, C.pass), note: get(r, C.note), otp: get(r, C.otp), space, created: Date.now() };
      if (!x.pass && !x.url && !x.note) { skip++; continue; }
      if (!x.pass && !x.user) x.type = x.url ? "link" : "note";
      if (x.otp && !parseOtp(x.otp)) x.otp = "";
      if (!x.title) x.title = x.url ? host(x.url) : x.user || "Importé";
      const key = [x.title, x.user, x.url].join("|").toLowerCase();
      if (seen.has(key)) { skip++; continue; }
      seen.add(key); await putItem(x); n++; touch();
      if (n % 25 === 0) P.toast(`${n} importés…`);
    }
    P.toast(`${n} élément${n > 1 ? "s" : ""} importé${n > 1 ? "s" : ""}${skip ? `, ${skip} ignoré${skip > 1 ? "s" : ""} (doublons ou vides)` : ""} ✓ Supprime le fichier CSV : il est en clair.`);
  } catch (e) { P.toast(e.message); }
}

/* ================= Sauvegarde chiffrée ================= */
function exportVault() {
  const data = { app: "passalis-vault", v: 2, exported: new Date().toISOString(), meta: { salt: meta.salt, iter: meta.iter, wrapped: meta.wrapped, pub: meta.pub, priv: meta.priv },
    items: Object.entries(cache.items).filter(([, c]) => !c.space).map(([id, c]) => ({ id, blob: c.blob })) };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = `passalis-coffre-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  P.toast("Sauvegarde chiffrée du coffre perso téléchargée (sans les pièces jointes)");
}
async function importBackup(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== "passalis-vault" || !d.meta || !Array.isArray(d.items)) throw new Error("Fichier de sauvegarde invalide");
    const code = prompt("Code maître de cette sauvegarde"); if (!code) return;
    let k; try { k = await unwrapDek(code, d.meta); } catch { throw new Error("Code incorrect pour cette sauvegarde"); }
    if (!confirm(`Remplacer le coffre perso par cette sauvegarde (${d.items.length} éléments) ?`)) return;
    await api("/meta", { method: "PUT", body: JSON.stringify({ ...d.meta, replace: true, reset: true }) });
    for (const it of d.items) await api("/items/" + it.id, { method: "PUT", body: JSON.stringify({ blob: it.blob }) });
    meta = { ...d.meta, version: 1 }; cache = { items: {}, since: 0, meta }; saveCache(); localStorage.removeItem(BIO);
    await afterUnlock(k); P.toast("Coffre restauré ✓");
  } catch (e) { P.toast(e.message); }
}

/* ================= Depuis « Enregistrés » ================= */
async function fromSave(s) {
  if (!dek) { P.setTab("vault"); P.toast("Ouvre ton coffre, puis touche à nouveau « Au coffre »"); return false; }
  await putItem({ type: s.url ? "link" : "note", title: s.title || "", url: s.url || "", note: [s.note, s.text].filter(Boolean).join("\n\n"), created: Date.now() });
  P.toast("Mis au coffre 🔒"); return true;
}

/* ================= Câblage ================= */
function wire() {
  $("#vLoginBtn").onclick = () => P.openAccount();
  $("#vSetupBtn").onclick = setup;
  $("#vUnlockForm").onsubmit = (e) => { e.preventDefault(); unlock(); };
  $("#vBioBtn").onclick = unlockBio;
  $("#vLockBtn").onclick = () => lock();
  $("#vAdd").onclick = () => openItem();
  $("#vSearch").oninput = (e) => { query = e.target.value.trim(); touch(); render(); };
  $("#vSpaces").onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; touch(); if (b.dataset.v === "+") return createSpace(); view = b.dataset.v; render(); };
  $("#vSpaceManage").onclick = openSpace;
  $("#vsAdd").onclick = addMember;
  $("#vsDelete").onclick = deleteSpace;
  $("#vsRename").onclick = renameSpace;
  $("#vsMembers").onclick = (e) => { const b = e.target.closest("[data-rmm]"); if (b) removeMember(b.dataset.rmm); };
  $("#vList").onclick = async (e) => {
    const row = e.target.closest(".vitem"); if (!row) return;
    const x = items.get(row.dataset.id); if (!x) return;
    touch();
    const q = e.target.closest(".vq");
    if (q) { if (q.dataset.q === "otp") { const o = parseOtp(x.otp); if (o) copySecret((await totp(o)).code); return; } return copySecret(q.dataset.q === "url" ? x.url : x.pass); }
    openItem(x);
  };
  $("#viType").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) setType(b.dataset.t); };
  $("#viEye").onclick = () => { const i = $("#viPass"); i.type = i.type === "password" ? "text" : "password"; touch(); };
  $("#viGen").onclick = () => { const i = $("#viPass"); i.value = generate(20, true); i.type = "text"; $("#viStrength").textContent = strength(i.value); touch(); };
  $("#viPass").oninput = (e) => { $("#viStrength").textContent = strength(e.target.value); touch(); };
  $("#viOtp").oninput = tickOtp;
  $("#viOtpCopy").onclick = async () => { const o = parseOtp($("#viOtp").value); if (o) copySecret((await totp(o)).code); };
  $("#viCopyUser").onclick = () => copySecret($("#viUser").value);
  $("#viCopyPass").onclick = () => copySecret($("#viPass").value);
  $("#viOpenUrl").onclick = () => { const u = $("#viUrl").value.trim(); if (u) window.open(/^https?:/.test(u) ? u : "https://" + u, "_blank", "noopener,noreferrer"); };
  $("#viAttach").onclick = () => $("#viFile").click();
  $("#viFile").onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ""; for (const f of fs) await attach(f); };
  $("#viFiles").onclick = async (e) => {
    const o = e.target.closest("[data-open]"), r = e.target.closest("[data-rm]");
    if (o) return openFile(cur.files[+o.dataset.open]);
    if (r && confirm("Supprimer cette pièce jointe ?")) {
      const [f] = cur.files.splice(+r.dataset.rm, 1); renderFiles();
      pendingFiles = pendingFiles.filter((x) => x !== f.fid);
      await api("/files/" + f.fid, { method: "DELETE" }).catch(() => {});
      if (!cur._new) { try { await putItem({ ...cur, files: cur.files }); } catch (err) { P.toast(err.message); } }
    }
  };
  $("#dlgVaultItem").addEventListener("close", () => {
    clearTimeout(otpTimer); $("#viPreview").classList.add("hidden"); $("#viPreview").removeAttribute("src");
    for (const fid of pendingFiles) api("/files/" + fid, { method: "DELETE" }).catch(() => {}); // jointes mais non enregistrées
    pendingFiles = [];
  });
  $("#viSave").onclick = saveItem;
  $("#viDel").onclick = async () => { if (cur && !cur._new && confirm("Supprimer définitivement cet élément du coffre ?")) { try { pendingFiles = []; await delItem(cur); $("#dlgVaultItem").close(); P.toast("Supprimé"); } catch (e) { P.toast(e.message); } } };
  $("#vMenuBtn").onclick = () => { render(); $("#dlgVaultMenu").showModal(); };
  $("#vmBio").onclick = () => { $("#dlgVaultMenu").close(); bioInfo() ? disableBio() : enableBio(); };
  $("#vmChange").onclick = () => { $("#dlgVaultMenu").close(); changeCode(); };
  $("#vmExport").onclick = () => { $("#dlgVaultMenu").close(); exportVault(); };
  $("#vmImport").onclick = () => $("#vImportFile").click();
  $("#vmCsv").onclick = () => $("#vCsvFile").click();
  $("#vImportFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; $("#dlgVaultMenu").close(); if (f) importBackup(f); };
  $("#vCsvFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; $("#dlgVaultMenu").close(); if (f) importCSV(f); };
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => { if ($('[data-pane="vault"]:not(.hidden)')) touch(); }, { passive: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (dek && hiddenAt && Date.now() - hiddenAt > 30000) lock("Coffre verrouillé");
  });
  window.addEventListener("passalis:tab", async (e) => {
    if (e.detail !== "vault") return;
    if (P.getAuth()) { try { await fetchMeta(); } catch {} if (dek) { if (priv) await loadSpaces(); pull(); } }
    render();
    if (meta && !dek) { if (bioInfo()) unlockBio(); else setTimeout(() => $("#vCode").focus(), 150); }
  });
}

let inited = false;
function init() { if (inited || !window.__passalis) return; inited = true; P = window.__passalis; loadCache(); meta = cache.meta || null; wire(); render(); }
function onAuth() { if (!P) return; lock(); cache = { items: {}, since: 0 }; meta = null; try { localStorage.removeItem(LS); } catch {} if (P.getAuth()) fetchMeta().then(render).catch(() => {}); render(); }
window.PassalisVault = { init, onAuth, lock, fromSave, isOpen: () => !!dek };
init();
})();
