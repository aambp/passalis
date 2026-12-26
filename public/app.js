/* Passalis — transfert P2P (WebRTC) entre iPhone, Android et ordinateurs. AMN Conseil. */
(() => {
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CHUNK = 64 * 1024, BLOCK = 1024 * 1024, HIGH_WATER = 8 * 1024 * 1024, LOW_WATER = 1024 * 1024;
const HISTORY_MAX = 60;

/* ================= Appli native (Android) ================= */
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
let nativeP = null; const nat = () => (nativeP ??= import("/lib/native.js"));
if (NATIVE) document.documentElement.classList.add("native");

/* ================= Version et nouveautés ================= */
const APP_VERSION = "3.3.0";
const NEWS = [
  { v: "3.3.0", date: "26/12/2026", items: [
    "Aucun appareil visible ? Un QR s'affiche sur l'écran Envoyer : scanne-le avec l'autre appareil, il apparaît aussitôt.",
    "Groupes : invitation par QR, et tu vois qui est en ligne dans chaque groupe.",
    "Le scanner de QR marche maintenant aussi sur iPhone et dans tous les navigateurs (codes d'appairage et invitations de groupe).",
  ] },
  { v: "3.2.0", date: "24/12/2026", items: [
    "Nouvel onglet Code & presse-papiers : copie du code sur un appareil (ex. machine virtuelle) et récupère-le sur un autre, sans passer par le mail.",
    "Presse-papiers poussé automatiquement, extraits gardés avec coloration et bouton Copier.",
  ] },
  { v: "3.1.0", date: "24/12/2026", items: [
    "📖 Guide des fonctionnalités dans Réglages, avec recherche.",
    "Coffre : accès d'urgence, lien à usage unique, cartes / documents / Wi-Fi avec QR code, historique des mots de passe, vérification des fuites.",
    "Coffre : fonctionne hors ligne, se verrouille si sa fenêtre passe en pause, raccourci « Coffre » sur l'icône de l'appli.",
    "Extension navigateur : remplit tes identifiants depuis le coffre.",
  ] },
  { v: "3.0.3", date: "24/12/2026", items: [
    "Fini les appareils en double : un appareil n'apparaît qu'une fois, les connexions fantômes disparaissent seules.",
    "Passalis ouvert dans deux fenêtres du même navigateur : seule la dernière reste active.",
    "À l'envoi, tu vois quand l'autre doit accepter sur son écran ; côté réception, l'onglet clignote s'il est en arrière-plan.",
  ] },
  { v: "3.0.0", date: "23/12/2026", items: [
    "Nouvel onglet Coffre : coffre-fort chiffré de bout en bout (identifiants, codes, cartes, documents, Wi-Fi), Face ID, coffres partagés, accès d'urgence.",
    "Onglet Enregistrés : liens et publications synchronisés, extension navigateur, Raccourci iOS.",
    "Sur ordinateur et appli installée, la page se met à jour toute seule quand une nouvelle version sort.",
  ] },
  { v: "2.9.0", date: "16/12/2026", items: [
    "Mise à jour intégrée : l'appli vérifie seule les nouvelles versions et s'installe d'un geste (« Mettre à jour »).",
    "Réglages › Rechercher une mise à jour.",
  ] },
  { v: "2.8.1", date: "16/12/2026", items: [
    "Ordinateur et appli installée : en-tête unique avec les onglets au centre, mise en page sur deux colonnes, plus aérée.",
  ] },
  { v: "2.8.0", date: "16/12/2026", items: [
    "Réglages repensés : rubriques claires, changements appliqués tout de suite, plus de bouton « Enregistrer ».",
    "Android : à côté de chaque fichier enregistré, ouvre-le directement ou ouvre son dossier (Galerie / Téléchargements › Passalis).",
  ] },
  { v: "2.7.1", date: "16/12/2026", items: [
    "Plus de doublons : un fichier déjà enregistré automatiquement est marqué ✓, « Tout enregistrer » l'ignore, et un 2ᵉ enregistrement demande confirmation.",
  ] },
  { v: "2.7.0", date: "16/12/2026", items: [
    "Nouvelle interface à onglets, pensée pour le mobile : Envoyer, Reçus, Secrets, Appareils.",
    "Barre d'onglets en bas de l'écran avec pastilles (nouveaux fichiers reçus, activité sur tes messages secrets, appareils en ligne).",
    "Glisse à gauche ou à droite pour changer d'onglet.",
    "Onglet Secrets : tous les types de messages et QR secrets en un coup d'œil.",
    "Onglet Appareils : compte, mes appareils, appairage et groupes réunis.",
  ] },
  { v: "2.6.0", date: "16/12/2026", items: [
    "Envoi à plusieurs personnes au choix : « Choisir plusieurs » (ou appui long sur un appareil), puis Envoyer.",
    "Confirmation de réception : l'expéditeur voit « Bien reçu par … ✓ ».",
    "Bandeau à chaque réception et fichiers nouveaux mis en évidence.",
    "Appli Android : enregistrement automatique des photos/vidéos dans la Galerie › Passalis (le reste dans Téléchargements › Passalis).",
    "Correction : le bouton Enregistrer de l'appli Android ne fonctionnait pas.",
    "Version affichée dans les Réglages, et cette fenêtre des nouveautés.",
  ] },
  { v: "2.5.0", date: "15/12/2026", items: [
    "Messages & QR secrets : lecture unique (autodestruction), capsule verrouillée jusqu'à une date, accusés de lecture, réponse chiffrée, photo / vocal / vidéo.",
    "Carte collective, calendrier à surprises, chasse au trésor et QR Wi-Fi invités.",
    "Appli Android : transferts écran éteint, menu Partager, notifications, vidéos compressées.",
  ] },
  { v: "2.0.0", date: "15/12/2026", items: [
    "Comptes et relais sécurisé pour envoyer entre réseaux différents (4G, autre Wi-Fi).",
    "Mes appareils : envoi aux appareils hors ligne, presse-papiers partagé.",
    "Liens de téléchargement chiffrés, gros fichiers sur disque avec reprise automatique, code de sécurité, conversion HEIC → JPEG, groupes.",
  ] },
];

/* ================= Stockage local ================= */
const ls = {
  get(k, d) { try { const v = localStorage.getItem("ps-" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("ps-" + k, JSON.stringify(v)); } catch {} },
};
const rid = (n = 10) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");

/* ================= Identité ================= */
const me = {
  id: sessionStorage.getItem("ps-id") || rid(),
  uid: ls.get("uid", null) || rid(16),
  name: ls.get("name", null) || randomName(),
  device: detectDevice(),
};
sessionStorage.setItem("ps-id", me.id); ls.set("uid", me.uid); ls.set("name", me.name);
/* Une seule fenêtre active par navigateur : sinon l'autre appareil voit deux « moi » et envoie au mauvais */
let dormant = false;
const instCh = "BroadcastChannel" in self ? new BroadcastChannel("passalis-instance") : null;
function claimInstance() { dormant = false; document.documentElement.classList.remove("dormant"); instCh?.postMessage({ type: "claim", id: me.id }); }
if (instCh) instCh.onmessage = (e) => {
  if (e.data?.type !== "claim" || e.data.id === me.id || dormant) return;
  dormant = true; document.documentElement.classList.add("dormant");
  window.PassalisVault?.lock(); // coffre ouvert dans une fenêtre oubliée : on le referme
  for (const room of [...rooms.keys()]) { const r = rooms.get(room); clearTimeout(r.timer); clearInterval(r.ping); const ws = r.ws; r.ws = null; r.peers.clear(); try { ws?.close(); } catch {} }
  renderPeers(); updateStatus();
  let ov = document.getElementById("dormantOv");
  if (!ov) { ov = document.createElement("div"); ov.id = "dormantOv"; ov.innerHTML = '<div class="dormant-card"><b>Passalis est ouvert dans une autre fenêtre</b><p class="muted small">Pour que les autres appareils t\'envoient au bon endroit, une seule fenêtre reste active.</p><button class="wide" id="dormantUse">Utiliser cette fenêtre</button></div>'; document.body.appendChild(ov); }
  ov.querySelector("#dormantUse").onclick = () => { ov.remove(); claimInstance(); reconnectAll(); };
};
const settings = Object.assign({ theme: "auto", notif: false, history: true }, ls.get("settings", {}));
let trusted = ls.get("trusted", {}); // uid -> nom

function randomName() {
  const a = ["Renard", "Faucon", "Lynx", "Panda", "Loutre", "Hibou", "Dauphin", "Koala", "Ours", "Tigre", "Lièvre", "Héron", "Gazelle", "Phoque", "Castor", "Fennec", "Colibri", "Orque"];
  const c = ["bleu", "vert", "doré", "rouge", "turquoise", "argenté", "corail", "indigo", "orange", "ivoire", "pourpre", "émeraude"];
  const r = (l) => l[Math.floor(Math.random() * l.length)];
  return `${r(a)} ${r(c)}`;
}
function detectDevice() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ipad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "android" : "tablette";
  if (/Macintosh/.test(ua)) return "mac";
  if (/Windows/.test(ua)) return "windows";
  if (/Linux/.test(ua)) return "linux";
  return "appareil";
}
const DEVICE_LABEL = { iphone: "iPhone", ipad: "iPad", android: "Android", tablette: "Tablette", mac: "Mac", windows: "PC Windows", linux: "Linux", appareil: "Appareil" };
const I = {
  bookmark: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 18.5h3"/></svg>',
  tablet: '<svg viewBox="0 0 24 24"><rect x="4" y="2.5" width="16" height="19" rx="2.8"/><path d="M10.5 18.5h3"/></svg>',
  pc: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M1.5 20h21"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
};
const deviceIcon = (d) => (d === "iphone" || d === "android" ? I.phone : d === "ipad" || d === "tablette" ? I.tablet : I.pc);

/* ================= Utilitaires UI ================= */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function fmtSize(b) {
  if (b < 1024) return b + " o";
  const u = ["Ko", "Mo", "Go", "To"]; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return (b < 10 ? b.toFixed(1) : Math.round(b)) + " " + u[i];
}
function fmtTime(s) {
  if (!isFinite(s) || s < 0) return "";
  if (s < 60) return Math.ceil(s) + " s";
  if (s < 3600) return Math.floor(s / 60) + " min " + String(Math.round(s % 60)).padStart(2, "0");
  return Math.floor(s / 3600) + " h " + Math.round((s % 3600) / 60) + " min";
}
function fmtAgo(t) {
  const d = (Date.now() - t) / 1000;
  if (d < 60) return "à l'instant";
  if (d < 3600) return `il y a ${Math.floor(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.floor(d / 3600)} h`;
  return new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}
function toast(msg, ms = 3200) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  $("#toasts").append(t); setTimeout(() => t.remove(), ms);
}
const haptic = (p = 15) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };
document.addEventListener("click", (e) => { const c = e.target.closest("[data-close]"); if (c) c.closest("dialog").close(); });
// Fermer une feuille en touchant le fond
document.addEventListener("click", (e) => { if (e.target.tagName === "DIALOG" && e.target.classList.contains("sheet")) e.target.close(); });
function applyTheme() { if (settings.theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = settings.theme; }
applyTheme();

/* ================= Wake lock ================= */
let wakeLock = null, activeTransfers = 0;
async function busy(delta) {
  activeTransfers = Math.max(0, activeTransfers + delta);
  if (NATIVE) nat().then((n) => n.P.keepAlive({ active: activeTransfers > 0, text: activeTransfers > 1 ? `${activeTransfers} transferts en cours` : "Transfert en cours" })).catch(() => {});
  try {
    if (activeTransfers > 0 && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); }
    if (activeTransfers === 0 && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && activeTransfers > 0) { wakeLock = null; busy(0); } });

/* ================= Signalisation ================= */
const rooms = new Map();
const wsBase = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws";

function joinRoom(room) {
  if (rooms.has(room)) return;
  rooms.set(room, { ws: null, peers: new Map(), retry: 0, timer: null, ping: null });
  connectRoom(room);
}
function leaveRoom(room) {
  const r = rooms.get(room); if (!r) return;
  rooms.delete(room); clearTimeout(r.timer); clearInterval(r.ping);
  try { r.ws && r.ws.close(); } catch {}
  renderPeers();
}
function connectRoom(room) {
  const r = rooms.get(room); if (!r || dormant) return;
  if (room === "account" && !auth) return leaveRoom(room);
  const q = new URLSearchParams({ room, id: me.id, uid: me.uid, name: me.name, device: me.device });
  if (room === "account") q.set("token", auth.token);
  const ws = new WebSocket(`${wsBase}?${q}`);
  r.ws = ws;
  ws.onopen = () => { r.retry = 0; updateStatus(); clearInterval(r.ping); r.ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000); };
  ws.onmessage = (ev) => {
    if (ev.data === "pong") return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === "peers") { r.peers = new Map(m.peers.map((p) => [p.id, p])); renderPeers(); if (room.startsWith("grp:")) renderGroups(); }
    else if (m.type === "signal") onSignal(m.from, m.data);
    else if (m.type === "saves") window.PassalisSaves?.sync();
    else if (m.type === "code") window.PassalisCode?.sync();
  };
  ws.onclose = () => {
    clearInterval(r.ping);
    if (rooms.get(room) !== r || r.ws !== ws) return;
    r.peers.clear(); renderPeers(); updateStatus();
    r.timer = setTimeout(() => connectRoom(room), Math.min(15000, 800 * 2 ** r.retry++));
  };
}
function allPeers() {
  // Un même appareil (uid) n'apparaît qu'une fois : on garde sa connexion la plus récente
  const m = new Map(), byUid = new Map();
  for (const r of rooms.values()) for (const p of r.peers.values()) {
    if (p.uid === me.uid) continue; // moi-même dans un autre onglet
    if (p.uid) {
      const prev = byUid.get(p.uid);
      if (prev && prev.id !== p.id) { if ((prev.t || 0) >= (p.t || 0)) continue; m.delete(prev.id); }
      byUid.set(p.uid, p);
    }
    m.set(p.id, p);
  }
  return m;
}
function signal(to, data) {
  for (const r of rooms.values()) if (r.peers.has(to) && r.ws && r.ws.readyState === 1) { r.ws.send(JSON.stringify({ type: "signal", to, data })); return true; }
  return false;
}
function updateStatus() {
  const online = [...rooms.values()].some((r) => r.ws && r.ws.readyState === 1);
  const s = $("#status"); s.classList.toggle("off", !online);
  $("span", s).textContent = online ? "En ligne" : navigator.onLine ? "Connexion…" : "Hors ligne";
}
addEventListener("online", () => reconnectAll());
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reconnectAll(); });
function reconnectAll() { if (dormant) return; for (const [room, r] of rooms) if (!r.ws || r.ws.readyState > 1) { clearTimeout(r.timer); r.retry = 0; connectRoom(room); } }

