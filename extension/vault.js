// Coffre dans l'extension : déchiffrement local (même schéma que l'appli), remplissage du site ouvert.
import { BASE } from "./api.js";
const enc = new TextEncoder(), dec = new TextDecoder();
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };
const KEEP_MS = 5 * 60e3; // clé gardée en mémoire de session 5 min (effacée à la fermeture du navigateur)
const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
const open = async (k, s, aad) => { const u = unb64(s); return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12), additionalData: enc.encode(aad) }, k, u.slice(12))); };

async function api(path) {
  const { session } = await chrome.storage.local.get("session");
  if (!session) throw new Error("NOSESSION");
  const r = await fetch(BASE + "/api/vault" + path, { headers: { Authorization: "Bearer " + session } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { await chrome.storage.local.remove("session"); throw new Error("NOSESSION"); }
  if (!r.ok) throw new Error(j.error || "Erreur");
  return j;
}
async function rawDekCached() {
  const { vdek, vexp } = await chrome.storage.session.get(["vdek", "vexp"]);
  return vdek && vexp > Date.now() ? unb64(vdek) : null;
}
export async function lockExt() { await chrome.storage.session.remove(["vdek", "vexp"]); }
export const hasSession = async () => !!(await chrome.storage.local.get("session")).session;
export const isUnlocked = async () => !!(await rawDekCached());

export async function unlockExt(code) {
  const { meta } = await api("/meta");
  if (!meta) throw new Error("Crée d'abord ton coffre dans l'appli Passalis");
  const base = await crypto.subtle.importKey("raw", enc.encode(code.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  const kek = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(meta.salt), iterations: meta.iter }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  let raw; try { raw = await open(kek, meta.wrapped, "passalis-vault-dek-v1"); } catch { throw new Error("Code incorrect"); }
  await chrome.storage.session.set({ vdek: b64(raw), vexp: Date.now() + KEEP_MS });
}

/** Identifiants (perso + coffres partagés) dont l'adresse correspond au site. */
export async function loginsFor(pageUrl) {
  const raw = await rawDekCached(); if (!raw) return null;
  await chrome.storage.session.set({ vexp: Date.now() + KEEP_MS });
  const dk = await aes(raw);
  const [{ meta }, { items }] = await Promise.all([api("/meta"), api("/items")]);
  const keys = { "": dk };
  if (meta.priv) {
    try {
      const priv = await crypto.subtle.importKey("pkcs8", await open(dk, meta.priv, "passalis-vault-priv-v1"), RSA, false, ["decrypt"]);
      for (const s of (await api("/spaces")).spaces) { try { keys[s.id] = await aes(new Uint8Array(await crypto.subtle.decrypt(RSA, priv, unb64(s.wrapped)))); } catch {} }
    } catch {}
  }
  const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : "https://" + u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const h = host(pageUrl), root = h.split(".").slice(-2).join(".");
  const out = [];
  for (const it of items) {
    const k = keys[it.space || ""]; if (!k) continue;
    try {
      const x = JSON.parse(dec.decode(await open(k, it.blob, "passalis-vault-item|" + it.id)));
      if (x.type !== "login" || !x.pass) continue;
      const xh = host(x.url || "");
      if (xh && (xh === h || xh.endsWith("." + root) || xh === root || h.endsWith("." + xh))) out.push({ title: x.title, user: x.user, pass: x.pass, exact: xh === h });
    } catch {}
  }
  return out.sort((a, b) => b.exact - a.exact);
}

/** Remplit le formulaire de connexion de l'onglet (dans tous ses cadres). */
export async function fill(tabId, user, pass) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, args: [user, pass], func: (u, p) => {
    const vis = (e) => e && e.offsetParent !== null && !e.disabled && !e.readOnly;
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value"); d.set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
    const pw = [...document.querySelectorAll('input[type="password"]')].find(vis);
    const scope = pw?.form || document;
    const users = [...scope.querySelectorAll('input[type="email"],input[type="text"],input[autocomplete="username"],input[name*="user" i],input[name*="mail" i],input[name*="login" i],input[id*="user" i],input[id*="mail" i],input[type="tel"]')].filter(vis);
    let ue = users.find((e) => /user|mail|login|ident/i.test(e.name + e.id + e.autocomplete)) || users[0];
    if (pw && ue && !(ue.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING)) ue = users.filter((e) => e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || ue;
    if (ue && u) set(ue, u);
    if (pw) { set(pw, p); pw.focus(); }
    return !!(pw || ue);
  } });
}
