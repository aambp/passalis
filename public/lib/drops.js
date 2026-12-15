// Dépôts chiffrés bout en bout (AES-256-GCM, par blocs de 4 Mo) : liens de téléchargement et « Mes appareils ».
import { openSink, getFile } from "/lib/opfs.js";

export const CH = 4 * 1024 * 1024;        // taille d'un bloc en clair
const PART_CHUNKS = 2;                     // 2 blocs ≈ 8 Mo par morceau envoyé (minimum R2 : 5 Mo)
const META_INDEX = 0xffffffff;
const enc = new TextEncoder(), dec = new TextDecoder();

export const b64u = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function iv(fileIndex, chunk) {
  const b = new Uint8Array(12), v = new DataView(b.buffer);
  v.setUint32(0, fileIndex >>> 0); v.setUint32(4, Math.floor(chunk / 2 ** 32)); v.setUint32(8, chunk >>> 0);
  return b;
}
const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
const encrypt = (key, fi, ci, data) => crypto.subtle.encrypt({ name: "AES-GCM", iv: iv(fi, ci) }, key, data);
const decrypt = (key, fi, ci, data) => crypto.subtle.decrypt({ name: "AES-GCM", iv: iv(fi, ci) }, key, data);

/** Clé d'un lien : aléatoire, ou dérivée d'un mot de passe (le fragment sert alors de sel). */
export async function linkKey(secret, password) {
  if (!password) return aes(secret);
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: secret, iterations: 210000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** Clé de coffre du compte (dérivée du mot de passe, jamais envoyée au serveur). */
export async function vaultFromPassword(email, password) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("passalis-vault|" + email.trim().toLowerCase()), iterations: 210000 }, base, 256);
  return b64u(bits);
}
/** Clé propre à un dépôt « Mes appareils » (HKDF du coffre, sel = identifiant du dépôt). */
export async function queueKey(vaultB64, dropId) {
  const base = await crypto.subtle.importKey("raw", fromB64u(vaultB64), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(dropId), info: enc.encode("passalis-queue") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function api(path, opts = {}, token) {
  const r = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!r.ok) { let m = "Erreur " + r.status; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
  return r;
}

/**
 * Envoie des fichiers (et/ou un texte) chiffrés.
 * opts: { token, kind:'link'|'queue', target, ttlHours, password, vault, fromUid, fromName, onProgress(done,total), signal }
 * Retourne { id, url? }.
 */
export async function upload(files, text, opts) {
  files = [...(files || [])];
  const total = files.reduce((a, f) => a + f.size, 0);
  const { id, expires } = await (await api("/api/drops", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: opts.kind, target: opts.target, n: files.length, bytes: total, ttlHours: opts.ttlHours, hasPw: !!opts.password, fromUid: opts.fromUid, fromName: opts.fromName }),
  }, opts.token)).json();
  let secret = null, key;
  if (opts.kind === "queue") key = await queueKey(opts.vault, id);
  else { secret = crypto.getRandomValues(new Uint8Array(16)); key = await linkKey(secret, opts.password); }
  try {
    const manifest = { v: 1, files: files.map((f) => ({ name: f.name, size: f.size, type: f.type, lastModified: f.lastModified })), text: text || null, from: opts.fromName || "", at: Date.now() };
    await api(`/api/drops/${id}/meta`, { method: "PUT", body: await encrypt(key, META_INDEX, 0, enc.encode(JSON.stringify(manifest))) }, opts.token);
    let done = 0;
    for (let n = 0; n < files.length; n++) {
      const f = files[n];
      const chunks = Math.ceil(f.size / CH);
      if (chunks <= PART_CHUNKS) { // petit fichier : un seul envoi
        const parts = [];
        for (let c = 0; c < chunks; c++) parts.push(new Uint8Array(await encrypt(key, n, c, await f.slice(c * CH, (c + 1) * CH).arrayBuffer())));
        await api(`/api/drops/${id}/f/${n}`, { method: "PUT", body: new Blob(parts) }, opts.token);
        done += f.size; opts.onProgress && opts.onProgress(done, total);
        continue;
      }
      const { uploadId } = await (await api(`/api/drops/${id}/f/${n}/start`, { method: "POST" }, opts.token)).json();
      const etags = [];
      for (let c = 0, part = 1; c < chunks; c += PART_CHUNKS, part++) {
        if (opts.signal?.aborted) throw new Error("Annulé");
        const bufs = [];
        for (let k = c; k < Math.min(chunks, c + PART_CHUNKS); k++) bufs.push(new Uint8Array(await encrypt(key, n, k, await f.slice(k * CH, (k + 1) * CH).arrayBuffer())));
        let tries = 0;
        for (;;) {
          try {
            etags.push(await (await api(`/api/drops/${id}/f/${n}/part/${part}?u=${encodeURIComponent(uploadId)}`, { method: "PUT", body: new Blob(bufs) }, opts.token)).json());
            break;
          } catch (e) { if (++tries >= 4) throw e; await new Promise((r) => setTimeout(r, 1500 * tries)); }
        }
        done += Math.min(f.size, (c + PART_CHUNKS) * CH) - c * CH; opts.onProgress && opts.onProgress(done, total);
      }
      await api(`/api/drops/${id}/f/${n}/complete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId, parts: etags }) }, opts.token);
    }
    await api(`/api/drops/${id}/ready`, { method: "POST" }, opts.token);
  } catch (e) {
    api(`/api/drops/${id}`, { method: "DELETE" }, opts.token).catch(() => {});
    throw e;
  }
  return { id, expires, url: secret ? `${location.origin}/d/${id}#${b64u(secret)}` : null };
}

export async function info(id) { return (await api(`/api/drops/${id}`)).json(); }
export async function manifest(id, key) {
  const buf = await (await api(`/api/drops/${id}/meta`)).arrayBuffer();
  try { return JSON.parse(dec.decode(await decrypt(key, META_INDEX, 0, buf))); }
  catch { throw new Error("Clé ou mot de passe incorrect"); }
}

/** Télécharge et déchiffre le fichier n ; écrit sur disque (OPFS) si possible. */
export async function downloadFile(id, key, n, meta, onProgress, store = "dl") {
  const name = `${store}-${id}-${n}`;
  const sink = await openSink(name);
  const chunks = Math.ceil(meta.size / CH);
  let written = 0;
  if (sink.size && sink.size <= meta.size && sink.size % CH === 0) written = sink.size; // reprise
  else if (sink.size) await sink.truncate(0);
  for (let c = written / CH; c < chunks; c++) {
    const plain = Math.min(CH, meta.size - c * CH);
    let buf, tries = 0;
    for (;;) {
      try { buf = await (await api(`/api/drops/${id}/f/${n}?o=${c * (CH + 16)}&l=${plain + 16}`)).arrayBuffer(); break; }
      catch (e) { if (++tries >= 4) throw e; await new Promise((r) => setTimeout(r, 1500 * tries)); }
    }
    const clear = new Uint8Array(await decrypt(key, n, c, buf));
    await sink.write(c * CH, clear);
    written += plain; onProgress && onProgress(written, meta.size);
  }
  await sink.close();
  return { file: await getFile(name, meta.name, meta.type, meta.lastModified), store: name };
}

export async function remove(id, token) { await api(`/api/drops/${id}`, { method: "DELETE" }, token); }