/* ================= WebRTC ================= */
/* ---- Compte (relais TURN réservé aux connectés) ---- */
let auth = ls.get("auth", null); // { token, user }
const authHeaders = () => (auth?.token ? { Authorization: `Bearer ${auth.token}` } : {});
let iceCache = null;
async function iceServers() {
  if (iceCache && Date.now() < iceCache.until) return iceCache.servers;
  try {
    const j = await (await fetch("/api/ice", { headers: authHeaders(), cache: "no-store" })).json();
    if (auth && j.reason === "login") setAuth(null, true); // session expirée ou révoquée
    iceCache = { until: Date.now() + (j.turn ? 8 * 60e3 : 30 * 60e3), servers: j.iceServers, turn: !!j.turn };
  } catch { iceCache = { until: Date.now() + 60e3, servers: [{ urls: "stun:stun.cloudflare.com:3478" }], turn: false }; }
  updateRelayPill();
  return iceCache.servers;
}
function setAuth(a, expired) {
  auth = a; ls.set("auth", a); iceCache = null;
  // Les connexions existantes gardent leurs anciens serveurs ICE : on repart de zéro
  for (const c of [...conns.values()]) if (!c.dc || c.dc.readyState !== "open") c.destroy();
  if (expired) toast("Session expirée : reconnecte-toi pour utiliser le relais");
  updateRelayPill(); renderAccount(); window.PassalisSaves?.onAuth(); window.PassalisVault?.onAuth(); window.PassalisCode?.onAuth();
  if (a) { iceServers(); joinRoom("account"); refreshDevices().then(pollInbox); }
  else { leaveRoom("account"); ls.set("vault", null); myDevices = []; ls.set("myDevices", []); renderMine(); }
}
function updateRelayPill() {
  const on = !!auth && (!iceCache || iceCache.turn);
  const p = $("#relayPill"); p.classList.toggle("off", !on);
  $("span", p).textContent = on ? "Relais actif" : "Relais";
  p.title = on ? `Connecté : ${auth.user.email}` : "Se connecter pour transférer entre réseaux différents";
}
const conns = new Map();
class Conn {
  constructor(peerId, ice) {
    this.peerId = peerId; this.sid = rid(8); this.remoteSid = null;
    this.polite = me.id > peerId; this.makingOffer = false; this.ignoreOffer = false;
    this.dc = null; this.waiters = [];
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ice }));
    pc.onicecandidate = (e) => e.candidate && this.send({ candidate: e.candidate });
    pc.onnegotiationneeded = async () => {
      try { this.makingOffer = true; await pc.setLocalDescription(); this.send({ description: pc.localDescription }); }
      catch (e) { console.warn(e); } finally { this.makingOffer = false; }
    };
    pc.ondatachannel = (e) => this.setup(e.channel);
    pc.onconnectionstatechange = () => { if (["failed", "closed"].includes(pc.connectionState)) this.destroy(); };
  }
  send(data) { signal(this.peerId, { ...data, sid: this.sid }); }
  async onSignal({ description, candidate }) {
    const pc = this.pc;
    try {
      if (description) {
        const collision = description.type === "offer" && (this.makingOffer || pc.signalingState !== "stable");
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        await pc.setRemoteDescription(description);
        if (description.type === "offer") { await pc.setLocalDescription(); this.send({ description: pc.localDescription }); }
      } else if (candidate) {
        try { await pc.addIceCandidate(candidate); } catch (e) { if (!this.ignoreOffer) console.warn(e); }
      }
    } catch (e) { console.warn(e); }
  }
  setup(ch) {
    ch.binaryType = "arraybuffer"; ch.bufferedAmountLowThreshold = LOW_WATER; ch._rx = null;
    ch.onmessage = (e) => onChannelMessage(this, ch, e.data);
    ch.onopen = () => { if (!this.dc || this.dc.readyState !== "open") this.dc = ch; this.waiters.splice(0).forEach((w) => w.res(ch)); };
    ch.onclose = () => { if (this.dc === ch) this.dc = null; failRx(ch); };
    if (!this.dc) this.dc = ch;
    if (ch.readyState === "open") ch.onopen();
  }
  channel(timeout = 20000) {
    if (this.dc && this.dc.readyState === "open") return Promise.resolve(this.dc);
    if (!this.dc) this.setup(this.pc.createDataChannel("passalis", { ordered: true }));
    return new Promise((res, rej) => {
      const w = { res, rej }; this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); rej(new Error("timeout")); } }, timeout);
    });
  }
  destroy() {
    if (conns.get(this.peerId) === this) conns.delete(this.peerId);
    this.waiters.splice(0).forEach((w) => w.rej(new Error("closed")));
    try { this.pc.close(); } catch {}
  }
}
async function getConn(peerId) {
  let c = conns.get(peerId); if (c) return c;
  c = new Conn(peerId, await iceServers()); conns.set(peerId, c); return c;
}
const sigQueues = new Map();
function onSignal(from, data) {
  const q = (sigQueues.get(from) || Promise.resolve()).then(() => handleSignal(from, data)).catch((e) => console.warn(e));
  sigQueues.set(from, q);
}
async function handleSignal(from, data) {
  let c = conns.get(from);
  if (c && c.remoteSid && data.sid !== c.remoteSid) {
    if (data.description && data.description.type === "offer") { c.destroy(); c = null; } else return;
  }
  if (!c) c = await getConn(from);
  if (!c.remoteSid) c.remoteSid = data.sid;
  await c.onSignal(data);
}

/* ================= Code de sécurité (4 emojis tirés des empreintes DTLS) ================= */
const EMOJI = ["🦊","🐼","🐙","🦉","🐬","🦋","🐢","🦄","🍀","🌵","🌻","🍄","🌙","⭐","🔥","🌈","🍉","🍋","🍒","🥑","🍩","🍪","🧀","🎈","🎁","🎸","🎲","🚀","⚓","🔑","💎","🔔","🦁","🐸","🐝","🐳","🦀","🐧","🦒","🦓","🍇","🍍","🥕","🌽","🌂","⚡","🍓","🌊","🏀","🎯","🎨","📷","🧲","🧭","⏰","💡","🔭","🛸","🚲","⛵","🗿","🏰","🍔","🧩"];
async function securityCode(conn) {
  const fp = (sdp) => ((sdp || "").match(/a=fingerprint:\S+ (\S+)/) || [])[1] || "";
  const a = fp(conn.pc.localDescription?.sdp), b = fp(conn.pc.remoteDescription?.sdp);
  if (!a || !b) return "";
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode([a, b].sort().join("|"))));
  return [0, 1, 2, 3].map((i) => EMOJI[h[i] % 64]).join(" ");
}

/* ================= Protocole =================
   JSON : offer{tid,tkey,files} / answer{ok,resume,done} / file{i,offset} / end{i} / cancel / text
   binaire : morceaux du fichier en cours. tkey identifie un envoi à travers les reconnexions (reprise). */
const outgoing = new Map(), incoming = new Map();
const peerProgress = new Map(); // peerId -> 0..1 (anneau sur l'avatar)
let partials = ls.get("partials", {}); // tkey -> { uid, from, at, got:{i:octets}, done:[i] }
let saveT = null;
function savePartials() { const now = Date.now(); for (const k in partials) if (now - partials[k].at > 2 * 864e5) delete partials[k]; ls.set("partials", partials); }
function throttleSave() { if (!saveT) saveT = setTimeout(() => { saveT = null; savePartials(); }, 1500); }
let opfsP = null; const opfs = () => (opfsP ??= import("/lib/opfs.js"));
const storeName = (tkey, i) => `p-${tkey}-${i}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function onChannelMessage(conn, ch, data) {
  if (typeof data !== "string") {
    const rx = ch._rx; if (!rx) return;
    const u8 = new Uint8Array(data);
    rx.buf.push(u8); rx.bufLen += u8.byteLength; rx.st.done += u8.byteLength;
    if (rx.bufLen >= BLOCK) flushRx(rx);
    rx.st.ui.progress(rx.st.done, rx.st.total); setPeerProgress(conn.peerId, rx.st.done / rx.st.total);
    return;
  }
  let m; try { m = JSON.parse(data); } catch { return; }
  const peer = allPeers().get(conn.peerId) || { name: "Un appareil", device: "appareil" };
  switch (m.t) {
    case "offer": return askIncoming(conn, ch, m, peer);
    case "answer": return outgoing.get(m.tid)?.answer(m);
    case "asking": return outgoing.get(m.tid)?.asking?.();
    case "ack": return outgoing.get(m.tid)?.ack?.(true);
    case "text": return receiveText(m.text, peer);
    case "cancel": {
      const o = outgoing.get(m.tid); if (o) { o.cancelled = true; o.answer && o.answer({ ok: false }); o.ui?.state("Annulé par le destinataire", "err"); }
      const st = incoming.get(m.tid); if (st) { st.ui.state("Annulé par l'expéditeur", "err"); dropPartial(st.tkey, st.files.length); endIncoming(m.tid, ch, conn.peerId); }
      return;
    }
  }
  const st = incoming.get(m.tid); if (!st) return;
  if (m.t === "file") startRx(ch, st, m.i, m.offset || 0);
  else if (m.t === "end") finishRx(ch, st, m.i, conn);
}
function startRx(ch, st, i, offset) {
  const name = storeName(st.tkey, i);
  const sinkP = opfs().then((o) => o.openSink(name)).then(async (s) => { if (s.size !== offset) await s.truncate(offset); return s; });
  ch._rx = { st, i, name, offset, buf: [], bufLen: 0, sinkP, chain: sinkP.then(() => {}) };
}
function flushRx(rx) {
  if (!rx.bufLen) return rx.chain;
  const out = new Uint8Array(rx.bufLen); let o = 0;
  for (const b of rx.buf) { out.set(b, o); o += b.byteLength; }
  const at = rx.offset; rx.offset += rx.bufLen; rx.buf = []; rx.bufLen = 0;
  rx.chain = rx.chain.then(async () => {
    await (await rx.sinkP).write(at, out);
    const p = partials[rx.st.tkey]; if (p) { p.got[rx.i] = at + out.byteLength; p.at = Date.now(); throttleSave(); }
  }).catch((e) => { rx.err = e; });
  return rx.chain;
}
async function finishRx(ch, st, i, conn) {
  const rx = ch._rx; if (!rx || rx.st !== st || rx.i !== i) return;
  ch._rx = null;
  try {
    await flushRx(rx);
    if (rx.err) throw rx.err;
    await (await rx.sinkP).close();
    const meta = st.files[i];
    const file = await (await opfs()).getFile(rx.name, meta.name, meta.type || "application/octet-stream", meta.lastModified);
    const p = partials[st.tkey]; if (p) { if (!p.done.includes(i)) p.done.push(i); delete p.got[i]; savePartials(); }
    addReceived({ id: rid(12), file, store: rx.name, from: st.from, at: Date.now() }, true);
  } catch (e) { st.ui.state("Erreur d'écriture : " + (e.message || e), "err"); endIncoming(st.tid, ch, conn.peerId); return; }
  const p = partials[st.tkey];
  if (!p || st.files.every((_, k) => p.done.includes(k))) {
    delete partials[st.tkey]; savePartials();
    try { ch.send(JSON.stringify({ t: "ack", tid: st.tid, n: st.files.length })); } catch {}
    st.ui.done("Reçu"); endIncoming(st.tid, ch, conn.peerId); haptic([20, 40, 20]);
    receivedSummary(st.files.length, st.from);
    notify(`${st.files.length > 1 ? st.files.length + " fichiers reçus" : "Fichier reçu"} de ${st.from}`, st.files.map((f) => f.name).join(", "));
  }
}
function endIncoming(tid, ch, peerId) {
  if (incoming.delete(tid)) busy(-1);
  if (ch && ch._rx && ch._rx.st.tid === tid) ch._rx = null;
  setPeerProgress(peerId, null);
}
async function dropPartial(tkey, n) {
  const p = partials[tkey]; delete partials[tkey]; savePartials();
  const o = await opfs();
  for (let i = 0; i < n; i++) if (!p || !p.done.includes(i)) o.remove(storeName(tkey, i));
}
function failRx(ch) {
  const rx = ch._rx; if (rx) { flushRx(rx); ch._rx = null; }
  for (const [tid, st] of incoming) if (st.ch === ch) {
    st.ui.state("Interrompu — reprise automatique si l'expéditeur revient", "err");
    endIncoming(tid, ch, st.peerId);
  }
}

/* ---- Demandes entrantes ---- */
let flashT = null;
function flashTitle(msg) {
  const base = document.title; let on = false; clearInterval(flashT);
  flashT = setInterval(() => { document.title = (on = !on) ? msg : base; }, 1000);
  const stop = () => { if (document.visibilityState === "visible") { clearInterval(flashT); document.title = base; document.removeEventListener("visibilitychange", stop); } };
  document.addEventListener("visibilitychange", stop);
}
const askQueue = [];
function askIncoming(conn, ch, m, peer) {
  const total = m.files.reduce((a, f) => a + f.size, 0);
  const p = m.tkey && partials[m.tkey];
  if (p && (!p.uid || p.uid === peer.uid)) return acceptIncoming(conn, ch, m, peer, total); // reprise : déjà accepté
  if (peer.uid && (trusted[peer.uid] || isMyDevice(peer.uid))) return acceptIncoming(conn, ch, m, peer, total);
  askQueue.push({ conn, ch, m, peer, total });
  try { ch.send(JSON.stringify({ t: "asking", tid: m.tid })); } catch {}
  if (askQueue.length === 1) showAsk();
  if (document.visibilityState !== "visible") flashTitle(`📥 ${peer.name} veut t'envoyer…`);
  notify(`${peer.name} veut t'envoyer ${m.files.length > 1 ? m.files.length + " fichiers" : "un fichier"}`, `${fmtSize(total)} · touche pour répondre`);
}
function acceptIncoming(conn, ch, m, peer, total) {
  const tkey = m.tkey || m.tid;
  const p = (partials[tkey] ||= { uid: peer.uid || "", from: peer.name, at: Date.now(), got: {}, done: [] });
  p.at = Date.now(); savePartials();
  const doneBytes = p.done.reduce((a, i) => a + (m.files[i]?.size || 0), 0) + Object.values(p.got).reduce((a, b) => a + b, 0);
  const st = { tid: m.tid, tkey, files: m.files, total, done: doneBytes, ch, from: peer.name, peerId: conn.peerId, ui: null };
  st.ui = transferItem("in", peer, m.files, doneBytes ? "Reprise…" : "Réception…", () => {
    try { ch.send(JSON.stringify({ t: "cancel", tid: m.tid })); } catch {}
    st.ui.state("Annulé", "err"); dropPartial(tkey, m.files.length); endIncoming(m.tid, ch, conn.peerId);
  });
  st.ui.start(doneBytes);
  incoming.set(m.tid, st);
  busy(1);
  ch.send(JSON.stringify({ t: "answer", tid: m.tid, ok: true, resume: p.got, done: p.done }));
}
function showAsk() {
  const q = askQueue[0]; if (!q) return;
  const { conn, ch, m, peer, total } = q;
  $("#inAv").innerHTML = deviceIcon(peer.device);
  $("#inTitle").textContent = `${peer.name} veut t'envoyer ${m.files.length > 1 ? m.files.length + " fichiers" : "un fichier"}`;
  $("#inSub").textContent = `${fmtSize(total)} · ${DEVICE_LABEL[peer.device] || ""}`;
  $("#inCode").classList.add("hidden");
  securityCode(conn).then((c) => { if (c && askQueue[0] === q) { $("#inCodeVal").textContent = c; $("#inCode").classList.remove("hidden"); } });
  $("#inFiles").innerHTML = m.files.slice(0, 200).map((f) => `<li><span>${esc(f.name)}</span><span>${fmtSize(f.size)}</span></li>`).join("") + (m.files.length > 200 ? `<li><span>… et ${m.files.length - 200} autres</span><span></span></li>` : "");
  $("#inTrust").checked = false;
  $("#inTrust").parentElement.classList.toggle("hidden", !peer.uid);
  const dlg = $("#dlgIncoming");
  const done = (ok) => {
    dlg.onclose = null; if (dlg.open) dlg.close();
    if (ch.readyState === "open") {
      if (ok) {
        if ($("#inTrust").checked && peer.uid) { trusted[peer.uid] = peer.name; ls.set("trusted", trusted); renderPeers(); }
        acceptIncoming(conn, ch, m, peer, total);
      } else ch.send(JSON.stringify({ t: "answer", tid: m.tid, ok: false }));
    }
    askQueue.shift(); showAsk();
  };
  $("#inYes").onclick = () => done(true);
  $("#inNo").onclick = () => done(false);
  dlg.onclose = () => done(false);
  if (!dlg.open) dlg.showModal();
  haptic([30, 60, 30]);
}

