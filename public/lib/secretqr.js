// Messages secrets dans un QR code : tout le contenu chiffré est dans le lien (fragment #), rien n'est stocké sur un serveur.
// Format : [version=1][drapeaux][longueur en-tête][en-tête JSON][sel 16 o | clé 16 o][iv 12 o][chiffré AES-GCM]
// L'en-tête (thème, indice, date d'ouverture) reste lisible mais il est authentifié (AAD) : impossible de le modifier.
const enc = new TextEncoder(), dec = new TextDecoder();
const F_PASSWORD = 1, F_DEFLATE = 2;

export const b64u = (u8) => { let s = ""; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function pipe(u8, stream) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer()); }
async function pbkdf(password, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 250000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const aesRaw = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

/** Crée le lien du QR. { text, from, theme, hint, openAt (ms), password } */
const normAns = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export async function seal({ text, from, theme, hint, openAt, password, normalize, step }) {
  if (normalize && password) password = normAns(password);
  let body = enc.encode(JSON.stringify({ t: text, f: from || "" }));
  let flags = 0;
  if (window.CompressionStream) { const z = await pipe(body, new CompressionStream("deflate-raw")); if (z.length < body.length) { body = z; flags |= F_DEFLATE; } }
  let key, secret;
  if (password) { flags |= F_PASSWORD; secret = crypto.getRandomValues(new Uint8Array(16)); key = await pbkdf(password, secret); }
  else { secret = crypto.getRandomValues(new Uint8Array(16)); key = await aesRaw(secret); }
  const h = {}; if (theme) h.th = theme; if (normalize) h.nm = 1; if (step) h.st = step; if (hint) h.h = hint.slice(0, 120); if (openAt) h.o = Math.round(openAt / 60000); // minutes
  const hdr = enc.encode(JSON.stringify(h));
  if (hdr.length > 255) throw new Error("Indice trop long");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: hdr }, key, body));
  const out = new Uint8Array(3 + hdr.length + 16 + 12 + ct.length);
  out.set([1, flags, hdr.length], 0); out.set(hdr, 3); out.set(secret, 3 + hdr.length); out.set(iv, 19 + hdr.length); out.set(ct, 31 + hdr.length);
  return `${location.origin}/m#${b64u(out)}`;
}

/** Lit l'en-tête d'un lien ; renvoie { header, needsPassword, open(password) → { text, from } } */
export function parse(fragment) {
  const u8 = fromB64u(fragment.replace(/^#/, ""));
  if (u8[0] !== 1) throw new Error("Format inconnu");
  const flags = u8[1], hl = u8[2];
  const hdr = u8.slice(3, 3 + hl), secret = u8.slice(3 + hl, 19 + hl), iv = u8.slice(19 + hl, 31 + hl), ct = u8.slice(31 + hl);
  const h = JSON.parse(dec.decode(hdr) || "{}");
  return {
    header: { theme: h.th || "secret", hint: h.h || "", openAt: h.o ? h.o * 60000 : 0, step: h.st || "" },
    needsPassword: !!(flags & F_PASSWORD),
    async open(password) {
      if (h.nm) password = normAns(password);
      const key = flags & F_PASSWORD ? await pbkdf(password || "", secret) : await aesRaw(secret);
      let body;
      try { body = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: hdr }, key, ct)); }
      catch { throw new Error(flags & F_PASSWORD ? "Mauvais mot de passe" : "Message abîmé ou modifié"); }
      if (flags & F_DEFLATE) body = await pipe(body, new DecompressionStream("deflate-raw"));
      const j = JSON.parse(dec.decode(body));
      return { text: j.t, from: j.f };
    },
  };
}

