// Messages secrets « serveur » (chiffrés côté client). Clé d'un élément = HKDF(k1 [fragment] ‖ k2 [serveur] ‖ mot de passe).
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64u = (u8) => { let s = ""; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const cat = (...a) => { const o = new Uint8Array(a.reduce((x, y) => x + y.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
export const newId = () => Array.from(rnd(20), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

/** Normalise une réponse (chasse au trésor, mots de passe tolérants) : minuscules, sans accents ni espaces superflus. */
export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export async function pwBits(password, k1) {
  if (!password) return new Uint8Array(0);
  const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: k1, iterations: 250000 }, base, 256));
}
export async function verifier(pw) {
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", cat(pw, enc.encode("passalis-verif")))));
}
async function key(id, k1, k2, pw, info) {
  const base = await crypto.subtle.importKey("raw", cat(k1, k2, pw), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(id), info: enc.encode(info) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** Chiffre un objet → base64url( n[8] ‖ iv[12] ‖ chiffré ) ; n rend chaque clé d'élément unique. */
export async function sealItem(ctx, obj, k2 = ctx.k2) {
  const n = rnd(8), iv = rnd(12);
  const k = await key(ctx.id, ctx.k1, k2, ctx.pw, "item:" + b64u(n));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(JSON.stringify(obj))));
  return { ct: b64u(cat(n, iv, ct)), n };
}
export async function openItem(ctx, ct, k2 = ctx.k2) {
  const u = fromB64u(ct), n = u.slice(0, 8), iv = u.slice(8, 20);
  const k = await key(ctx.id, ctx.k1, k2, ctx.pw, "item:" + b64u(n));
  return { obj: JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, u.slice(20)))), n };
}
export async function sealMedia(ctx, n, k2, blob) {
  const iv = rnd(12);
  const k = await key(ctx.id, ctx.k1, k2, ctx.pw, "media:" + b64u(n));
  return new Blob([iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, await blob.arrayBuffer()))]);
}
export async function openMedia(ctx, n, k2, buf, type) {
  const u = new Uint8Array(buf);
  const k = await key(ctx.id, ctx.k1, k2, ctx.pw, "media:" + b64u(n));
  return new Blob([await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, k, u.slice(12))], { type: type || "" });
}
export async function sealReply(ctx, text) {
  const iv = rnd(12), k = await key(ctx.id, ctx.k1, ctx.k2, ctx.pw, "reply");
  return b64u(cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(text)))));
}
export async function openReply(ctx, ct) {
  const u = fromB64u(ct), k = await key(ctx.id, ctx.k1, ctx.k2, ctx.pw, "reply");
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, k, u.slice(12)));
}

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Erreur " + r.status), { status: r.status, data: j });
  return j;
}

/**
 * Crée un message. opts : { kind:'msg'|'card'|'advent', theme, title, hint, password, maxReads, unlockAt, allowReply, expiresDays,
 *   items:[{ obj:{t,f,m?}, unlockAt?, ownKey?, media?:Blob }], contrib:boolean, onProgress }
 * Retourne { id, url, owner, k1, k2, pw, contribUrl? } — à conserver par le créateur pour lire les réponses.
 */
export async function create(opts) {
  const id = newId(), k1 = rnd(16), k2 = rnd(16);
  const pw = await pwBits(opts.password, k1);
  const ctx = { id, k1, k2, pw };
  const items = [], medias = [];
  for (const it of opts.items || []) {
    const ik2 = it.ownKey ? rnd(16) : null;
    const s = await sealItem(ctx, it.obj, ik2 || k2);
    items.push({ ct: s.ct, unlockAt: it.unlockAt || 0, k2: ik2 ? b64u(ik2) : undefined });
    if (it.media) medias.push({ idx: items.length - 1, blob: await sealMedia(ctx, s.n, ik2 || k2, it.media) });
  }
  const contribToken = opts.contrib ? b64u(rnd(16)) : null;
  const contribHash = contribToken ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(contribToken)))].map((b) => b.toString(16).padStart(2, "0")).join("") : null;
  const r = await api("/api/msg", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, kind: opts.kind || "msg", theme: opts.theme, title: opts.title, hint: opts.hint, k2: b64u(k2), items,
      pwVerifier: opts.password ? await verifier(pw) : null, maxReads: opts.maxReads || 0, unlockAt: opts.unlockAt || 0,
      allowReply: !!opts.allowReply, expiresDays: opts.expiresDays, contribHash }),
  });
  for (const m of medias) {
    await api(`/api/msg/${id}/media/${m.idx}`, { method: "PUT", headers: { "X-Owner": r.owner }, body: m.blob });
    opts.onProgress && opts.onProgress(m.idx);
  }
  const frag = b64u(k1);
  return { id, owner: r.owner, k1: frag, k2: b64u(k2), pw: b64u(pw), url: `${location.origin}/s/${id}#${frag}`,
    contribUrl: contribToken ? `${location.origin}/s/${id}?c=${contribToken}#${frag}` : null };
}

/** Ajoute un mot à une carte collective (contributeur). */
export async function contribute(id, k1b64, token, obj, media) {
  const meta = await api(`/api/msg/${id}/contrib`, { headers: { "X-Contrib": token } });
  const ctx = { id, k1: fromB64u(k1b64), k2: fromB64u(meta.k2), pw: new Uint8Array(0) };
  const s = await sealItem(ctx, obj);
  const { idx } = await api(`/api/msg/${id}/contrib`, { method: "POST", headers: { "X-Contrib": token, "Content-Type": "application/json" }, body: JSON.stringify({ ct: s.ct }) });
  if (media) await api(`/api/msg/${id}/media/${idx}`, { method: "PUT", headers: { "X-Contrib": token }, body: await sealMedia(ctx, s.n, ctx.k2, media) });
  return idx;
}
export const meta = (id) => api(`/api/msg/${id}`);
export const open = (id, v) => api(`/api/msg/${id}/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ v }) });
export const status = (id, owner) => api(`/api/msg/${id}/status`, { headers: { "X-Owner": owner } });
export const remove = (id, owner) => api(`/api/msg/${id}`, { method: "DELETE", headers: { "X-Owner": owner } });
export const reply = (id, ct) => api(`/api/msg/${id}/reply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ct }) });
export async function media(id, idx, mt) { const r = await fetch(`/api/msg/${id}/media/${idx}?t=${encodeURIComponent(mt)}`); if (!r.ok) throw new Error("Pièce jointe indisponible"); return r.arrayBuffer(); }