/* ---- Préparation des photos (HEIC → JPEG, optimisation) ---- */
const APPLE = ["iphone", "ipad", "mac"];
const isHeic = (f) => /image\/hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);
const convCache = new WeakMap();
async function decodeImage(f) {
  try { return await createImageBitmap(f); }
  catch {
    const url = URL.createObjectURL(f);
    try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  }
}
async function convertImage(f, toJpeg, optimize) {
  const isImg = f.type.startsWith("image/") || isHeic(f);
  if (!isImg || /gif|svg/i.test(f.type)) return f;
  const opt = optimize && f.size > 1.5e6;
  if (!(toJpeg && isHeic(f)) && !opt) return f;
  const ck = `${toJpeg}|${opt}`; const cached = convCache.get(f); if (cached && cached[ck]) return cached[ck];
  const bmp = await decodeImage(f);
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
  let s = Math.min(1, Math.sqrt(16e6 / (w * h))); // limite des canvas iOS
  if (opt) s = Math.min(s, 2560 / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", opt ? 0.85 : 0.92));
  if (!blob || (!isHeic(f) && blob.size >= f.size)) return f;
  const out = new File([blob], f.name.replace(/\.(heic|heif|png|webp|jpe?g)$/i, "") + ".jpg", { type: "image/jpeg", lastModified: f.lastModified });
  convCache.set(f, { ...(cached || {}), [ck]: out });
  return out;
}
const videoCache = new WeakMap();
async function prepareFiles(files, peer, ui) {
  const toJpeg = settings.heic !== false && !APPLE.includes(peer.device);
  const optimize = !!settings.optimize;
  const vids = NATIVE && settings.compressVideo && files.some((f) => f.type.startsWith("video/") && f.size > 8e6);
  if (!optimize && !vids && !(toJpeg && files.some(isHeic))) return files;
  const out = [];
  for (const f of files) {
    if (vids && f.type.startsWith("video/") && f.size > 8e6) {
      try {
        let c = videoCache.get(f);
        if (!c) { c = (await nat()).compressVideo(f, 720, (t) => ui && ui.state(t)); videoCache.set(f, c); }
        const v = await c; out.push(v.size < f.size ? v : f); continue;
      } catch (e) { videoCache.delete(f); toast("Compression impossible, envoi de l'original"); out.push(f); continue; }
    }
    out.push(await convertImage(f, toJpeg, optimize).catch(() => f));
  }
  return out;
}

/* ---- Envoi (avec reprise automatique) ---- */
const finalErr = (msg) => Object.assign(new Error(msg), { final: true });
async function sendFiles(peerId, files) {
  files = [...files].filter(Boolean);
  if (!files.length) return;
  const peer = allPeers().get(peerId) || { name: "appareil", device: "appareil" };
  const peerUid = peer.uid;
  const tkey = rid(16);
  const o = { cancelled: false, answer: null, ui: null, dc: null, tid: null };
  const ui = (o.ui = transferItem("out", peer, files, "Préparation…", () => {
    o.cancelled = true; o.answer && o.answer({ ok: false });
    try { o.dc && o.dc.send(JSON.stringify({ t: "cancel", tid: o.tid })); } catch {}
    ui.state("Annulé", "err"); setPeerProgress(peerId, null);
  }));
  busy(1);
  try {
    const prepared = await prepareFiles(files, peer, ui);
    if (prepared !== files && prepared.some((f, i) => f !== files[i])) ui.relabel(prepared);
    files = prepared;
    for (let attempt = 0; ; attempt++) {
      try { await sendAttempt(peerId, files, tkey, o, ui, peer); break; }
      catch (e) {
        if (o.cancelled || e.final || attempt >= 8) throw e;
        ui.state("Connexion perdue — reprise automatique…");
        conns.get(peerId)?.destroy(); setPeerProgress(peerId, null);
        await sleep(1500);
        const deadline = Date.now() + 90000; let np = null;
        while (!np && Date.now() < deadline && !o.cancelled) {
          for (const p of allPeers().values()) if ((peerUid && p.uid === peerUid) || p.id === peerId) { np = p; break; }
          if (!np) await sleep(1000);
        }
        if (o.cancelled) return;
        if (!np) throw finalErr(`${peer.name} est injoignable — l'envoi reprendra si tu le relances`);
        peerId = np.id;
      }
    }
    if (!o.cancelled) { ui.done(o.acked ? `Bien reçu par ${peer.name}` : "Envoyé"); haptic(25); }
  } catch (e) {
    if (!o.cancelled) { ui.state(e.message || "Erreur", "err"); toast(e.message || "Erreur de transfert"); }
  } finally {
    busy(-1); setPeerProgress(peerId, null);
  }
}
async function sendAttempt(peerId, files, tkey, o, ui, peer) {
  const tid = (o.tid = rid(12));
  outgoing.set(tid, o);
  try {
    const total = files.reduce((a, f) => a + f.size, 0);
    const conn = await getConn(peerId);
    let dc;
    try { dc = await conn.channel(); }
    catch {
      conn.destroy();
      if (!auth && !o.everConnected) { openAccount("relay"); throw finalErr(`${peer.name} est sur un autre réseau : connecte-toi pour utiliser le relais`); }
      throw new Error(`Connexion impossible avec ${peer.name}`);
    }
    o.dc = dc; o.everConnected = true;
    const code = await securityCode(conn).catch(() => "");
    ui.state(`En attente de ${peer.name}…`); ui.code(code);
    o.asking = () => ui.state(`${peer.name} doit accepter sur son écran…`);
    const slow = setTimeout(() => { if (o.answer) ui.state(`Toujours pas de réponse : Passalis est-il ouvert et au premier plan sur ${peer.name} ?`); }, 20000);
    const ans = await new Promise((res) => {
      o.answer = res;
      dc.addEventListener("close", () => res({ lost: true }), { once: true });
      dc.send(JSON.stringify({ t: "offer", tid, tkey, files: files.map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, type: f.type, lastModified: f.lastModified })) }));
    });
    o.answer = null; clearTimeout(slow);
    if (o.cancelled) throw finalErr("Annulé");
    if (ans.lost) throw new Error("Connexion perdue");
    if (!ans.ok) throw finalErr("Refusé");
    const maxMsg = Math.min(CHUNK, conn.pc.sctp?.maxMessageSize || CHUNK);
    const done = new Set(ans.done || []), resume = ans.resume || {};
    let sent = 0;
    files.forEach((f, i) => { sent += done.has(i) ? f.size : Math.min(f.size, resume[i] || 0); });
    ui.state(sent ? "Reprise…" : "Envoi…"); ui.start(sent);
    const acked = new Promise((res) => { o.ack = res; });
    for (let i = 0; i < files.length; i++) {
      if (done.has(i)) continue;
      const f = files[i];
      const start = Math.min(f.size, resume[i] || 0);
      dc.send(JSON.stringify({ t: "file", tid, i, offset: start }));
      for (let off = start; off < f.size; off += BLOCK) {
        const buf = await f.slice(off, off + BLOCK).arrayBuffer();
        for (let k = 0; k < buf.byteLength; k += maxMsg) {
          if (o.cancelled) throw finalErr("Annulé");
          if (dc.readyState !== "open") throw new Error("Connexion perdue");
          if (dc.bufferedAmount > HIGH_WATER) await drained(dc);
          const part = buf.slice(k, k + maxMsg);
          dc.send(part); sent += part.byteLength;
        }
        const d = sent - dc.bufferedAmount; ui.progress(d, total); setPeerProgress(peerId, d / total);
      }
      dc.send(JSON.stringify({ t: "end", tid, i }));
    }
    while (dc.bufferedAmount > 0 && !o.cancelled) {
      if (dc.readyState !== "open") throw new Error("Connexion perdue");
      const d = sent - dc.bufferedAmount; ui.progress(d, total); setPeerProgress(peerId, d / total);
      await sleep(150);
    }
    ui.progress(total, total); ui.state(`Envoyé — confirmation de ${peer.name}…`);
    o.acked = await Promise.race([acked, sleep(30000).then(() => false)]);
  } finally { outgoing.delete(tid); }
}
function drained(dc) {
  return new Promise((res) => {
    const h = () => { dc.removeEventListener("bufferedamountlow", h); dc.removeEventListener("close", h); res(); };
    dc.addEventListener("bufferedamountlow", h); dc.addEventListener("close", h);
  });
}
async function sendText(peerId, text) {
  const peer = allPeers().get(peerId) || { name: "appareil" };
  try {
    const conn = await getConn(peerId);
    const dc = await conn.channel();
    dc.send(JSON.stringify({ t: "text", text }));
    toast(`Texte envoyé à ${peer.name}`); haptic(20);
  } catch {
    conns.get(peerId)?.destroy();
    if (!auth) { openAccount("relay"); toast(`${peer.name} est sur un autre réseau : connecte-toi pour utiliser le relais`); }
    else toast(`Connexion impossible avec ${peer.name}`);
  }
}
function receiveText(text, peer) {
  text = String(text || "").slice(0, 100000);
  addReceived({ id: rid(12), text, from: peer.name, at: Date.now() }, true);
  notify(`Texte de ${peer.name}`, text.slice(0, 120));
  haptic([20, 40, 20]);
  if (settings.clipSync && peer.uid && isMyDevice(peer.uid) && navigator.clipboard?.writeText) {
    lastClip = text; ls.set("lastClip", text);
    navigator.clipboard.writeText(text).then(() => toast(`📋 Presse-papiers reçu de ${peer.name}`), () => showTextIn(text, peer.name));
    return;
  }
  showTextIn(text, peer.name);
}
function linkify(t) { return esc(t).replace(/\bhttps?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`); }
function showTextIn(text, from) {
  $("#textInTitle").textContent = `Texte de ${from}`;
  $("#textInBody").innerHTML = linkify(text);
  $("#textInCopy").onclick = () => copy(text);
  if (!$("#dlgTextIn").open) $("#dlgTextIn").showModal();
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Copié ✓"); }
  catch { const ta = document.createElement("textarea"); ta.value = text; document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("Copié ✓"); }
}

/* ================= Notifications ================= */
async function notify(title, body) {
  if (NATIVE) { if (document.visibilityState !== "visible") nat().then((n) => n.P.notify({ title, body })).catch(() => {}); return; }
  if (document.visibilityState === "visible" || !settings.notif || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opt = { body, icon: "/icon-192.png", badge: "/icon-192.png", tag: "passalis", renotify: true };
    if (reg) reg.showNotification(title, opt); else new Notification(title, opt);
  } catch {}
}

/* ================= Rejoindre en un scan (aucun appareil visible) ================= */
function ensureMyCode() {
  if (!myCode) { myCode = genCode(); sessionStorage.setItem("ps-code", myCode); }
  if (!rooms.has(myCode)) joinRoom(myCode);
  return myCode;
}
function quickJoinHtml() {
  const c = ensureMyCode(), url = `${location.origin}/?c=${c}`;
  let img = ""; try { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); img = qr.createImgTag(4, 0); } catch {}
  return `<span class="qj"><span class="qj-qr">${img}</span><span class="qj-txt"><b>Aucun appareil visible ?</b><br>Scanne ce QR avec l'autre appareil (appareil photo), ou tape le code <b class="qj-code">${c.replace(/(\d{3})(\d{3})/, "$1 $2")}</b> dans <i>Appairer</i> : il apparaît aussitôt, même sur un autre réseau.<br><button class="link-btn" id="qjCopy">Copier le lien</button> · <button class="link-btn" id="qjPair">Scanner le QR d'un autre appareil</button></span></span>`;
}
function wireQuickJoin() {
  const c = $("#qjCopy"); if (c) c.onclick = () => copy(`${location.origin}/?c=${myCode}`);
  const p = $("#qjPair"); if (p) p.onclick = () => { $("#btnPair").click(); if (navigator.mediaDevices?.getUserMedia) setTimeout(() => $("#btnScan").click(), 250); };
}

/* ================= Rendu des appareils ================= */
function renderPeers() {
  const box = $("#peers");
  const peers = [...allPeers().values()].sort((a, b) => a.name.localeCompare(b.name));
  const n = peers.length;
  $("#hint").innerHTML = n
    ? `Touche un appareil pour lui envoyer quelque chose${n > 1 ? ` · <button class="link-btn" id="btnMulti">Choisir plusieurs</button>` : ""}.`
    : (() => { try { return quickJoinHtml(); } catch { return `Recherche des appareils… Ouvre <b>Passalis</b> sur un autre appareil, ou touche <b>Appairer</b>.`; } })();
  if (!n) try { wireQuickJoin(); } catch {}
  $("#netInfo").textContent = n ? `${n} appareil${n > 1 ? "s" : ""} visible${n > 1 ? "s" : ""}` : "";
  const existing = new Map($$(".peer", box).map((el) => [el.dataset.id, el]));
  peers.forEach((p, i) => {
    const inner = n > 8 && i >= 8;
    const ringN = n > 8 ? (inner ? n - 8 : 8) : n;
    const idx = inner ? i - 8 : i;
    const start = ringN === 1 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / ringN;
    const ang = start + (idx / ringN) * Math.PI * 2 + (inner ? Math.PI / ringN : 0);
    const r = inner ? 26 : 39;
    let el = existing.get(p.id);
    if (!el) { el = document.createElement("button"); el.className = "peer"; el.dataset.id = p.id; box.append(el); }
    existing.delete(p.id);
    el.style.left = 50 + r * Math.cos(ang) + "%";
    el.style.top = 50 + r * Math.sin(ang) + "%";
    el.title = `Envoyer à ${p.name}`;
    const prog = peerProgress.get(p.id);
    el.innerHTML = `<span class="av">${deviceIcon(p.device)}</span>
      ${prog != null ? `<svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" stroke-dasharray="188.5" stroke-dashoffset="${188.5 * (1 - prog)}"/></svg>` : ""}
      ${p.uid && trusted[p.uid] ? `<span class="trusted-dot" title="Appareil de confiance">${I.check}</span>` : ""}
      <span class="nm">${esc(p.name)}</span><span class="dv">${esc(DEVICE_LABEL[p.device] || p.device)}</span>`;
  });
  existing.forEach((el) => el.remove());
  if (typeof renderMine === "function") try { renderMine(); } catch {}
  const bm = $("#btnMulti"); if (bm) bm.onclick = () => setSelectMode(true);
  if (selectMode) { [...selected].forEach((id) => { if (!allPeers().has(id)) selected.delete(id); }); renderMulti(); }
}
function setPeerProgress(peerId, v) {
  if (v == null) peerProgress.delete(peerId); else peerProgress.set(peerId, Math.max(0, Math.min(1, v)));
  const el = $(`.peer[data-id="${CSS.escape(peerId)}"]`); if (!el) return;
  let ring = $(".ring", el);
  if (v == null) { ring && ring.remove(); return; }
  if (!ring) { el.querySelector(".av").insertAdjacentHTML("afterend", '<svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" stroke-dasharray="188.5" stroke-dashoffset="188.5"/></svg>'); ring = $(".ring", el); }
  ring.firstElementChild.setAttribute("stroke-dashoffset", 188.5 * (1 - peerProgress.get(peerId)));
}
function renderMe() {
  $("#meAv").innerHTML = deviceIcon(me.device);
  $("#meName").textContent = me.name;
  $("#meDevice").textContent = "Toi · " + (DEVICE_LABEL[me.device] || "");
}

/* ================= Liste des transferts ================= */
function transferItem(dir, peer, files, stateText, onCancel) {
  $("#transfersWrap").classList.remove("hidden");
  const el = document.createElement("div"); el.className = "item";
  const label = files.length > 1 ? `${files.length} fichiers` : (files[0].webkitRelativePath || files[0].name);
  const total = files.reduce((a, f) => a + f.size, 0);
  el.innerHTML = `<span class="av sm">${deviceIcon(peer.device)}</span>
    <div class="info"><div class="t">${dir === "out" ? "→" : "←"} ${esc(peer.name)} · ${esc(label)}</div>
    <div class="s"><span class="st">${esc(stateText)}</span> · <span class="sz">${fmtSize(total)}</span> <span class="pc"></span></div><div class="bar"><i></i></div></div>
    <div class="btns"><button class="ghost mini" title="Annuler">${I.x}</button></div>`;
  const btn = $(".btns button", el);
  btn.onclick = () => { btn.remove(); onCancel(); };
  $("#transfers").prepend(el);
  let last = 0, t0 = 0, speed = 0, lastDone = 0, lastT = 0, t0base = 0, totalSize = total;
  const finish = (cls) => { $(".btns", el).innerHTML = ""; el.classList.add(cls); setTimeout(() => { el.remove(); if (!$("#transfers").children.length) $("#transfersWrap").classList.add("hidden"); }, cls === "done" ? 3000 : 6000); };
  return {
    start: (base = 0) => { t0 = lastT = performance.now(); lastDone = base; t0base = base; },
    code: (c) => { if (!c) return; let el2 = $(".code-line", el); if (!el2) { $(".info", el).insertAdjacentHTML("beforeend", '<div class="code-line"></div>'); el2 = $(".code-line", el); } el2.innerHTML = `Code de sécurité <b>${esc(c)}</b> · identique sur l'autre écran ?`; },
    relabel: (fs) => { const t = $(".t", el); const lbl = fs.length > 1 ? `${fs.length} fichiers` : fs[0].name; t.textContent = t.textContent.replace(/·.*$/, "· " + lbl); totalSize = fs.reduce((a, f) => a + f.size, 0); $(".sz", el).textContent = fmtSize(totalSize); },
    state: (t, kind) => { $(".st", el).textContent = t; if (kind === "err") finish("err"); },
    done: (t) => {
      $(".st", el).textContent = t + " ✓"; $(".bar i", el).style.width = "100%";
      const secs = (performance.now() - (t0 || performance.now())) / 1000;
      $(".pc", el).textContent = secs > 0.5 ? `· ${fmtSize((totalSize - t0base) / secs)}/s en moyenne` : "";
      const cl = $(".code-line", el); if (cl) cl.remove();
      finish("done");
    },
    progress: (done, tot) => {
      const now = performance.now(); if (!t0) t0 = lastT = now;
      if (now - last < 200 && done < tot) return;
      if (now - lastT > 300) { const inst = ((done - lastDone) / (now - lastT)) * 1000; speed = speed ? speed * 0.7 + inst * 0.3 : inst; lastDone = done; lastT = now; }
      last = now;
      const p = tot ? Math.max(0, Math.min(100, (done / tot) * 100)) : 100;
      $(".bar i", el).style.width = p + "%";
      $(".pc", el).textContent = `· ${Math.floor(p)} %` + (speed > 0 ? ` · ${fmtSize(speed)}/s · reste ${fmtTime((tot - done) / speed)}` : "");
    },
  };
}