export const THEMES = {
  voeux:     { emoji: "✨", title: "Des vœux pour toi",          bg: ["#15254a", "#2a3f7f"], accent: "#ffd84d", fx: ["✨", "⭐", "🎆", "🥂"] },
  anniv:     { emoji: "🎂", title: "Joyeux anniversaire !",       bg: ["#ff7aa8", "#ffb86b"], accent: "#fff3b0", fx: ["🎉", "🎈", "🎂", "🎁"] },
  amour:     { emoji: "💌", title: "Un mot doux pour toi",        bg: ["#c2185b", "#ff6f91"], accent: "#ffe0ea", fx: ["❤️", "💕", "💖", "🌹"] },
  merci:     { emoji: "🙏", title: "Un grand merci",               bg: ["#1f9d74", "#7fe3dc"], accent: "#e8fff8", fx: ["🌟", "💐", "🙏", "😊"] },
  surprise:  { emoji: "🎁", title: "Une surprise t'attend",       bg: ["#22407f", "#2aa39c"], accent: "#7fe3dc", fx: ["🎁", "🎊", "🌟", "🎉"] },
  secret:    { emoji: "🔐", title: "Message secret",               bg: ["#0b1328", "#22407f"], accent: "#7fe3dc", fx: ["🔐", "🗝️", "✉️", "⭐"] },
  avent:     { emoji: "🎄", title: "Une surprise chaque jour",     bg: ["#7a1c1c", "#1f6b4a"], accent: "#ffd84d", fx: ["🎄", "⭐", "🎁", "❄️"] },
  chasse:    { emoji: "🗺️", title: "Chasse au trésor",             bg: ["#5a3a12", "#c58b2a"], accent: "#ffe7a8", fx: ["🗺️", "🧭", "💎", "🔑"] },
  livre:     { emoji: "📖", title: "Une carte de nous tous",       bg: ["#22407f", "#7a4fc2"], accent: "#ffd6f5", fx: ["💌", "📖", "✨", "💛"] },
  wifi:      { emoji: "📶", title: "Wi-Fi invités",                bg: ["#22407f", "#2a7f97"], accent: "#7fe3dc", fx: ["📶", "✨", "📱", "⭐"] },
};

/** Dessine une carte imprimable (PNG) avec le QR code. */
export async function cardBlob(url, theme, { hint, password, openAt, title, caption, lines } = {}) {
  const T = THEMES[theme] || THEMES.secret;
  const qr = qrcode(0, url.length > 900 ? "L" : "M"); qr.addData(url); qr.make();
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, W, H); grad.addColorStop(0, T.bg[0]); grad.addColorStop(1, T.bg[1]);
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  // décor
  g.globalAlpha = 0.12; g.font = "90px serif"; g.textAlign = "center";
  for (let i = 0; i < 22; i++) g.fillText(T.fx[i % T.fx.length], (i * 263) % W, 60 + ((i * 397) % H));
  g.globalAlpha = 1;
  g.textAlign = "center"; g.fillStyle = "#fff";
  g.font = "150px serif"; g.fillText(T.emoji, W / 2, 230);
  g.font = "800 68px system-ui, -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(title || T.title, W / 2, 340);
  // QR
  const n = qr.getModuleCount(), box = 720, cell = Math.floor((box - 80) / n), size = cell * n, x0 = (W - size) / 2, y0 = 420;
  g.fillStyle = "#fff"; roundRect(g, x0 - 40, y0 - 40, size + 80, size + 80, 48); g.fill();
  g.fillStyle = "#15254a";
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect(x0 + col * cell, y0 + r * cell, cell, cell);
  let y = y0 + size + 110;
  g.fillStyle = T.accent; g.font = "700 44px system-ui, -apple-system, sans-serif";
  g.fillText(caption || "Scanne-moi avec ton téléphone", W / 2, y);
  g.fillStyle = "rgba(255,255,255,.85)"; g.font = "36px system-ui, -apple-system, sans-serif";
  for (const l of lines || []) { y += 58; wrap(g, l, W / 2, y, 900, 46); }
  if (password) { y += 62; wrap(g, hint ? `🔒 Indice : ${hint}` : "🔒 Protégé par un mot de passe", W / 2, y, 900, 46); }
  if (openAt && openAt > Date.now()) { y += 62; g.fillText("⏳ À ouvrir le " + new Date(openAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }), W / 2, y); }
  g.fillStyle = "rgba(255,255,255,.6)"; g.font = "30px system-ui, -apple-system, sans-serif";
  g.fillText("Chiffré avec Passalis · passalis.amn-conseil.fr", W / 2, H - 50);
  return new Promise((res) => c.toBlob(res, "image/png"));
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function wrap(g, text, x, y, max, lh) {
  const words = text.split(" "); let line = "";
  for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > max && line) { g.fillText(line, x, y); line = w; y += lh; } else line = t; }
  g.fillText(line, x, y);
}
