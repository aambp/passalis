// Accès à l'API Passalis (partagé entre le popup et l'arrière-plan)
export const BASE = "https://passalis.amn-conseil.fr";

export async function getKey() { return (await chrome.storage.local.get("key")).key || null; }

export async function login(email, password) {
  const r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) throw new Error(j.error || "Connexion impossible");
  const browser = /Firefox/.test(navigator.userAgent) ? "Firefox" : /Edg\//.test(navigator.userAgent) ? "Edge" : "Chrome";
  const k = await fetch(BASE + "/api/saves/keys", { method: "POST", headers: { Authorization: "Bearer " + j.token, "Content-Type": "application/json" }, body: JSON.stringify({ label: "Extension " + browser }) });
  const kj = await k.json().catch(() => ({}));
  if (!k.ok || !kj.key) throw new Error(kj.error || "Impossible de créer la clé");
  // La session sert au coffre (l'appli exige une vraie session) ; la clé psk_ sert aux enregistrements
  await chrome.storage.local.set({ key: kj.key, keyId: kj.id, email: j.user.email, session: j.token });
  return j.user;
}
export async function logout() { await chrome.storage.local.remove(["key", "keyId", "email", "session"]); await chrome.storage.session.remove(["vdek", "vexp"]).catch(() => {}); }

async function call(path, opts = {}) {
  const key = await getKey();
  if (!key) throw new Error("Connecte-toi dans l'extension (clique sur l'icône Passalis)");
  const r = await fetch(BASE + "/api/saves" + path, { ...opts, headers: { Authorization: "Bearer " + key, ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { await logout(); throw new Error("Clé révoquée : reconnecte-toi"); }
  if (!r.ok) throw new Error(j.error || "Erreur");
  return j;
}

/** Enregistre ; shot = dataURL d'une capture (facultatif). */
export async function save({ url, text, title, note, tags, shot }) {
  const fd = new FormData();
  if (url) fd.set("url", url); if (text) fd.set("text", text); if (title) fd.set("title", title);
  if (note) fd.set("note", note); if (tags) fd.set("tags", tags);
  fd.set("source", "extension");
  if (shot) fd.set("shot", await shrink(shot), "capture.jpg");
  return call("", { method: "POST", body: fd });
}
export const recent = () => call("").then((j) => j.saves.slice(0, 8));

/** Capture → JPEG ≤ 1,7 Mo (largeur max 1600 px). */
async function shrink(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 1600 / bmp.width);
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  for (const quality of [0.8, 0.65, 0.5]) {
    const b = await c.convertToBlob({ type: "image/jpeg", quality });
    if (b.size < 1.7e6) return b;
  }
  throw new Error("Capture trop lourde");
}

export async function flash(ok, tabId) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: ok ? "#1f9d74" : "#d64545" });
    await chrome.action.setBadgeText({ text: ok ? "✓" : "!", tabId });
    setTimeout(() => chrome.action.setBadgeText({ text: "", tabId }), 2500);
  } catch {}
}