/* ================= Reçus (historique IndexedDB, fichiers sur disque via OPFS) ================= */
const received = []; // {id, file?, store?, text?, from, at, url?}
let db = null;
function openDB() {
  return new Promise((res) => {
    try {
      const r = indexedDB.open("passalis", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("received", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch { res(null); }
  });
}
function dbTx(mode, fn) {
  if (!db) return Promise.resolve();
  return new Promise((res) => { try { const tx = db.transaction("received", mode); const r = fn(tx.objectStore("received")); tx.oncomplete = () => res(r && r.result); tx.onerror = () => res(); } catch { res(); } });
}
async function markSavedDB(e) {
  if (!settings.history || !db) return;
  try { const r = await dbTx("readonly", (s) => s.get(e.id)); if (r) { r.saved = true; r.uri = e.uri; r.where = e.where; await dbTx("readwrite", (s) => s.put(r)); } } catch {}
}
async function saveEntry(e) {
  if (!settings.history) return;
  const rec = { id: e.id, from: e.from, at: e.at, saved: !!e.saved, uri: e.uri, where: e.where };
  if (e.text != null) rec.text = e.text;
  else {
    rec.name = e.file.name; rec.type = e.file.type; rec.lastModified = e.file.lastModified;
    if (e.store && (await opfs()).persistent()) rec.store = e.store; else rec.blob = e.file;
  }
  await dbTx("readwrite", (s) => s.put(rec));
  if (received.length > HISTORY_MAX) {
    const old = received.splice(HISTORY_MAX);
    await dbTx("readwrite", (s) => old.forEach((o) => s.delete(o.id)));
    const o = await opfs(); old.forEach((x) => { x.store && o.remove(x.store); x.url && URL.revokeObjectURL(x.url); $(`#received .item[data-id="${x.id}"]`)?.remove(); });
  }
}
async function loadHistory() {
  db = await openDB();
  const o = await opfs(); await o.available();
  const keep = new Set();
  if (settings.history) {
    const all = (await dbTx("readonly", (s) => s.getAll())) || [];
    for (const r of all.sort((a, b) => a.at - b.at).slice(-HISTORY_MAX)) {
      const e = { id: r.id, from: r.from, at: r.at, saved: !!r.saved, uri: r.uri, where: r.where };
      if (r.text != null) e.text = r.text;
      else if (r.store) { try { e.file = await o.getFile(r.store, r.name, r.type, r.lastModified); e.store = r.store; keep.add(r.store); } catch { continue; } }
      else e.file = new File([r.blob], r.name, { type: r.type || "" });
      addReceived(e, false);
    }
  }
  // Ménage : fichiers sur disque orphelins (hors reprises en cours)
  for (const tk in partials) for (let i = 0; i < 1000; i++) keep.add(storeName(tk, i));
  for (const n of await o.list().catch(() => [])) if (!keep.has(n)) o.remove(n);
}
function extOf(n) { const m = /\.([a-z0-9]{1,5})$/i.exec(n); return m ? m[1] : ""; }
function addReceived(e, persist) {
  received.unshift(e);
  if (persist) saveEntry(e);
  const el = document.createElement("div"); el.className = "item" + (persist ? " fresh" : ""); el.dataset.id = e.id;
  if (persist) freshCount++;
  if (e.text != null) {
    el.innerHTML = `<span class="thumb">${I.text}</span>
      <div class="info"><div class="t">${esc(e.text.slice(0, 120))}</div><div class="s">Texte · ${esc(e.from)} · <span class="ago">${fmtAgo(e.at)}</span></div></div>
      <div class="btns"><button class="ghost mini cp" title="Copier">${I.copy}</button></div>`;
    $(".cp", el).onclick = () => copy(e.text);
    $(".thumb", el).onclick = $(".info", el).onclick = () => showTextIn(e.text, e.from);
  } else {
    const f = e.file; e.url = URL.createObjectURL(f);
    const isImg = f.type.startsWith("image/") && !isHeic(f), isVid = f.type.startsWith("video/");
    const thumb = isImg && f.size < 30e6 ? `<img class="thumb" src="${e.url}" alt="" loading="lazy">` : isVid ? `<video class="thumb" src="${e.url}#t=0.1" muted playsinline preload="metadata"></video>` : `<span class="thumb">${esc(extOf(f.name) || "fichier")}</span>`;
    el.innerHTML = `${thumb}
      <div class="info"><div class="t">${esc(f.name)}</div><div class="s">${fmtSize(f.size)} · ${esc(e.from)} · <span class="ago">${fmtAgo(e.at)}</span></div></div>
      <div class="btns">${canShareFiles([f]) ? `<button class="ghost mini sh" title="Partager / enregistrer dans Photos">${I.share}</button>` : ""}${NATIVE ? `<button class="ghost mini op hidden" title="Ouvrir le fichier">${I.open}</button><button class="ghost mini fo hidden" title="Ouvrir le dossier">${I.folder}</button>` : ""}<button class="mini dl" title="Enregistrer">${I.down}</button></div>`;
    const dl = $(".dl", el);
    const op = $(".op", el), fo = $(".fo", el);
    const showOpen = () => { if (e.uri) { op?.classList.remove("hidden"); fo?.classList.remove("hidden"); } };
    if (op) op.onclick = () => openSaved(e, "file");
    if (fo) fo.onclick = () => openSaved(e, "folder");
    const markSaved = (store, r) => {
      if (r && r.uri) { e.uri = r.uri; e.where = r.where; }
      showOpen();
      dl.innerHTML = I.check; dl.title = "Déjà enregistré"; dl.classList.add("saved");
      if (store && !e.saved) { e.saved = true; markSavedDB(e); renderReceivedHead(); }
    };
    if (e.saved) markSaved(false);
    dl.onclick = async () => {
      if (e.saved && !confirm("Ce fichier est déjà enregistré sur l'appareil. L'enregistrer une deuxième fois ?")) return;
      const r = await download(f, e.url); if (r !== false) markSaved(true, r);
    };
    e.autoSaving = null;
    if (persist && NATIVE && settings.autoSave !== false) {
      e.autoSaving = nat().then((n) => n.saveToDevice(f)).then((r) => markSaved(true, r), (err) => { e.autoSaving = null; toast("Enregistrement auto impossible : " + (err.message || err)); });
    }
    const sh = $(".sh", el); if (sh) sh.onclick = () => shareFiles([f]);
    $(".thumb", el).onclick = () => view(e);
  }
  $("#received").prepend(el);
  renderReceivedHead();
}
let freshCount = 0, freshT = null;
function renderReceivedHead() {
  $("#receivedWrap").classList.toggle("hidden", received.length === 0);
  $("#recvCount").innerHTML = received.length ? `(${received.length})${freshCount ? ` <span class="newbadge">${freshCount} nouveau${freshCount > 1 ? "x" : ""}</span>` : ""}` : "";
  if (freshCount && document.visibilityState === "visible" && curTab === "recv") { clearTimeout(freshT); freshT = setTimeout(clearFresh, 8000); }
  $("#recvEmpty").classList.toggle("hidden", received.length > 0);
  if (typeof updateBadges === "function") try { updateBadges(); } catch {}
  $("#btnSaveAll").classList.toggle("hidden", !received.some((e) => e.file && !e.saved && !e.autoSaving));
}
const canShareFiles = (files) => { if (NATIVE) return true; try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; } };
async function shareFiles(files) {
  if (NATIVE) { try { await (await nat()).shareNative(files); } catch (e) { toast("Partage impossible : " + e.message); } return; }
  try { await navigator.share({ files }); } catch (e) { if (e.name !== "AbortError") toast("Partage impossible"); }
}
async function download(file, url) {
  if (NATIVE) {
    try { const r = await (await nat()).saveToDevice(file); toast(`Enregistré dans ${r.where === "galerie" ? "la Galerie › Passalis" : "Téléchargements › Passalis"} ✓`); return r || true; }
    catch (e) { toast("Échec de l'enregistrement : " + (e.message || e)); return false; }
  }
  const a = document.createElement("a");
  a.href = url || URL.createObjectURL(file); a.download = file.name.split("/").pop(); a.rel = "noopener";
  document.body.append(a); a.click(); a.remove();
}
async function openSaved(e, what) {
  try {
    const n = await nat();
    if (what === "file") await n.P.openUri({ uri: e.uri, mime: e.file?.type || "*/*" });
    else await n.P.openFolder({ where: e.where || "", mime: e.file?.type || "" });
  } catch (err) {
    const m = String(err && err.message || err);
    if (/not implemented|unimplemented|n'existe|not a function/i.test(m)) { toast("Cette fonction demande la dernière version de l'appli Android."); checkUpdates(); $("#updBanner").scrollIntoView({ behavior: "smooth" }); } else toast(m);
  }
}
function view(e) {
  const f = e.file, body = $("#viewBody");
  if (f.type.startsWith("image/")) body.innerHTML = `<img src="${e.url}" alt="">`;
  else if (f.type.startsWith("video/")) body.innerHTML = `<video src="${e.url}" controls autoplay playsinline></video>`;
  else if (f.type.startsWith("audio/")) body.innerHTML = `<audio src="${e.url}" controls autoplay></audio>`;
  else if (f.type === "application/pdf" || f.type.startsWith("text/")) { window.open(e.url, "_blank"); return; }
  else { download(f, e.url); return; }
  $("#viewName").textContent = f.name;
  $("#viewBtns").innerHTML = `${canShareFiles([f]) ? `<button class="ghost mini vsh">${I.share}</button>` : ""}<button class="mini vdl">${I.down}</button>`;
  $(".vdl", $("#viewBtns")).onclick = () => download(f, e.url);
  const vs = $(".vsh", $("#viewBtns")); if (vs) vs.onclick = () => shareFiles([f]);
  $("#dlgView").showModal();
}
$("#dlgView").addEventListener("close", () => { $("#viewBody").innerHTML = ""; });
$("#btnSaveAll").onclick = async () => {
  const todo = received.filter((e) => e.file && !e.saved && !e.autoSaving);
  if (!todo.length) return toast("Tout est déjà enregistré ✓");
  const files = todo.map((e) => e.file);
  if (canShareFiles(files) && matchMedia("(hover:none)").matches && !NATIVE) return shareFiles(files);
  for (const e of todo) {
    const r = await download(e.file, e.url);
    if (r !== false) { if (r && r.uri) { e.uri = r.uri; e.where = r.where; const it = $(`#received .item[data-id="${e.id}"]`); $$(".op,.fo", it).forEach((x) => x.classList.remove("hidden")); } const b = $(`#received .item[data-id="${e.id}"] .dl`); if (b) { b.innerHTML = I.check; b.classList.add("saved"); b.title = "Déjà enregistré"; } e.saved = true; markSavedDB(e); }
    await new Promise((r) => setTimeout(r, 350));
  }
  renderReceivedHead();
};
$("#btnClear").onclick = async () => {
  if (!confirm("Effacer tous les éléments reçus de cet appareil ?")) return;
  const o = await opfs();
  received.splice(0).forEach((e) => { e.url && URL.revokeObjectURL(e.url); e.store && o.remove(e.store); });
  $("#received").innerHTML = ""; renderReceivedHead();
  await dbTx("readwrite", (s) => s.clear());
};

function clearFresh() { freshCount = 0; $$("#received .item.fresh").forEach((x) => x.classList.remove("fresh")); renderReceivedHead(); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && freshCount && curTab === "recv") { clearTimeout(freshT); freshT = setTimeout(clearFresh, 8000); } });
/** Bandeau clair à la fin d'une réception. */
function receivedSummary(n, from) {
  const auto = NATIVE && settings.autoSave !== false;
  const b = $("#recvBanner");
  b.innerHTML = `<span class="av sm">${I.check}</span><div class="info"><b>${n > 1 ? n + " fichiers reçus" : "Fichier reçu"}</b> de ${esc(from)}<div class="muted small">${auto ? "Déjà enregistré" + (n > 1 ? "s" : "") + " dans la Galerie / Téléchargements › Passalis, rien à faire" : "Pas encore enregistré : ouvre « Reçus » pour l'enregistrer"}</div></div><button class="ghost mini" title="Voir">Voir</button>`;
  b.classList.remove("hidden"); b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
  $("button", b).onclick = () => { setTab("recv", true); b.classList.add("hidden"); };
  clearTimeout(b._t); b._t = setTimeout(() => b.classList.add("hidden"), 12000);
}

/* ================= Choix de la cible et des contenus ================= */
let target = null; // peerId | [peerIds] | "all" | "mine" | { queue: uid, name, device }
let selectMode = false; const selected = new Set();
let pending = null; // { files } ou { text } en attente (partage, coller)
const myOnlinePeers = () => [...allPeers().values()].filter((p) => p.uid && isMyDevice(p.uid));
function dispatchFiles(files) {
  if (!files || !files.length) return;
  files = [...files];
  if (target && target.queue) return queueSend(files, null, target);
  if (target === "mine") return sendToMine(files, null);
  const t = targetIds();
  if (t.length > 1) toast(`Envoi à ${t.length} appareils`);
  t.forEach((id) => sendFiles(id, files));
}
function dispatchText(text) {
  if (target && target.queue) return queueSend([], text, target);
  if (target === "mine") return sendToMine(null, text);
  targetIds().forEach((id) => sendText(id, text));
}
/** Vers tous mes appareils : en direct pour ceux qui sont en ligne, via la file d'attente pour les autres. */
function sendToMine(files, text) {
  const online = myOnlinePeers();
  const onlineUids = new Set(online.map((p) => p.uid));
  online.forEach((p) => (files ? sendFiles(p.id, files) : sendText(p.id, text)));
  const offline = myDevices.filter((d) => d.uid !== me.uid && !onlineUids.has(d.uid));
  offline.forEach((d) => queueSend(files || [], files ? null : text, { queue: d.uid, name: d.name, device: d.device }));
  if (!online.length && !offline.length) toast("Aucun autre appareil sur ton compte");
}

const targetIds = () => (target === "all" ? [...allPeers().keys()] : Array.isArray(target) ? target.filter((id) => allPeers().has(id)) : target ? [target] : []);
function setSelectMode(on) {
  selectMode = on; if (!on) selected.clear();
  document.body.classList.toggle("selecting", on);
  renderMulti();
}
function renderMulti() {
  $$(".peer").forEach((el) => el.classList.toggle("sel", selected.has(el.dataset.id)));
  const bar = $("#multiBar");
  bar.classList.toggle("hidden", !selectMode);
  $("#multiCount").textContent = selected.size ? `${selected.size} appareil${selected.size > 1 ? "s" : ""} sélectionné${selected.size > 1 ? "s" : ""}` : "Touche les appareils à inclure";
  $("#multiGo").disabled = !selected.size;
}
$("#multiGo").onclick = () => {
  if (!selected.size) return;
  target = [...selected]; setSelectMode(false);
  if (pending) { const p = pending; clearPending(); p.files ? dispatchFiles(p.files) : dispatchText(p.text); return; }
  openSendSheet();
};
$("#multiCancel").onclick = () => setSelectMode(false);
$("#multiAll").onclick = () => { allPeers().forEach((_, id) => selected.add(id)); renderMulti(); };
let pressT = null;
$("#peers").addEventListener("pointerdown", (e) => {
  const b = e.target.closest(".peer"); if (!b) return;
  pressT = setTimeout(() => { pressT = null; haptic(30); if (!selectMode) setSelectMode(true); selected.add(b.dataset.id); renderMulti(); b._skipClick = true; }, 550);
});
["pointerup", "pointerleave", "pointercancel"].forEach((ev) => $("#peers").addEventListener(ev, () => { clearTimeout(pressT); pressT = null; }));
$("#peers").addEventListener("contextmenu", (e) => { if (e.target.closest(".peer")) e.preventDefault(); });
$("#peers").addEventListener("click", (e) => {
  const b = e.target.closest(".peer"); if (!b) return;
  if (b._skipClick) { b._skipClick = false; return; }
  if (selectMode) { haptic(8); selected.has(b.dataset.id) ? selected.delete(b.dataset.id) : selected.add(b.dataset.id); renderMulti(); return; }
  haptic(10); target = b.dataset.id;
  if (pending) { const p = pending; clearPending(); p.files ? dispatchFiles(p.files) : dispatchText(p.text); return; }
  openSendSheet();
});
function openSendSheet() {
  const p = typeof target === "string" ? allPeers().get(target) : null;
  if (target === "all") { $("#sendAv").innerHTML = I.share; $("#sendName").textContent = "Tous les appareils"; $("#sendSub").textContent = `${allPeers().size} appareils`; }
  else if (Array.isArray(target)) { $("#sendAv").innerHTML = I.share; $("#sendName").textContent = `${target.length} appareils`; $("#sendSub").textContent = target.map((id) => allPeers().get(id)?.name).filter(Boolean).join(", "); }
  else if (target === "mine") { $("#sendAv").innerHTML = I.share; $("#sendName").textContent = "Tous mes appareils"; $("#sendSub").textContent = "En direct ou à leur prochaine connexion"; }
  else if (target && target.queue) { $("#sendAv").innerHTML = deviceIcon(target.device); $("#sendName").textContent = target.name; $("#sendSub").textContent = "Hors ligne · livré à sa prochaine connexion"; }
  else if (p) { $("#sendAv").innerHTML = deviceIcon(p.device); $("#sendName").textContent = p.name; $("#sendSub").textContent = DEVICE_LABEL[p.device] || ""; }
  $("#optToggle").checked = !!settings.optimize;
  $("#vidToggle").checked = !!settings.compressVideo;
  $("#sheetSend").showModal();
}
$("#optToggle").addEventListener("change", (e) => { settings.optimize = e.target.checked; ls.set("settings", settings); });
$("#vidToggle").addEventListener("change", (e) => { settings.compressVideo = e.target.checked; ls.set("settings", settings); });
$("#sheetSend").addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (!b) return; $("#sheetSend").close(); doAction(b.dataset.act); });
let linkMode = false;
function doAction(act) {
  const pick = { files: "#pickFiles", media: "#pickMedia", camera: "#pickCamera", folder: "#pickFolder" }[act];
  if (pick) { const inp = $(pick); inp.value = ""; inp.click(); return; }
  if (act === "text") openTextDialog();
  if (act === "clip") sendClipboard();
  if (act === "link") openLinkDialog();
}
["#pickFiles", "#pickMedia", "#pickCamera", "#pickFolder"].forEach((s) => $(s).addEventListener("change", (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  if (linkMode) { linkMode = false; return createLink(files); }
  dispatchFiles(files);
}));
function openTextDialog() {
  const p = typeof target === "string" ? allPeers().get(target) : null;
  $("#textTo").textContent = Array.isArray(target) ? `À ${target.length} appareils` : target === "all" ? `À tous les appareils (${allPeers().size})` : target === "mine" ? "À tous mes appareils" : target?.queue ? `À ${target.name} (hors ligne)` : p ? `À ${p.name}` : "";
  $("#textInput").value = ""; $("#dlgText").showModal(); setTimeout(() => $("#textInput").focus(), 50);
}
$("#textSend").onclick = () => { const t = $("#textInput").value; if (!t.trim()) return; $("#dlgText").close(); dispatchText(t); };
$("#textInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#textSend").click(); });
async function readClipboard() {
  if (navigator.clipboard.read) {
    try {
      const items = await navigator.clipboard.read(); const files = [];
      for (const it of items) {
        const img = it.types.find((t) => t.startsWith("image/"));
        if (img) { const b = await it.getType(img); files.push(new File([b], `presse-papiers-${Date.now()}.${img.split("/")[1] || "png"}`, { type: img })); }
      }
      if (files.length) return { files };
    } catch {}
  }
  const t = await navigator.clipboard.readText();
  return t ? { text: t } : null;
}
async function sendClipboard() {
  try {
    const c = await readClipboard();
    if (!c) return toast("Presse-papiers vide");
    if (c.text) { lastClip = c.text; ls.set("lastClip", c.text); }
    c.files ? dispatchFiles(c.files) : dispatchText(c.text);
  } catch { toast("Accès au presse-papiers refusé — colle le texte à la place"); openTextDialog(); }
}
$("#quick").addEventListener("click", (e) => {
  const b = e.target.closest("[data-quick]"); if (!b) return;
  if (b.dataset.quick === "link") return openLinkDialog();
  if (b.dataset.quick === "secret") return openSecret();
  const n = allPeers().size;
  if (!n) return toast("Aucun appareil visible pour l'instant");
  target = n === 1 ? [...allPeers().keys()][0] : "all";
  doAction(b.dataset.quick);
});

/* ================= Liens de téléchargement chiffrés ================= */
let dropsP = null; const drops = () => (dropsP ??= import("/lib/drops.js"));
function openLinkDialog() {
  if (!auth) { openAccount("link"); return; }
  $("#linkPw").value = ""; $("#linkMsg").value = "";
  $("#dlgLinkOpts").showModal();
}
$("#linkPick").onclick = () => { $("#dlgLinkOpts").close(); linkMode = true; const inp = $("#pickFiles"); inp.value = ""; inp.click(); };
$("#linkTextOnly").onclick = () => { if (!$("#linkMsg").value.trim()) return toast("Écris un message ou choisis des fichiers"); $("#dlgLinkOpts").close(); createLink([]); };
async function createLink(files) {
  const ttl = Number($("#linkTtl").value) || 24, password = $("#linkPw").value, text = $("#linkMsg").value.trim() || null;
  const total = files.reduce((a, f) => a + f.size, 0);
  if (total > 2 * 1024 ** 3) return toast("2 Go maximum par lien");
  const fake = { name: "Lien", device: "appareil" };
  const ui = transferItem("out", fake, files.length ? files : [{ name: "message", size: 0 }], "Chiffrement et envoi…", () => ctl.abort());
  const ctl = new AbortController();
  busy(1);
  try {
    const d = await drops();
    ui.start(0);
    const r = await d.upload(files, text, { token: auth.token, kind: "link", ttlHours: ttl, password, fromName: me.name, fromUid: me.uid, signal: ctl.signal, onProgress: (x, t) => ui.progress(x, t) });
    ui.done("Lien créé");
    showLink(r.url, r.expires, !!password, r.id);
  } catch (e) { ui.state(e.message || "Erreur", "err"); toast(e.message || "Erreur"); }
  finally { busy(-1); }
}
function showLink(url, expires, hasPw, id) {
  $("#linkUrl").value = url;
  const qr = qrcode(0, "L"); qr.addData(url); qr.make();
  $("#linkQr").innerHTML = qr.createImgTag(3, 0);
  const h = Math.round((expires - Date.now()) / 3600e3);
  $("#linkInfo").textContent = `Expire dans ${h >= 24 ? Math.round(h / 24) + " jour(s)" : h + " h"}${hasPw ? " · protégé par mot de passe (à communiquer à part)" : ""} · chiffré de bout en bout.`;
  $("#linkShare").classList.toggle("hidden", !navigator.share);
  $("#linkShare").onclick = () => navigator.share({ title: "Fichiers Passalis", url }).catch(() => {});
  $("#linkCopy").onclick = () => copy(url);
  $("#linkDelete").onclick = async () => { try { await (await drops()).remove(id, auth.token); $("#dlgLink").close(); toast("Lien supprimé"); } catch (e) { toast(e.message); } };
  $("#dlgLink").showModal();
}

/* ================= Messages & QR secrets ================= */
let secTab = "msg", secTheme = "voeux", secOut = null; // secOut = { files:[File], url, info }
let secP = null; const sec = () => (secP ??= import("/lib/secretqr.js"));
let smP = null; const sm = () => (smP ??= import("/lib/smsg.js"));
let secAttach = null, recorder = null, recChunks = [];
let myMsgs = ls.get("mymsgs", []); // [{id, owner, k1, k2, pw, kind, theme, title, url, contribUrl, created, seen}]
const saveMyMsgs = () => ls.set("mymsgs", myMsgs);

function openSecret(tab) {
  if (!$("#secFrom").value) $("#secFrom").value = ls.get("secFrom", "");
  if (!$("#advStart").value) $("#advStart").value = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  setSecTab(tab || secTab); updSecret(); renderAdvList(); if (!$("#huntList").children.length) { addHuntStep(); addHuntStep(); }
  $("#dlgSecret").showModal();
}
function setSecTab(t) {
  secTab = t;
  $$("#secTabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  $$("#dlgSecret .tab").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== t));
  $("#secGo").textContent = { msg: "Créer le QR", card: "Créer la carte", advent: "Créer le calendrier", hunt: "Créer les cartes", wifi: "Créer le QR Wi-Fi" }[t];
}
$("#secTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) setSecTab(b.dataset.tab); });
const serverMode = () => !!(secAttach || Number($("#secReads").value) || $("#secReceipt").checked || $("#secReply").checked);
function updSecret() {
  const n = $("#secText").value.length;
  $("#secCount").textContent = !serverMode() && n > 600 ? `${n} caractères : au-delà de 600 le QR devient dense` : `${n} / 5000`;
  $("#secHintRow").classList.toggle("hidden", !$("#secPw").value);
  $("#secMode").textContent = serverMode()
    ? "🔐 Contenu chiffré sur ton téléphone ; le serveur garde seulement une moitié de clé (il ne peut rien lire). La date d'ouverture est vraiment verrouillée."
    : "📴 Sans accusé, réponse, pièce jointe ni limite d'ouverture : tout le message est dans le QR, aucun serveur n'est utilisé.";
}
["#secText", "#secPw", "#secReads", "#secReceipt", "#secReply"].forEach((s) => $(s).addEventListener(s === "#secText" || s === "#secPw" ? "input" : "change", updSecret));
$("#secTheme").addEventListener("click", (e) => {
  const b = e.target.closest("[data-th]"); if (!b) return;
  secTheme = b.dataset.th; $$("#secTheme button").forEach((x) => x.classList.toggle("on", x === b));
});
function setAttach(f) {
  secAttach = f || null;
  $("#secFileInfo").textContent = f ? `📎 ${f.name} · ${fmtSize(f.size)}  ` : "";
  if (f) { const x = document.createElement("button"); x.className = "text-btn danger"; x.textContent = "Retirer"; x.type = "button"; x.onclick = () => setAttach(null); $("#secFileInfo").append(x); }
  if (f && f.size > 30 * 1024 * 1024) { toast("30 Mo maximum"); setAttach(null); }
  updSecret();
}
$("#secFile").addEventListener("change", (e) => setAttach(e.target.files[0]));
$("#secRec").onclick = async () => {
  const b = $("#secRec");
  if (recorder && recorder.state === "recording") { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : {}); recChunks = [];
    recorder.ondataavailable = (e) => e.data.size && recChunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const mt = recorder.mimeType || "audio/webm";
      setAttach(new File(recChunks, `vocal.${mt.includes("mp4") ? "m4a" : "webm"}`, { type: mt.split(";")[0] }));
      b.textContent = "🎙️ Réenregistrer"; b.classList.remove("rec"); clearInterval(b._t);
    };
    recorder.start(); b.classList.add("rec");
    const t0 = Date.now(); b._t = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); b.textContent = `⏹ Arrêter (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`; if (s >= 300) recorder.stop(); }, 500);
  } catch { toast("Micro indisponible"); }
};

/* ---- Calendrier ---- */
function renderAdvList() {
  const n = Math.max(2, Math.min(31, Number($("#advDays").value) || 7));
  const box = $("#advList"), cur = $$("textarea", box).map((t) => t.value);
  box.innerHTML = Array.from({ length: n }, (_, i) => `<label class="field"><span>Jour ${i + 1}</span><textarea rows="2" maxlength="2000" placeholder="Surprise du jour ${i + 1}">${esc(cur[i] || "")}</textarea></label>`).join("");
}
$("#advDays").addEventListener("change", renderAdvList);

/* ---- Chasse au trésor ---- */
function addHuntStep() {
  const box = $("#huntList"); const i = box.children.length;
  const el = document.createElement("div"); el.className = "step";
  el.innerHTML = `<b>Étape <span class="sn">${i + 1}</span></b>${i ? '<button type="button" class="text-btn danger rm">Retirer</button>' : ""}
    <label class="field q"><span>Énigme pour ouvrir cette étape</span><input class="hq" maxlength="100" placeholder="Combien de marches mène au grenier ?"></label>
    <label class="field q"><span>Réponse attendue <small class="muted">(majuscules et accents ignorés)</small></span><input class="ha" maxlength="60"></label>
    <label class="field"><span>Contenu révélé</span><textarea class="hm" rows="2" maxlength="800" placeholder="${i ? "Bravo ! Le prochain indice est caché sous…" : "Bienvenue ! Le premier indice t'attend derrière le miroir."}"></textarea></label>`;
  if (!i) el.querySelectorAll(".q").forEach((q) => q.remove());
  const rm = el.querySelector(".rm"); if (rm) rm.onclick = () => { el.remove(); $$("#huntList .sn").forEach((s, k) => (s.textContent = k + 1)); };
  box.append(el);
}
$("#huntAdd").onclick = () => { if ($("#huntList").children.length >= 20) return toast("20 étapes maximum"); addHuntStep(); };

/* ---- Création ---- */
const fileOf = (blob, name) => new File([blob], name, { type: "image/png" });
$("#secGo").onclick = async () => {
  const btn = $("#secGo"), label = btn.textContent; btn.disabled = true; btn.textContent = "Chiffrement…";
  try {
    const q = await sec(); const from = $("#secFrom").value.trim(); ls.set("secFrom", from);
    if (secTab === "msg") await createMsg(q, from);
    else if (secTab === "card") await createCard(q, from);
    else if (secTab === "advent") await createAdvent(q, from);
    else if (secTab === "hunt") await createHunt(q);
    else if (secTab === "wifi") await createWifi(q);
  } catch (e) { toast(e.message || "Erreur"); }
  finally { btn.disabled = false; btn.textContent = label; }
};
async function createMsg(q, from) {
  const text = $("#secText").value.trim(); if (!text && !secAttach) throw new Error("Écris un message ou ajoute une pièce jointe");
  const password = $("#secPw").value, hint = password ? $("#secHint").value.trim() : "";
  const openAt = $("#secOpen").value ? new Date($("#secOpen").value).getTime() : 0;
  let url, info = [];
  if (serverMode()) {
    const s = await sm();
    const r = await s.create({ kind: "msg", theme: secTheme, hint, password, maxReads: Number($("#secReads").value), unlockAt: openAt, allowReply: $("#secReply").checked,
      expiresDays: openAt ? 365 : 90, items: [{ obj: { t: text, f: from, m: secAttach ? { type: secAttach.type, name: secAttach.name } : undefined }, media: secAttach }] });
    url = r.url;
    myMsgs.unshift({ ...r, kind: "msg", theme: secTheme, title: text.slice(0, 60) || secAttach?.name || "Message", created: Date.now(), seen: 0 }); saveMyMsgs(); renderMsgs();
    const reads = Number($("#secReads").value);
    if (reads === 1) info.push("🔥 Lecture unique : détruit après ouverture.");
    else if (reads) info.push(`👁️ ${reads} ouvertures maximum.`);
    if ($("#secReceipt").checked) info.push("Tu seras prévenu à chaque ouverture (Mes messages secrets).");
  } else {
    url = await q.seal({ text, from, theme: secTheme, hint, openAt, password });
    info.push("Rien n'est stocké en ligne : le QR est le message.");
  }
  if (password) info.unshift("Mot de passe à communiquer à part (ou via l'indice).");
  if (openAt) info.push(`S'ouvre le ${new Date(openAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.`);
  const card = await q.cardBlob(url, secTheme, { hint, password: !!password, openAt });
  setAttach(null); $("#secText").value = "";
  showSecretOut("Ton QR secret est prêt ✓", [fileOf(card, `passalis-${secTheme}.png`)], url, info.join(" "));
}
async function createCard(q, from) {
  const title = $("#cardTitle").value.trim() || "Une carte de nous tous";
  const openAt = $("#cardOpen").value ? new Date($("#cardOpen").value).getTime() : 0;
  const s = await sm(); const text = $("#cardText").value.trim();
  const r = await s.create({ kind: "card", theme: "livre", title, unlockAt: openAt, contrib: true, expiresDays: 365, items: text ? [{ obj: { t: text, f: from } }] : [] });
  myMsgs.unshift({ ...r, kind: "card", theme: "livre", title, created: Date.now(), seen: 0 }); saveMyMsgs(); renderMsgs();
  const c1 = await q.cardBlob(r.contribUrl, "livre", { title: "Écris ton mot !", caption: title.slice(0, 40), lines: ["Pour les participants"] });
  const c2 = await q.cardBlob(r.url, "livre", { title, openAt, lines: ["Pour le destinataire"] });
  showSecretOut("Carte collective créée ✓", [fileOf(c1, "carte-participants.png"), fileOf(c2, "carte-destinataire.png")], r.contribUrl,
    "1ʳᵉ image : à envoyer aux participants (ils ajoutent leur mot). 2ᵉ image : à remettre au destinataire" + (openAt ? ", verrouillée jusqu'au " + new Date(openAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "") + ". « Copier le lien » copie le lien des participants.", r.url);
  $("#cardText").value = "";
}
async function createAdvent(q, from) {
  const texts = $$("#advList textarea").map((t) => t.value.trim());
  if (texts.some((t) => !t)) throw new Error("Remplis chaque jour");
  const [hh, mm] = ($("#advHour").value || "08:00").split(":").map(Number);
  const d0 = new Date($("#advStart").value + "T00:00"); d0.setHours(hh, mm, 0, 0);
  const title = $("#advTitle").value.trim() || "Une surprise chaque jour";
  const s = await sm();
  const r = await s.create({ kind: "advent", theme: "avent", title, expiresDays: 400,
    items: texts.map((t, i) => ({ obj: { t, f: from }, unlockAt: d0.getTime() + i * 864e5, ownKey: true })) });
  myMsgs.unshift({ ...r, kind: "advent", theme: "avent", title, created: Date.now(), seen: 0 }); saveMyMsgs(); renderMsgs();
  const card = await q.cardBlob(r.url, "avent", { title, lines: [`${texts.length} surprises, une par jour à partir du ${d0.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`] });
  showSecretOut("Calendrier créé ✓", [fileOf(card, "calendrier.png")], r.url, "Chaque case reste verrouillée côté serveur jusqu'à son jour.");
}
async function createHunt(q) {
  const steps = $$("#huntList .step").map((el) => ({ q: el.querySelector(".hq")?.value.trim() || "", a: el.querySelector(".ha")?.value.trim() || "", m: el.querySelector(".hm").value.trim() }));
  if (steps.length < 2) throw new Error("Au moins 2 étapes");
  steps.forEach((st, i) => { if (!st.m) throw new Error(`Étape ${i + 1} : contenu manquant`); if (i && (!st.q || !st.a)) throw new Error(`Étape ${i + 1} : énigme et réponse obligatoires`); });
  const files = [];
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i], label = `Étape ${i + 1}/${steps.length}`;
    const url = await q.seal({ text: st.m, theme: "chasse", hint: i ? st.q : "", password: i ? st.a : "", normalize: true, step: label });
    files.push(fileOf(await q.cardBlob(url, "chasse", { title: i === steps.length - 1 ? "Le trésor final 💎" : label, hint: i ? st.q : "", password: !!i, caption: i ? "Résous l'énigme pour l'ouvrir" : "Scanne pour commencer !" }), `chasse-etape-${i + 1}.png`));
  }
  showSecretOut("Ta chasse au trésor est prête 🗺️", files, null, `${files.length} cartes à imprimer et cacher dans l'ordre. Rien n'est stocké en ligne. Enregistrer : toutes les cartes.`);
}
async function createWifi(q) {
  const ssid = $("#wifiSsid").value.trim(); if (!ssid) throw new Error("Nom du réseau requis");
  const e = (v) => v.replace(/([\;,:"])/g, "\\$1");
  const secT = $("#wifiSec").value, pw = $("#wifiPw").value;
  const data = `WIFI:T:${secT};S:${e(ssid)};${secT !== "nopass" ? `P:${e(pw)};` : ""}H:${$("#wifiHidden").checked};;`;
  const lines = [`Réseau : ${ssid}`]; if ($("#wifiShow").checked && secT !== "nopass") lines.push(`Mot de passe : ${pw}`);
  const card = await q.cardBlob(data, "wifi", { caption: "Scanne pour te connecter", lines });
  showSecretOut("QR Wi-Fi prêt 📶", [fileOf(card, "wifi-invites.png")], null, "Sur iPhone et Android, l'appareil photo propose directement de rejoindre le réseau.");
}
function showSecretOut(title, files, url, info, url2) {
  secOut = { files, url };
  $("#secOutTitle").textContent = title;
  $("#secCards").innerHTML = "";
  files.forEach((f) => { const fig = document.createElement("figure"); fig.innerHTML = `<img alt=""><figcaption>${esc(f.name)}</figcaption>`; fig.querySelector("img").src = URL.createObjectURL(f); $("#secCards").append(fig); });
  $("#secInfo").textContent = info || "";
  $("#secCopy").classList.toggle("hidden", !url);
  $("#secShare").classList.toggle("hidden", !NATIVE && !(navigator.canShare && navigator.canShare({ files })));
  $("#secSave").textContent = files.length > 1 ? `Enregistrer les ${files.length} images` : "Enregistrer l'image";
  if ($("#dlgSecret").open) $("#dlgSecret").close();
  $("#dlgSecretOut").showModal();
}
$("#secSave").onclick = async () => { for (const f of secOut.files) { await download(f); await sleep(350); } };
$("#secCopy").onclick = () => copy(secOut.url);
$("#secShare").onclick = () => shareFiles(secOut.files);
$("#btnNewSecret").onclick = () => openSecret();

/* ---- Mes messages secrets : accusés de lecture, réponses, contributions ---- */
const KIND = { msg: "✉️", card: "📖", advent: "🎄" };
function evtLabel(e) { return { open: "👁️ Ouvert", reply: "💬 Réponse", contrib: "✍️ Nouveau mot", badpw: "⛔ Mauvais mot de passe" }[e.kind] || e.kind; }
function renderMsgs() {
  $("#msgsWrap").classList.toggle("hidden", !myMsgs.length);
  $("#msgs").innerHTML = myMsgs.map((m) => {
    const st = m.st;
    let line = "En attente…";
    if (st) {
      const opens = st.events.filter((e) => e.kind === "open"), replies = st.events.filter((e) => e.kind === "reply").length, contribs = st.events.filter((e) => e.kind === "contrib").length;
      if (st.burned) line = "🔥 Lu puis détruit";
      else if (m.kind === "card") line = `${st.items} mot${st.items > 1 ? "s" : ""}${opens.length ? ` · ouverte ${opens.length}×` : ""}`;
      else line = opens.length ? `👁️ Ouvert ${opens.length}× · ${fmtAgo(opens[0].at)}` : st.unlockAt > Date.now() ? "⏳ Verrouillé" : "Pas encore ouvert";
      if (replies) line += ` · 💬 ${replies}`;
      if (m.kind === "card" && contribs) line += "";
    }
    const fresh = st && st.events.length > (m.seen || 0);
    return `<div class="item msgi" data-id="${m.id}"><span class="em">${KIND[m.kind] || "✉️"}</span><div class="info"><div class="t">${fresh ? '<span class="dot"></span>' : ""}${esc(m.title || "Message")}</div><div class="s">${esc(line)}</div></div></div>`;
  }).join("");
}
$("#msgs").addEventListener("click", (e) => { const it = e.target.closest(".msgi"); if (it) openMsgInfo(it.dataset.id); });
async function pollMsgs(notifyNew = true) {
  if (!myMsgs.length || document.visibilityState !== "visible") return;
  const s = await sm();
  for (const m of myMsgs) {
    try {
      const st = await s.status(m.id, m.owner);
      const before = m.st ? m.st.events.length : (m.seen || 0);
      m.st = st;
      if (notifyNew && st.events.length > before) {
        const e = st.events[0];
        toast(`${evtLabel(e)} : ${m.title || "message"}`); notify(`${evtLabel(e)} — ${m.title || "message secret"}`, `${e.device || ""} · ${new Date(e.at).toLocaleTimeString("fr-FR")}`);
      }
    } catch (e) { if (e.status === 404) m.gone = true; }
  }
  if (curTab === "secret") myMsgs.forEach((m) => { if (m.st) m.seen = m.st.events.length; });
  myMsgs = myMsgs.filter((m) => !m.gone); saveMyMsgs(); renderMsgs(); updateBadges();
}
setInterval(() => pollMsgs(), 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollMsgs(); });
async function openMsgInfo(id) {
  const m = myMsgs.find((x) => x.id === id); if (!m) return;
  const s = await sm();
  $("#miTitle").textContent = `${KIND[m.kind] || "✉️"} ${m.title || "Message"}`;
  $("#miBody").innerHTML = "<p class='muted small'>Chargement…</p>";
  $("#dlgMsgInfo").showModal();
  try {
    const st = (m.st = await s.status(m.id, m.owner)); m.seen = st.events.length; saveMyMsgs(); renderMsgs();
    const ctx = { id: m.id, k1: s.fromB64u(m.k1), k2: s.fromB64u(m.k2), pw: s.fromB64u(m.pw || "") };
    const rows = [];
    for (const e of st.events) {
      let extra = "";
      if (e.kind === "reply" && e.ct) { try { extra = `<div class="rt">${esc(await s.openReply(ctx, e.ct))}</div>`; } catch { extra = `<div class="rt">(illisible)</div>`; } }
      rows.push(`<div class="evt"><div><b>${evtLabel(e)}</b>${e.device ? ` · ${esc(e.device)}` : ""}${extra}</div><span class="muted small">${new Date(e.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</span></div>`);
    }
    const head = [`Créé le ${new Date(m.created).toLocaleDateString("fr-FR")}`, st.maxReads ? `${st.reads}/${st.maxReads} ouvertures` : `${st.reads} ouverture(s)`, st.burned ? "🔥 détruit" : "", st.unlockAt > Date.now() ? `verrouillé jusqu'au ${new Date(st.unlockAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ""].filter(Boolean).join(" · ");
    $("#miBody").innerHTML = `<p class="muted small">${esc(head)}</p>${m.contribUrl ? `<p class="small"><a href="${m.contribUrl}" target="_blank" rel="noopener">✍️ Ajouter un mot à la carte</a></p>` : ""}${rows.join("") || "<p class='muted small'>Aucune activité pour l'instant.</p>"}`;
  } catch (e) { $("#miBody").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  $("#miDelete").onclick = async () => { if (!confirm("Supprimer ce message ? Il ne pourra plus être ouvert.")) return; try { await s.remove(m.id, m.owner); } catch {} myMsgs = myMsgs.filter((x) => x.id !== id); saveMyMsgs(); renderMsgs(); $("#dlgMsgInfo").close(); toast("Message supprimé"); };
  $("#miQr").onclick = async () => {
    const q = await sec(); $("#dlgMsgInfo").close();
    if (m.kind === "card") {
      const c1 = await q.cardBlob(m.contribUrl, "livre", { title: "Écris ton mot !", caption: (m.title || "").slice(0, 40), lines: ["Pour les participants"] });
      const c2 = await q.cardBlob(m.url, "livre", { title: m.title, lines: ["Pour le destinataire"] });
      showSecretOut(m.title, [fileOf(c1, "carte-participants.png"), fileOf(c2, "carte-destinataire.png")], m.contribUrl, "");
    } else showSecretOut(m.title || "Message", [fileOf(await q.cardBlob(m.url, m.theme, { title: m.kind === "advent" ? m.title : undefined }), `passalis-${m.theme}.png`)], m.url, "");
  };
}

/* ================= Mes appareils (compte) ================= */
let myDevices = ls.get("myDevices", []); // [{uid, name, device, last_seen}]
let lastClip = ls.get("lastClip", "");
const isMyDevice = (uid) => !!uid && myDevices.some((d) => d.uid === uid);
async function refreshDevices() {
  if (!auth) { myDevices = []; renderMine(); return; }
  try {
    const r = await fetch("/api/devices", { headers: authHeaders() });
    if (r.ok) { myDevices = (await r.json()).devices || []; ls.set("myDevices", myDevices); }
  } catch {}
  renderMine();
}
function renderMine() {
  const wrap = $("#mineWrap");
  const others = auth ? myDevices.filter((d) => d.uid !== me.uid) : [];
  if (typeof updateBadges === "function") try { updateBadges(); } catch {}
  if (!auth) {
    $("#mine").innerHTML = `<p class="muted small" style="margin:4px 14px 12px">Connecte-toi pour retrouver tous tes appareils, même sur un autre réseau, et leur envoyer des fichiers quand ils sont éteints.</p>`;
    $("#btnMineAll").classList.add("hidden"); $("#vaultWarn").classList.add("hidden"); return;
  }
  const online = new Set(myOnlinePeers().map((p) => p.uid));
  $("#mine").innerHTML = others.length
    ? others.map((d) => `<button class="dev ${online.has(d.uid) ? "on" : ""}" data-uid="${esc(d.uid)}"><span class="av sm">${deviceIcon(d.device)}</span><span class="dn">${esc(d.name || "Appareil")}</span><span class="ds">${online.has(d.uid) ? "en ligne" : "hors ligne"}</span></button>`).join("")
    : `<p class="muted small" style="margin:4px 14px 12px">Connecte tes autres appareils à ce compte : ils apparaîtront ici, même sur un autre réseau.</p>`;
  $("#btnMineAll").classList.toggle("hidden", !others.length);
  $("#vaultWarn").classList.toggle("hidden", !!ls.get("vault", null));
}
$("#mine").addEventListener("click", (e) => {
  const b = e.target.closest(".dev"); if (!b) return;
  const d = myDevices.find((x) => x.uid === b.dataset.uid); if (!d) return;
  const p = myOnlinePeers().find((x) => x.uid === d.uid);
  target = p ? p.id : { queue: d.uid, name: d.name, device: d.device };
  if (!p && !ls.get("vault", null)) return toast("Reconnecte-toi une fois pour activer l'envoi hors ligne");
  if (pending) { const q = pending; clearPending(); q.files ? dispatchFiles(q.files) : dispatchText(q.text); return; }
  openSendSheet();
});
$("#btnMineAll").onclick = () => { target = "mine"; openSendSheet(); };
$("#btnMineClip").onclick = async () => { target = "mine"; await sendClipboard(); };

async function queueSend(files, text, tgt) {
  const vault = ls.get("vault", null);
  if (!auth || !vault) { toast("Reconnecte-toi pour activer l'envoi aux appareils hors ligne"); return openAccount(); }
  const peerLike = { name: tgt.name + " (hors ligne)", device: tgt.device };
  const ui = transferItem("out", peerLike, files.length ? files : [{ name: "texte", size: 0 }], "Dépôt chiffré…", () => ctl.abort());
  const ctl = new AbortController();
  busy(1);
  try {
    const prepared = await prepareFiles(files, { device: tgt.device }, ui);
    ui.start(0);
    await (await drops()).upload(prepared, text, { token: auth.token, kind: "queue", target: tgt.queue, ttlHours: 168, vault, fromName: me.name, fromUid: me.uid, signal: ctl.signal, onProgress: (x, t) => ui.progress(x, t) });
    ui.done("Déposé — livré à sa prochaine connexion");
  } catch (e) { ui.state(e.message || "Erreur", "err"); toast(e.message || "Erreur"); }
  finally { busy(-1); }
}
let inboxBusy = false;
async function pollInbox() {
  const vault = ls.get("vault", null);
  if (!auth || !vault || inboxBusy || document.visibilityState !== "visible") return;
  inboxBusy = true;
  try {
    const r = await fetch(`/api/inbox?uid=${encodeURIComponent(me.uid)}`, { headers: authHeaders() });
    if (!r.ok) return;
    const { items } = await r.json();
    if (!items.length) return;
    const d = await drops();
    for (const it of items) {
      const from = (it.from_name || "Mon appareil") ;
      let man;
      try { const key = await d.queueKey(vault, it.id); man = await d.manifest(it.id, key);
        const ui = man.files.length ? transferItem("in", { name: from, device: myDevices.find((x) => x.uid === it.from_uid)?.device || "appareil" }, man.files, "Réception (file d'attente)…", () => {}) : null;
        ui && ui.start(0);
        let done = 0; const total = man.files.reduce((a, f) => a + f.size, 0);
        for (let n = 0; n < man.files.length; n++) {
          const { file, store } = await d.downloadFile(it.id, key, n, man.files[n], (x) => ui.progress(done + x, total), "q");
          done += man.files[n].size;
          addReceived({ id: rid(12), file, store, from, at: it.created }, true);
        }
        if (man.text) receiveText(man.text, { name: from, uid: it.from_uid });
        ui && ui.done("Reçu");
      } catch (e) { console.warn(e); continue; }
      await fetch(`/api/inbox/${it.id}/ack?uid=${encodeURIComponent(me.uid)}`, { method: "POST", headers: authHeaders() }).catch(() => {});
      notify(`Reçu de ${from}`, man.files.length ? man.files.map((f) => f.name).join(", ") : (man.text || "").slice(0, 100));
      haptic([20, 40, 20]);
    }
  } catch (e) { console.warn(e); }
  finally { inboxBusy = false; }
}
setInterval(pollInbox, 45000);
// Presse-papiers partagé : à l'ouverture de l'appli (si le navigateur l'autorise sans demander), on pousse le nouveau contenu vers mes appareils en ligne
async function autoClipPush() {
  if (!auth || !settings.clipSync || !navigator.permissions || !navigator.clipboard?.readText) return;
  try {
    const st = await navigator.permissions.query({ name: "clipboard-read" });
    if (st.state !== "granted") return;
    const t = await navigator.clipboard.readText();
    if (!t || t === lastClip) return;
    lastClip = t; ls.set("lastClip", t);
    const peers = myOnlinePeers();
    peers.forEach((p) => sendText(p.id, t));
  } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { pollInbox(); autoClipPush(); refreshDevices(); } });

/* ================= Groupes permanents ================= */
let groups = ls.get("groups", []); // [{id, name}]
function groupOnline(id) {
  const r = rooms.get("grp:" + id); if (!r) return [];
  const m = new Map(); for (const p of r.peers.values()) if (p.uid !== me.uid) m.set(p.uid || p.id, p.name);
  return [...m.values()];
}
function renderGroups() {
  const html = groups.length
    ? groups.map((g) => { const on = groupOnline(g.id); return `<div class="tr grp"><span class="grp-n">👥 ${esc(g.name)}<small class="muted">${on.length ? `🟢 en ligne : ${esc(on.join(", "))}` : "Personne d'autre en ligne pour l'instant"}</small></span><span><button class="text-btn" data-ginv="${g.id}">Inviter</button><button class="text-btn danger" data-gleave="${g.id}">Quitter</button></span></div>`; }).join("")
    : `<span class="muted small">Aucun groupe. Crée-en un pour ta famille ou ton équipe : tout le monde se voit en permanence, sans code.</span>`;
  $("#groupList").innerHTML = html; $("#groupList2").innerHTML = html;
}
function joinGroup(id, name) {
  if (!/^[a-z0-9]{12}$/.test(id)) return;
  if (!groups.some((g) => g.id === id)) { groups.push({ id, name: (name || "Groupe").slice(0, 40) }); ls.set("groups", groups); }
  joinRoom("grp:" + id); renderGroups();
}
const groupLink = (g) => `${location.origin}/?g=${g.id}&gn=${encodeURIComponent(g.name)}`;
$("#groupForm2").onsubmit = (e) => { e.preventDefault(); $("#groupName").value = $("#groupName2").value; $("#groupName2").value = ""; $("#groupForm").requestSubmit(); };
$("#groupForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("#groupName").value.trim(); if (!name) return;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  joinGroup(id, name); $("#groupName").value = "";
  const g = groups.find((x) => x.id === id);
  showGroupInvite(g);
};
$("#groupList2").addEventListener("click", (e) => groupClick(e));
$("#groupList").addEventListener("click", (e) => groupClick(e));
function groupClick(e) {
  const inv = e.target.dataset.ginv, lv = e.target.dataset.gleave;
  if (inv) showGroupInvite(groups.find((x) => x.id === inv));
  if (lv) { groups = groups.filter((x) => x.id !== lv); ls.set("groups", groups); leaveRoom("grp:" + lv); renderGroups(); }
}

function showGroupInvite(g) {
  if (!g) return;
  const url = groupLink(g);
  let d = $("#dlgGroupInv");
  if (!d) { d = document.createElement("dialog"); d.id = "dlgGroupInv"; d.className = "sheet"; document.body.appendChild(d); d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); }
  let img = ""; try { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); img = qr.createImgTag(5, 0); } catch {}
  d.innerHTML = `<div class="grab"></div><h2>Inviter dans « ${esc(g.name)} »</h2>
    <p class="muted small">Scanne ce QR avec l'appareil à ajouter (appareil photo du téléphone, ou <i>Appairer › Scanner</i>). Il rejoint le groupe et apparaît aussitôt, ensuite pour toujours, même sur un autre réseau.</p>
    <div class="ginv-qr">${img}</div>
    <input readonly value="${esc(url)}" onclick="this.select()">
    <div class="actions"><button class="ghost" data-x>Fermer</button>${navigator.share ? '<button class="ghost" data-sh>Partager</button>' : ""}<button data-cp>Copier le lien</button></div>`;
  d.querySelector("[data-x]").onclick = () => d.close();
  d.querySelector("[data-cp]").onclick = () => copy(url);
  d.querySelector("[data-sh]")?.addEventListener("click", () => navigator.share({ title: `Groupe Passalis « ${g.name} »`, url }).catch(() => {}));
  d.showModal();
}

/* ---- Contenu en attente (partage Android, coller) ---- */
function setPending(p) {
  pending = p;
  const b = $("#pendingBanner");
  const what = p.files ? (p.files.length > 1 ? `${p.files.length} fichiers` : esc(p.files[0].name)) : "Un texte";
  b.innerHTML = `<span class="av sm">${p.files ? I.file : I.text}</span><div class="info"><b>${what}</b> prêt à envoyer<div class="muted small">Touche un appareil${allPeers().size > 1 ? " ou « Tous »" : ""}</div></div>${allPeers().size > 1 ? '<button class="mini all" title="Envoyer à tous">Tous</button>' : ""}<button class="ghost mini sv" title="Garder dans Enregistrés">${I.bookmark}</button><button class="ghost mini cl">${I.x}</button>`;
  $(".cl", b).onclick = clearPending;
  $(".sv", b).onclick = async () => { const q = pending; if (await window.PassalisSaves?.fromPending(q)) clearPending(); };
  const all = $(".all", b); if (all) all.onclick = () => { target = "all"; const q = pending; clearPending(); q.files ? dispatchFiles(q.files) : dispatchText(q.text); };
  b.classList.remove("hidden");
}
function clearPending() { pending = null; $("#pendingBanner").classList.add("hidden"); }
document.addEventListener("paste", (e) => {
  if (e.target.closest("input,textarea")) return;
  const files = [...(e.clipboardData?.files || [])];
  const text = e.clipboardData?.getData("text");
  if (files.length) setPending({ files }); else if (text) setPending({ text });
});
async function loadNativeShare(share) {
  if (!share) return;
  const n = await nat();
  const files = [];
  for (const f of share.files || []) { try { files.push(await n.fileFromPath(f.path, f.name, f.type)); } catch {} }
  if (files.length) setPending({ files }); else if (share.text) setPending({ text: share.text });
}
if (NATIVE) nat().then((n) => {
  n.P.getShared().then((r) => loadNativeShare(r.share)).catch(() => {});
  n.P.addListener("shared", (d) => { n.P.getShared().catch(() => {}); loadNativeShare(d); });
});
async function loadShared() {
  const qs = new URLSearchParams(location.search);
  if (!qs.has("shared")) return;
  history.replaceState(null, "", "/");
  try {
    const cache = await caches.open("passalis-share");
    const files = []; let text = "";
    for (const r of await cache.keys()) {
      const res = await cache.match(r);
      if (res.headers.get("x-kind") === "text") text = await res.text();
      else files.push(new File([await res.blob()], decodeURIComponent(res.headers.get("x-name") || "fichier"), { type: res.headers.get("content-type") || "" }));
      await cache.delete(r);
    }
    if (files.length) setPending({ files }); else if (text) setPending({ text });
  } catch (e) { console.warn(e); }
}

/* ---- Glisser-déposer ---- */
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $("#dropzone").classList.remove("hidden"); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#dropzone").classList.add("hidden"); } });
addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); $$(".peer.drop").forEach((x) => x.classList.remove("drop")); e.target.closest?.(".peer")?.classList.add("drop"); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $("#dropzone").classList.add("hidden"); $$(".peer.drop").forEach((x) => x.classList.remove("drop"));
  const files = e.dataTransfer.files; if (!files.length) return;
  const b = e.target.closest?.(".peer");
  if (!allPeers().size) return setPending({ files: [...files] });
  target = b ? b.dataset.id : allPeers().size === 1 ? [...allPeers().keys()][0] : "all";
  dispatchFiles(files);
});

/* ================= Appairage ================= */
let myCode = sessionStorage.getItem("ps-code");
const genCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
const codeRooms = () => [...rooms.keys()].filter((r) => /^\d{6}$/.test(r));
$("#btnPair").onclick = () => {
  if (!myCode) { myCode = genCode(); sessionStorage.setItem("ps-code", myCode); }
  joinRoom(myCode);
  $("#myCode").textContent = myCode.replace(/(\d{3})(\d{3})/, "$1 $2");
  const qr = qrcode(0, "M"); qr.addData(`${location.origin}/?c=${myCode}`); qr.make();
  $("#qr").innerHTML = qr.createImgTag(4, 0);
  $("#btnLeave").classList.toggle("hidden", codeRooms().length === 0);
  renderGroups();
  $("#btnScan").classList.toggle("hidden", !navigator.mediaDevices?.getUserMedia);
  $("#dlgPair").showModal();
};
$("#btnCopyLink").onclick = () => copy(`${location.origin}/?c=${myCode}`);
function joinCode(c) {
  if (!/^\d{6}$/.test(c)) return toast("Le code fait 6 chiffres");
  if (c === myCode) return toast("C'est ton propre code : saisis-le sur l'autre appareil");
  joinRoom(c); toast(`Code ${c} rejoint — l'appareil va apparaître`);
}
$("#joinForm").onsubmit = (e) => { e.preventDefault(); const c = $("#joinCode").value.replace(/\D/g, ""); $("#joinCode").value = ""; $("#dlgPair").close(); joinCode(c); };
$("#btnLeave").onclick = () => { codeRooms().forEach(leaveRoom); myCode = null; sessionStorage.removeItem("ps-code"); $("#dlgPair").close(); toast("Appairage arrêté"); };
let scanStream = null;
let jsqrP = null;
const loadJsQR = () => jsqrP ||= new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "/vendor/jsqr.js"; sc.onload = () => res(window.jsQR); sc.onerror = rej; document.head.appendChild(sc); });
function handleScanned(raw) {
  if (!raw) return false;
  const c = /[?&]c=(\d{6})/.exec(raw);
  if (c) { stopScan(); $("#dlgPair").close(); haptic(30); joinCode(c[1]); return true; }
  try {
    const u = new URL(raw), g = u.searchParams.get("g");
    if (g && /^[a-z0-9]{12}$/.test(g)) { stopScan(); $("#dlgPair").close(); haptic(30); const n = u.searchParams.get("gn") || "Groupe"; joinGroup(g, n); toast(`Groupe « ${n} » rejoint`); return true; }
  } catch {}
  return false;
}
$("#btnScan").onclick = async () => {
  const v = $("#scanVideo");
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    v.srcObject = scanStream; v.classList.remove("hidden"); await v.play();
    $("#btnScan").textContent = "Vise le QR code de l'autre appareil…";
    let detect;
    if ("BarcodeDetector" in window) { const det = new BarcodeDetector({ formats: ["qr_code"] }); detect = async () => (await det.detect(v))[0]?.rawValue; }
    else {
      const jsQR = await loadJsQR();
      const cv = document.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true });
      detect = async () => {
        const w = v.videoWidth, h = v.videoHeight; if (!w) return null;
        const k = Math.min(1, 640 / Math.max(w, h)); cv.width = w * k | 0; cv.height = h * k | 0;
        cx.drawImage(v, 0, 0, cv.width, cv.height);
        return jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "dontInvert" })?.data;
      };
    }
    const loop = async () => {
      if (!scanStream) return;
      try { if (handleScanned(await detect())) return; } catch {}
      setTimeout(loop, 120);
    };
    loop();
  } catch { toast("Caméra indisponible : autorise l'accès à la caméra pour Passalis"); }
};
function stopScan() { scanStream?.getTracks().forEach((t) => t.stop()); scanStream = null; $("#scanVideo").classList.add("hidden"); $("#btnScan").textContent = "Scanner un QR code"; }
$("#dlgPair").addEventListener("close", stopScan);

/* ================= Compte ================= */
let accMode = "login";
function openAccount(reason) {
  if (auth) return openSettings();
  $("#accTitle").textContent = reason === "relay" ? "Relais nécessaire" : reason === "link" ? "Compte nécessaire pour les liens" : "Compte Passalis";
  $("#accIntro").innerHTML = reason === "relay"
    ? "Cet appareil n'est pas joignable directement (réseau différent). Connecte-toi pour passer par le <b>relais sécurisé</b>. Les fichiers restent chiffrés de bout en bout."
    : reason === "link" ? "Les liens de téléchargement sont stockés chiffrés pendant quelques heures ou jours : un compte gratuit est nécessaire pour en créer. Le destinataire, lui, n'a besoin de rien."
    : "Un compte permet d'utiliser le relais sécurisé quand les appareils ne sont pas sur le même réseau (4G, autre Wi-Fi, réseau d'entreprise). Sur le même Wi-Fi, aucun compte n'est nécessaire.";
  setAccMode(accMode); $("#accErr").classList.add("hidden");
  if (!$("#dlgAccount").open) $("#dlgAccount").showModal();
}
function setAccMode(m) {
  accMode = m;
  $$("#accTabs button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  $$(".signup-only").forEach((e) => e.classList.toggle("hidden", m !== "signup"));
  $("#accPass").autocomplete = m === "signup" ? "new-password" : "current-password";
  $("#accSubmit").textContent = m === "signup" ? "Créer mon compte" : "Se connecter";
}
$("#accTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-mode]"); if (b) setAccMode(b.dataset.mode); });
$("#accForm").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("#accSubmit"), err = $("#accErr");
  err.classList.add("hidden"); btn.disabled = true;
  try {
    const r = await fetch(`/api/auth/${accMode}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("#accEmail").value, password: $("#accPass").value, name: $("#accName").value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(j.error || "Erreur, réessaie");
    try { ls.set("vault", await (await drops()).vaultFromPassword($("#accEmail").value, $("#accPass").value)); } catch {}
    $("#accPass").value = "";
    setAuth({ token: j.token, user: j.user });
    $("#dlgAccount").close();
    toast(accMode === "signup" ? "Compte créé · relais activé ✓" : "Connecté · relais activé ✓");
  } catch (x) { err.textContent = x.message; err.classList.remove("hidden"); }
  finally { btn.disabled = false; }
};
function renderAccount() { renderAccountIn($("#accountBox")); renderAccountIn($("#accountBox2")); }
function renderAccountIn(box) {
  if (!box) return;
  if (auth) {
    box.innerHTML = `<span class="who">${esc(auth.user.name || auth.user.email)}<br><small class="muted">${esc(auth.user.email)} · relais actif</small></span><span style="display:flex;gap:6px"><button class="ghost" id="accOut">Déconnexion</button></span>`;
    $("#accOut", box).onclick = () => { setAuth(null); toast("Déconnecté"); };
  } else {
    box.innerHTML = `<span class="who muted">Non connecté · relais désactivé</span><button id="accIn">Se connecter</button>`;
    $("#accIn", box).onclick = () => { if ($("#dlgSettings").open) $("#dlgSettings").close(); openAccount(); };
  }
}
$("#relayPill").onclick = () => (auth ? openSettings() : openAccount());

/* ================= Réglages ================= */
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
function openSettings() {
  $("#setName").value = me.name; $("#setTheme").value = settings.theme;
  $("#setNotif").checked = NATIVE ? !!settings.notif : settings.notif && "Notification" in window && Notification.permission === "granted";
  $("#setNotif").disabled = !NATIVE && !("Notification" in window);
  $("#setHistory").checked = settings.history;
  $("#setHeic").checked = settings.heic !== false;
  $("#setAuto").checked = settings.autoSave !== false;
  $("#setClip").checked = !!settings.clipSync; $("#setClip").closest(".set-row").classList.toggle("hidden", !auth);
  renderTrusted(); renderAccount(); paintSeg();
  $("#verLine").textContent = `Passalis ${APP_VERSION}` + (nativeInfo ? ` · appli Android ${nativeInfo.versionName}` : NATIVE ? "" : " · version web");
  const ib = $("#installBox");
  if (isStandalone() || NATIVE) ib.classList.add("hidden");
  else if (installEvt) { ib.innerHTML = `<span>Installer Passalis comme une appli</span><button class="mini" id="btnInstall" style="width:auto;padding:0 14px">Installer</button>`; ib.classList.remove("hidden"); $("#btnInstall").onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; ib.classList.add("hidden"); }; }
  else if (me.device === "android" || me.device === "tablette") { ib.innerHTML = `<span>Appli Android : transferts écran éteint, menu Partager, vidéos compressées</span><a class="mini" href="/passalis.apk" style="width:auto;padding:8px 14px;border-radius:11px;background:var(--accent);color:#fff;text-decoration:none;font-weight:600">Télécharger</a>`; ib.classList.remove("hidden"); }
  else if (/iphone|ipad/.test(me.device)) { ib.innerHTML = `<span>Pour l'installer : bouton <b>Partager</b> de Safari → <b>Sur l'écran d'accueil</b>.</span>`; ib.classList.remove("hidden"); }
  else ib.classList.add("hidden");
  $("#dlgSettings").showModal();
}
function renderTrusted() {
  const ids = Object.keys(trusted);
  $("#trustedList").innerHTML = ids.length ? ids.map((u) => `<div class="tr"><span>${esc(trusted[u])}</span><button class="text-btn danger" data-untrust="${esc(u)}">Retirer</button></div>`).join("") : `<span class="muted small">Aucun. Coche « Toujours accepter » lors d'une réception.</span>`;
}
$("#trustedList").addEventListener("click", (e) => { const u = e.target.dataset.untrust; if (!u) return; delete trusted[u]; ls.set("trusted", trusted); renderTrusted(); renderPeers(); });
$("#btnSettings").onclick = openSettings;
$("#meNode").onclick = openSettings;
$("#setNotif").addEventListener("change", async (e) => {
  if (NATIVE) { if (e.target.checked) { const r = await (await nat()).P.requestNotifications().catch(() => ({ granted: false })); if (!r.granted) { e.target.checked = false; toast("Notifications refusées"); } } return; }
  if (e.target.checked && Notification.permission !== "granted") {
    const p = await Notification.requestPermission();
    if (p !== "granted") { e.target.checked = false; toast("Notifications refusées par le navigateur"); }
  }
});
function paintSeg() { $$("#segTheme button").forEach((b) => b.classList.toggle("on", b.dataset.v === $("#setTheme").value)); }
$("#segTheme").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b) return; $("#setTheme").value = b.dataset.v; paintSeg(); applySettings(); });
$("#setName").addEventListener("change", () => applySettings());
$("#setName").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); } });
$$("#dlgSettings .switch").forEach((x) => x.addEventListener("change", () => setTimeout(applySettings, 0)));
let setToastT = null;
async function applySettings() {
  const n = $("#setName").value.trim().slice(0, 40);
  if (n && n !== me.name) {
    me.name = n; ls.set("name", n); renderMe();
    for (const r of rooms.values()) if (r.ws && r.ws.readyState === 1) r.ws.send(JSON.stringify({ type: "rename", name: n }));
  }
  settings.theme = $("#setTheme").value; settings.notif = $("#setNotif").checked;
  settings.heic = $("#setHeic").checked; settings.clipSync = $("#setClip").checked; settings.autoSave = $("#setAuto").checked;
  if (settings.clipSync && navigator.permissions) navigator.clipboard?.readText?.().catch(() => {});
  const hadHistory = settings.history; settings.history = $("#setHistory").checked;
  ls.set("settings", settings); applyTheme();
  if (hadHistory && !settings.history) await dbTx("readwrite", (s) => s.clear());
  if (!hadHistory && settings.history) for (const e of [...received].reverse()) await saveEntry(e);
  clearTimeout(setToastT); setToastT = setTimeout(() => toast("Enregistré ✓"), 250);
}

/* ================= Onglets ================= */
const TABS = ["send", "recv", "saved", "vault", "code", "secret", "devices"];
let curTab = ls.get("tab", "send");
function setTab(t, anim) {
  if (!TABS.includes(t)) t = "send";
  const dir = TABS.indexOf(t) - TABS.indexOf(curTab);
  curTab = t; ls.set("tab", t);
  $$(".pane[data-pane]").forEach((p) => {
    const on = p.dataset.pane === t;
    p.classList.toggle("hidden", !on);
    if (on && anim && dir) { p.classList.remove("in-left", "in-right"); void p.offsetWidth; p.classList.add(dir > 0 ? "in-right" : "in-left"); }
  });
  $$("#tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  if (t === "recv") $("#recvBanner").classList.add("hidden");
  if (t === "recv" && freshCount) { clearTimeout(freshT); freshT = setTimeout(clearFresh, 8000); }
  if (t === "secret") { myMsgs.forEach((m) => { if (m.st) m.seen = m.st.events.length; }); saveMyMsgs(); updateBadges(); }
  window.dispatchEvent(new CustomEvent("passalis:tab", { detail: t }));
  scrollTo({ top: 0 });
}
$("#tabbar").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) { haptic(8); setTab(b.dataset.tab, true); } });
function updateBadges() {
  const r = $("#tbRecv"); r.textContent = freshCount > 99 ? "99+" : freshCount; r.classList.toggle("hidden", !freshCount);
  const nsec = myMsgs.filter((m) => m.st && m.st.events.length > (m.seen || 0)).length;
  const sc = $("#tbSecret"); sc.textContent = nsec; sc.classList.toggle("hidden", !nsec);
  const on = auth ? myOnlinePeers().length : 0;
  const d = $("#tbDev"); d.textContent = on || ""; d.classList.toggle("hidden", !on);
}
// Glisser pour changer d'onglet
{
  let x0 = 0, y0 = 0, t0 = 0, ok = false;
  $("main").addEventListener("touchstart", (e) => {
    const t = e.target;
    ok = !(t.closest("input,textarea,select,.mine,.seccards,.tabs,.stage .peer") || document.querySelector("dialog[open]") || selectMode);
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
  }, { passive: true });
  $("main").addEventListener("touchend", (e) => {
    if (!ok) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - t0 < 600) {
      const i = TABS.indexOf(curTab) + (dx < 0 ? 1 : -1);
      if (i >= 0 && i < TABS.length) { haptic(8); setTab(TABS[i], true); }
    }
  }, { passive: true });
}
$$("#secgrid button, .secgrid button").forEach((b) => b.addEventListener("click", () => (b.dataset.sec === "link" ? openLinkDialog() : openSecret(b.dataset.sec))));
$("#btnPair2").onclick = () => $("#btnPair").click();

/* ---- Nouveautés & mise à jour de l'appli ---- */
let nativeInfo = null;
function showNews(onlyNew) {
  const seen = ls.get("seenVersion", null);
  const list = onlyNew && seen ? NEWS.filter((n) => n.v > seen) : NEWS;
  if (!list.length) return;
  $("#newsBody").innerHTML = list.map((n) => `<div class="news"><div class="nv"><b>Version ${n.v}</b><span class="muted small">${n.date}</span></div><ul>${n.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("");
  ls.set("seenVersion", APP_VERSION);
  $("#dlgNews").showModal();
}
$("#btnNews").onclick = () => { $("#dlgSettings").close(); showNews(false); };
$("#btnGuide").onclick = () => { $("#dlgSettings").close(); $("#guideSearch").value = ""; filterGuide(""); $("#dlgGuide").showModal(); };
function filterGuide(q) {
  q = q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const norm = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let any = false;
  document.querySelectorAll("#guideBody .gsec").forEach((sec, i) => {
    let hit = false;
    sec.querySelectorAll("li").forEach((li) => { const ok = !q || norm(li.textContent + " " + sec.querySelector("summary").textContent).includes(q); li.classList.toggle("hidden", !ok); hit ||= ok; });
    sec.classList.toggle("hidden", !hit); if (q) sec.open = hit; else sec.open = i === 0; any ||= hit;
  });
  $("#guideNone").classList.toggle("hidden", any);
}
$("#guideSearch").oninput = (e) => filterGuide(e.target.value);
$("#btnUpd").onclick = async () => { const b = $("#btnUpd"); b.disabled = true; const f = await checkUpdates(true); b.disabled = false; if (f) { $("#dlgSettings").close(); $("#updBanner").scrollIntoView({ behavior: "smooth" }); } };
let lastUpdCheck = 0;
async function checkUpdates(manual = false) {
  lastUpdCheck = Date.now();
  let found = false;
  try {
    if (NATIVE) {
      nativeInfo = await (await nat()).P.info();
      const r = await (await fetch("/android-version.json?t=" + Date.now(), { cache: "no-store" })).json();
      if (r.version > Number(nativeInfo.versionCode || 0)) { found = true; showUpdBanner("apk", `1.0.${r.version}`, `installée : ${nativeInfo.versionName || "?"}`); }
    }
    if (!found) {
      const js = await (await fetch("/app.js?t=" + Date.now(), { cache: "no-store" })).text();
      const v = (js.match(/APP_VERSION = "([^"]+)"/) || [])[1];
      if (v && v !== APP_VERSION) {
        found = true;
        // Rien en cours : on recharge tout seul sur la nouvelle version
        if (!manual && activeTransfers === 0 && !document.querySelector("dialog[open]") && !document.activeElement?.matches?.("input,textarea")) { location.reload(); return true; }
        showUpdBanner("web", v, `actuelle : ${APP_VERSION}`);
      }
    }
  } catch {}
  if (manual && !found) toast("Tu as déjà la dernière version ✓");
  return found;
}
function showUpdBanner(kind, v, sub) {
  const b = $("#updBanner");
  b.innerHTML = `<span class="av sm">${I.down}</span><div class="info"><b>${kind === "apk" ? "Mise à jour de l'appli" : "Nouvelle version"} ${esc(v)}</b><div class="muted small">${esc(sub)}</div><div class="bar hidden" style="margin-top:6px"><i style="width:0"></i></div></div><button class="mini upd-go" style="width:auto;padding:8px 14px;border-radius:11px;background:var(--accent);color:#fff;font-weight:600">Mettre à jour</button>`;
  b.classList.remove("hidden");
  $(".upd-go", b).onclick = () => (kind === "apk" ? installApk(b) : location.reload());
}
async function installApk(b) {
  const btn = $(".upd-go", b), bar = $(".bar", b);
  btn.disabled = true; btn.textContent = "Téléchargement…";
  try {
    const n = await nat();
    const h = await n.P.addListener?.("updProgress", (p) => { bar.classList.remove("hidden"); $("i", bar).style.width = p.pct + "%"; });
    await n.P.installUpdate({ url: location.origin + "/passalis.apk" });
    btn.textContent = "Installer…";
    h?.remove?.();
  } catch (err) {
    const m = String(err && err.message || err);
    if (m === "permission") { toast("Autorise « Installer des applis inconnues » pour Passalis, puis touche à nouveau Mettre à jour.", 7000); }
    else if (/not implemented|unimplemented|not a function/i.test(m)) {
      // Ancienne version de l'appli : mise à jour à faire une fois depuis le navigateur
      try { await navigator.clipboard.writeText(location.origin + "/passalis.apk"); } catch {}
      toast("Pour cette fois : ouvre Chrome et colle le lien (copié) " + location.host + "/passalis.apk. Ensuite, la mise à jour se fera ici en un geste.", 12000);
    } else toast(m, 6000);
    btn.disabled = false; btn.textContent = "Mettre à jour";
  }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - lastUpdCheck > 10 * 60e3) checkUpdates(); });
setInterval(() => { if (document.visibilityState === "visible") checkUpdates(); }, 60 * 60e3);

/* ================= Démarrage ================= */
if (!window.RTCPeerConnection) toast("Ce navigateur ne gère pas WebRTC : utilise Safari, Chrome ou Firefox.", 8000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data === "shared") loadShared(); });
renderMe(); renderPeers(); updateStatus(); updateRelayPill();
if (auth) fetch("/api/auth/me", { headers: authHeaders() }).then((r) => { if (r.status === 401) setAuth(null, true); }).catch(() => {});
joinRoom("local");
if (auth) { joinRoom("account"); refreshDevices(); }
groups.forEach((g) => joinRoom("grp:" + g.id));
{ const qs = new URLSearchParams(location.search); const g = qs.get("g");
  if (g && /^[a-z0-9]{12}$/.test(g)) { joinGroup(g, qs.get("gn") || "Groupe"); history.replaceState(null, "", "/"); toast(`Groupe « ${qs.get("gn") || "Groupe"} » rejoint`); } }
// L'IP publique peut être en IPv4 sur un appareil et en IPv6 sur l'autre : on rejoint aussi les deux familles
(async () => {
  const get = (u) => Promise.race([fetch(u, { cache: "no-store" }).then((r) => r.text()), new Promise((_, rej) => setTimeout(rej, 4000))]).then((t) => t.trim()).catch(() => null);
  const [v4, v6] = await Promise.all([get("https://api.ipify.org"), get("https://api6.ipify.org")]);
  if (v4 && /^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) joinRoom("net:" + v4);
  if (v6 && v6.includes(":") && /^[0-9a-f:]+$/i.test(v6)) joinRoom("net:" + v6);
})();
const qc = new URLSearchParams(location.search).get("c");
if (qc && /^\d{6}$/.test(qc)) { joinRoom(qc); history.replaceState(null, "", "/"); toast(`Appairage avec le code ${qc}…`); }
if (myCode) joinRoom(myCode);
if (new URLSearchParams(location.search).has("qr")) { history.replaceState(null, "", "/"); openSecret(); }
if (new URLSearchParams(location.search).has("pair")) { history.replaceState(null, "", "/"); $("#btnPair").click(); }
loadHistory().then(loadShared).then(pollInbox);
renderMsgs(); pollMsgs(false);
renderGroups(); renderAccount(); setTab(curTab); updateBadges(); claimInstance();
checkUpdates();
if (ls.get("seenVersion", null) !== APP_VERSION) setTimeout(() => { if (!document.querySelector("dialog[open]")) showNews(!!ls.get("seenVersion", null)); else ls.set("seenVersion", APP_VERSION); }, 1500);
setInterval(() => $$("#received .item").forEach((el) => { const e = received.find((x) => x.id === el.dataset.id); const a = $(".ago", el); if (e && a) a.textContent = fmtAgo(e.at); }), 60000);

window.__passalis = { me, allPeers, sendFiles, sendText, conns, received,
  getAuth: () => auth, authHeaders, toast, esc, copy, haptic, fmtAgo, setPending, setTab, openAccount, linkify, setAuthExpired: () => setAuth(null, true) };
window.PassalisSaves?.init(); window.PassalisVault?.init(); window.PassalisCode?.init();
{ const qs = new URLSearchParams(location.search); const sd = qs.get("send"), tb = qs.get("tab");
  if (tb && TABS.includes(tb)) { history.replaceState(null, "", "/"); setTimeout(() => setTab(tb), 0); }
  if (sd) { history.replaceState(null, "", "/"); setTab("send"); setPending({ text: sd.slice(0, 100000) }); } }
$("#dlgSettings").addEventListener("close", () => { const n = $("#setName").value.trim(); if (n && n !== me.name) applySettings(); });
})();
