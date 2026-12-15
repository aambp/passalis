/* Passalis — transfert P2P (WebRTC) entre iPhone, Android et ordinateurs. AMN Conseil. */
(() => {
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CHUNK = 64 * 1024, BLOCK = 1024 * 1024, HIGH_WATER = 8 * 1024 * 1024, LOW_WATER = 1024 * 1024;
const HISTORY_MAX = 60;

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
  const r = rooms.get(room); if (!r) return;
  if (room === "account" && !auth) return leaveRoom(room);
  const q = new URLSearchParams({ room, id: me.id, uid: me.uid, name: me.name, device: me.device });
  if (room === "account") q.set("token", auth.token);
  const ws = new WebSocket(`${wsBase}?${q}`);
  r.ws = ws;
  ws.onopen = () => { r.retry = 0; updateStatus(); clearInterval(r.ping); r.ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000); };
  ws.onmessage = (ev) => {
    if (ev.data === "pong") return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === "peers") { r.peers = new Map(m.peers.map((p) => [p.id, p])); renderPeers(); }
    else if (m.type === "signal") onSignal(m.from, m.data);
  };
  ws.onclose = () => {
    clearInterval(r.ping);
    if (rooms.get(room) !== r || r.ws !== ws) return;
    r.peers.clear(); renderPeers(); updateStatus();
    r.timer = setTimeout(() => connectRoom(room), Math.min(15000, 800 * 2 ** r.retry++));
  };
}
function allPeers() {
  const m = new Map();
  for (const r of rooms.values()) for (const p of r.peers.values()) m.set(p.id, p);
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
function reconnectAll() { for (const [room, r] of rooms) if (!r.ws || r.ws.readyState > 1) { clearTimeout(r.timer); r.retry = 0; connectRoom(room); } }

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
  updateRelayPill(); renderAccount();
  if (a) { iceServers(); joinRoom("account"); } else leaveRoom("account");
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

/* ================= Protocole =================
   JSON : offer / answer / file / end / cancel / text      binaire : morceaux du fichier en cours */
const outgoing = new Map(), incoming = new Map();
const peerProgress = new Map(); // peerId -> 0..1 (anneau sur l'avatar)

function onChannelMessage(conn, ch, data) {
  if (typeof data !== "string") {
    const rx = ch._rx; if (!rx) return;
    rx.parts.push(data); rx.st.done += data.byteLength;
    rx.st.ui.progress(rx.st.done, rx.st.total); setPeerProgress(conn.peerId, rx.st.done / rx.st.total);
    return;
  }
  let m; try { m = JSON.parse(data); } catch { return; }
  const peer = allPeers().get(conn.peerId) || { name: "Un appareil", device: "appareil" };
  switch (m.t) {
    case "offer": return askIncoming(conn, ch, m, peer);
    case "answer": return outgoing.get(m.tid)?.answer(m.ok);
    case "text": return receiveText(m.text, peer);
    case "cancel": {
      const o = outgoing.get(m.tid); if (o) { o.cancelled = true; o.answer && o.answer(false); o.ui?.state("Annulé par le destinataire", "err"); }
      const st = incoming.get(m.tid); if (st) { st.ui.state("Annulé par l'expéditeur", "err"); endIncoming(m.tid, ch, conn.peerId); }
      return;
    }
  }
  const st = incoming.get(m.tid); if (!st) return;
  if (m.t === "file") ch._rx = { st, i: m.i, parts: [] };
  else if (m.t === "end" && ch._rx && ch._rx.st === st) {
    const meta = st.files[m.i];
    const file = new File(ch._rx.parts, meta.name, { type: meta.type || "application/octet-stream", lastModified: meta.lastModified || Date.now() });
    ch._rx = null;
    addReceived({ id: rid(12), file, from: st.from, at: Date.now() }, true);
    if (m.i === st.files.length - 1) {
      st.ui.done("Reçu"); endIncoming(m.tid, ch, conn.peerId); haptic([20, 40, 20]);
      notify(`${st.files.length > 1 ? st.files.length + " fichiers reçus" : "Fichier reçu"} de ${st.from}`, st.files.map((f) => f.name).join(", "));
    }
  }
}
function endIncoming(tid, ch, peerId) {
  if (incoming.delete(tid)) busy(-1);
  if (ch._rx && ch._rx.st.tid === tid) ch._rx = null;
  setPeerProgress(peerId, null);
}
function failRx(ch) { for (const [tid, st] of incoming) if (st.ch === ch) { st.ui.state("Connexion perdue", "err"); endIncoming(tid, ch, st.peerId); } }

/* ---- Demandes entrantes ---- */
const askQueue = [];
function askIncoming(conn, ch, m, peer) {
  const total = m.files.reduce((a, f) => a + f.size, 0);
  if (peer.uid && trusted[peer.uid]) return acceptIncoming(conn, ch, m, peer, total);
  askQueue.push({ conn, ch, m, peer, total });
  if (askQueue.length === 1) showAsk();
  notify(`${peer.name} veut t'envoyer ${m.files.length > 1 ? m.files.length + " fichiers" : "un fichier"}`, `${fmtSize(total)} · touche pour répondre`);
}
function acceptIncoming(conn, ch, m, peer, total) {
  const ui = transferItem("in", peer, m.files, "Réception…", () => {
    try { ch.send(JSON.stringify({ t: "cancel", tid: m.tid })); } catch {}
    ui.state("Annulé", "err"); endIncoming(m.tid, ch, conn.peerId);
  });
  incoming.set(m.tid, { tid: m.tid, files: m.files, total, done: 0, ui, ch, from: peer.name, peerId: conn.peerId });
  busy(1);
  ch.send(JSON.stringify({ t: "answer", tid: m.tid, ok: true }));
}
function showAsk() {
  const q = askQueue[0]; if (!q) return;
  const { conn, ch, m, peer, total } = q;
  $("#inAv").innerHTML = deviceIcon(peer.device);
  $("#inTitle").textContent = `${peer.name} veut t'envoyer ${m.files.length > 1 ? m.files.length + " fichiers" : "un fichier"}`;
  $("#inSub").textContent = `${fmtSize(total)} · ${DEVICE_LABEL[peer.device] || ""}`;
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

/* ---- Envoi ---- */
async function sendFiles(peerId, files) {
  files = [...files].filter(Boolean);
  if (!files.length) return;
  const peer = allPeers().get(peerId) || { name: "appareil", device: "appareil" };
  const total = files.reduce((a, f) => a + f.size, 0);
  const tid = rid(12);
  const o = { cancelled: false, answer: null, ui: null };
  outgoing.set(tid, o);
  let dc;
  const ui = (o.ui = transferItem("out", peer, files, "Connexion…", () => {
    o.cancelled = true; o.answer && o.answer(false);
    try { dc && dc.send(JSON.stringify({ t: "cancel", tid })); } catch {}
    ui.state("Annulé", "err"); setPeerProgress(peerId, null);
  }));
  busy(1);
  try {
    const conn = await getConn(peerId);
    try { dc = await conn.channel(); }
    catch {
      conn.destroy();
      if (!auth) { openAccount("relay"); throw new Error(`${peer.name} est sur un autre réseau : connecte-toi pour utiliser le relais`); }
      throw new Error(`Connexion impossible avec ${peer.name}`);
    }
    const maxMsg = Math.min(CHUNK, conn.pc.sctp?.maxMessageSize || CHUNK);
    ui.state(`En attente de ${peer.name}…`);
    const ok = await new Promise((res) => {
      o.answer = res;
      dc.send(JSON.stringify({ t: "offer", tid, files: files.map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, type: f.type, lastModified: f.lastModified })) }));
    });
    o.answer = null;
    if (o.cancelled) return;
    if (!ok) { ui.state("Refusé", "err"); return; }
    ui.state("Envoi…"); ui.start();
    let sent = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      dc.send(JSON.stringify({ t: "file", tid, i }));
      for (let off = 0; off < f.size; off += BLOCK) {
        const buf = await f.slice(off, off + BLOCK).arrayBuffer();
        for (let k = 0; k < buf.byteLength; k += maxMsg) {
          if (o.cancelled) return;
          if (dc.readyState !== "open") throw new Error("Connexion perdue");
          if (dc.bufferedAmount > HIGH_WATER) await drained(dc);
          const part = buf.slice(k, k + maxMsg);
          dc.send(part); sent += part.byteLength;
        }
        const d = sent - dc.bufferedAmount; ui.progress(d, total); setPeerProgress(peerId, d / total);
      }
      dc.send(JSON.stringify({ t: "end", tid, i }));
    }
    while (dc.bufferedAmount > 0 && dc.readyState === "open" && !o.cancelled) {
      const d = sent - dc.bufferedAmount; ui.progress(d, total); setPeerProgress(peerId, d / total);
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!o.cancelled) { ui.done("Envoyé"); haptic(25); }
  } catch (e) {
    ui.state(e.message || "Erreur", "err"); toast(e.message || "Erreur de transfert");
  } finally {
    outgoing.delete(tid); busy(-1); setPeerProgress(peerId, null);
  }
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
  showTextIn(text, peer.name);
  notify(`Texte de ${peer.name}`, text.slice(0, 120));
  haptic([20, 40, 20]);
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
  if (document.visibilityState === "visible" || !settings.notif || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opt = { body, icon: "/icon-192.png", badge: "/icon-192.png", tag: "passalis", renotify: true };
    if (reg) reg.showNotification(title, opt); else new Notification(title, opt);
  } catch {}
}

/* ================= Rendu des appareils ================= */
function renderPeers() {
  const box = $("#peers");
  const peers = [...allPeers().values()].sort((a, b) => a.name.localeCompare(b.name));
  const n = peers.length;
  $("#hint").innerHTML = n
    ? `Touche un appareil pour lui envoyer quelque chose${n > 1 ? " · les raccourcis envoient à <b>tous</b>" : ""}.`
    : `Recherche des appareils… Ouvre <b>Passalis</b> sur un autre appareil du même Wi-Fi, ou touche <b>Appairer</b>.`;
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
    <div class="s"><span class="st">${esc(stateText)}</span> · ${fmtSize(total)} <span class="pc"></span></div><div class="bar"><i></i></div></div>
    <div class="btns"><button class="ghost mini" title="Annuler">${I.x}</button></div>`;
  const btn = $(".btns button", el);
  btn.onclick = () => { btn.remove(); onCancel(); };
  $("#transfers").prepend(el);
  let last = 0, t0 = 0, speed = 0, lastDone = 0, lastT = 0;
  const finish = (cls) => { $(".btns", el).innerHTML = ""; el.classList.add(cls); setTimeout(() => { el.remove(); if (!$("#transfers").children.length) $("#transfersWrap").classList.add("hidden"); }, cls === "done" ? 3000 : 6000); };
  return {
    start: () => { t0 = lastT = performance.now(); },
    state: (t, kind) => { $(".st", el).textContent = t; if (kind === "err") finish("err"); },
    done: (t) => {
      $(".st", el).textContent = t + " ✓"; $(".bar i", el).style.width = "100%";
      const secs = (performance.now() - (t0 || performance.now())) / 1000;
      $(".pc", el).textContent = secs > 0.5 ? `· ${fmtSize(total / secs)}/s en moyenne` : "";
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

/* ================= Reçus (historique IndexedDB) ================= */
const received = []; // {id, file?, text?, from, at, url?}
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
async function saveEntry(e) {
  if (!settings.history) return;
  const rec = { id: e.id, from: e.from, at: e.at };
  if (e.text != null) rec.text = e.text;
  else { rec.blob = e.file; rec.name = e.file.name; rec.type = e.file.type; }
  await dbTx("readwrite", (s) => s.put(rec));
  if (received.length > HISTORY_MAX) {
    const old = received.slice(HISTORY_MAX);
    await dbTx("readwrite", (s) => old.forEach((o) => s.delete(o.id)));
  }
}
async function loadHistory() {
  db = await openDB();
  if (!settings.history) return;
  const all = (await dbTx("readonly", (s) => s.getAll())) || [];
  all.sort((a, b) => a.at - b.at).slice(-HISTORY_MAX).forEach((r) => {
    const e = { id: r.id, from: r.from, at: r.at };
    if (r.text != null) e.text = r.text; else e.file = new File([r.blob], r.name, { type: r.type || "" });
    addReceived(e, false);
  });
}
function extOf(n) { const m = /\.([a-z0-9]{1,5})$/i.exec(n); return m ? m[1] : ""; }
function addReceived(e, persist) {
  received.unshift(e);
  if (persist) saveEntry(e);
  const el = document.createElement("div"); el.className = "item"; el.dataset.id = e.id;
  if (e.text != null) {
    el.innerHTML = `<span class="thumb">${I.text}</span>
      <div class="info"><div class="t">${esc(e.text.slice(0, 120))}</div><div class="s">Texte · ${esc(e.from)} · ${fmtAgo(e.at)}</div></div>
      <div class="btns"><button class="ghost mini cp" title="Copier">${I.copy}</button></div>`;
    $(".cp", el).onclick = () => copy(e.text);
    $(".thumb", el).onclick = $(".info", el).onclick = () => showTextIn(e.text, e.from);
  } else {
    const f = e.file; e.url = URL.createObjectURL(f);
    const isImg = f.type.startsWith("image/"), isVid = f.type.startsWith("video/");
    const thumb = isImg ? `<img class="thumb" src="${e.url}" alt="" loading="lazy">` : isVid ? `<video class="thumb" src="${e.url}#t=0.1" muted playsinline preload="metadata"></video>` : `<span class="thumb">${esc(extOf(f.name) || "fichier")}</span>`;
    el.innerHTML = `${thumb}
      <div class="info"><div class="t">${esc(f.name)}</div><div class="s">${fmtSize(f.size)} · ${esc(e.from)} · ${fmtAgo(e.at)}</div></div>
      <div class="btns">${canShareFiles([f]) ? `<button class="ghost mini sh" title="Partager / enregistrer dans Photos">${I.share}</button>` : ""}<button class="mini dl" title="Enregistrer">${I.down}</button></div>`;
    $(".dl", el).onclick = () => download(f, e.url);
    const sh = $(".sh", el); if (sh) sh.onclick = () => shareFiles([f]);
    $(".thumb", el).onclick = () => view(e);
  }
  $("#received").prepend(el);
  renderReceivedHead();
}
function renderReceivedHead() {
  $("#receivedWrap").classList.toggle("hidden", received.length === 0);
  $("#recvCount").textContent = received.length ? `(${received.length})` : "";
  $("#btnSaveAll").classList.toggle("hidden", !received.some((e) => e.file));
}
const canShareFiles = (files) => { try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; } };
async function shareFiles(files) { try { await navigator.share({ files }); } catch (e) { if (e.name !== "AbortError") toast("Partage impossible"); } }
function download(file, url) {
  const a = document.createElement("a");
  a.href = url || URL.createObjectURL(file); a.download = file.name.split("/").pop(); a.rel = "noopener";
  document.body.append(a); a.click(); a.remove();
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
  const files = received.filter((e) => e.file).map((e) => e.file);
  if (!files.length) return;
  if (canShareFiles(files) && matchMedia("(hover:none)").matches) return shareFiles(files);
  for (const e of received.filter((x) => x.file)) { download(e.file, e.url); await new Promise((r) => setTimeout(r, 350)); }
};
$("#btnClear").onclick = async () => {
  if (!confirm("Effacer tous les éléments reçus de cet appareil ?")) return;
  received.splice(0).forEach((e) => e.url && URL.revokeObjectURL(e.url));
  $("#received").innerHTML = ""; renderReceivedHead();
  await dbTx("readwrite", (s) => s.clear());
};

/* ================= Choix de la cible et des contenus ================= */
let target = null; // peerId ou "all"
let pending = null; // { files } ou { text } en attente (partage, coller)
const targets = () => (target === "all" ? [...allPeers().keys()] : target ? [target] : []);
function dispatchFiles(files) {
  const t = targets(); if (!files || !files.length || !t.length) return;
  if (t.length > 1) toast(`Envoi à ${t.length} appareils`);
  t.forEach((id) => sendFiles(id, files));
}
function dispatchText(text) { targets().forEach((id) => sendText(id, text)); }

$("#peers").addEventListener("click", (e) => {
  const b = e.target.closest(".peer"); if (!b) return;
  haptic(10); target = b.dataset.id;
  if (pending) { const p = pending; clearPending(); p.files ? dispatchFiles(p.files) : dispatchText(p.text); return; }
  openSendSheet();
});
function openSendSheet() {
  const p = allPeers().get(target);
  if (target === "all") { $("#sendAv").innerHTML = I.share; $("#sendName").textContent = "Tous les appareils"; $("#sendSub").textContent = `${allPeers().size} appareils`; }
  else if (p) { $("#sendAv").innerHTML = deviceIcon(p.device); $("#sendName").textContent = p.name; $("#sendSub").textContent = DEVICE_LABEL[p.device] || ""; }
  $("#sheetSend").showModal();
}
$("#sheetSend").addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (!b) return; $("#sheetSend").close(); doAction(b.dataset.act); });
function doAction(act) {
  const pick = { files: "#pickFiles", media: "#pickMedia", camera: "#pickCamera", folder: "#pickFolder" }[act];
  if (pick) { const inp = $(pick); inp.value = ""; inp.click(); return; }
  if (act === "text") openTextDialog();
  if (act === "clip") sendClipboard();
}
["#pickFiles", "#pickMedia", "#pickCamera", "#pickFolder"].forEach((s) => $(s).addEventListener("change", (e) => dispatchFiles(e.target.files)));
function openTextDialog() {
  const p = allPeers().get(target);
  $("#textTo").textContent = target === "all" ? `À tous les appareils (${allPeers().size})` : p ? `À ${p.name}` : "";
  $("#textInput").value = ""; $("#dlgText").showModal(); setTimeout(() => $("#textInput").focus(), 50);
}
$("#textSend").onclick = () => { const t = $("#textInput").value; if (!t.trim()) return; $("#dlgText").close(); dispatchText(t); };
$("#textInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#textSend").click(); });
async function sendClipboard() {
  try {
    if (navigator.clipboard.read) {
      const items = await navigator.clipboard.read(); const files = [];
      for (const it of items) {
        const img = it.types.find((t) => t.startsWith("image/"));
        if (img) { const b = await it.getType(img); files.push(new File([b], `presse-papiers-${Date.now()}.${img.split("/")[1] || "png"}`, { type: img })); }
      }
      if (files.length) return dispatchFiles(files);
    }
    const t = await navigator.clipboard.readText();
    if (t) dispatchText(t); else toast("Presse-papiers vide");
  } catch { toast("Accès au presse-papiers refusé — colle le texte à la place"); openTextDialog(); }
}
$("#quick").addEventListener("click", (e) => {
  const b = e.target.closest("[data-quick]"); if (!b) return;
  const n = allPeers().size;
  if (!n) return toast("Aucun appareil visible pour l'instant");
  target = n === 1 ? [...allPeers().keys()][0] : "all";
  doAction(b.dataset.quick);
});

/* ---- Contenu en attente (partage Android, coller) ---- */
function setPending(p) {
  pending = p;
  const b = $("#pendingBanner");
  const what = p.files ? (p.files.length > 1 ? `${p.files.length} fichiers` : esc(p.files[0].name)) : "Un texte";
  b.innerHTML = `<span class="av sm">${p.files ? I.file : I.text}</span><div class="info"><b>${what}</b> prêt à envoyer<div class="muted small">Touche un appareil${allPeers().size > 1 ? " ou « Tous »" : ""}</div></div>${allPeers().size > 1 ? '<button class="mini all" title="Envoyer à tous">Tous</button>' : ""}<button class="ghost mini cl">${I.x}</button>`;
  $(".cl", b).onclick = clearPending;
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
  $("#btnScan").classList.toggle("hidden", !("BarcodeDetector" in window && navigator.mediaDevices?.getUserMedia));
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
$("#btnScan").onclick = async () => {
  const v = $("#scanVideo");
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    v.srcObject = scanStream; v.classList.remove("hidden"); await v.play();
    const det = new BarcodeDetector({ formats: ["qr_code"] });
    const loop = async () => {
      if (!scanStream) return;
      try {
        const codes = await det.detect(v);
        const raw = codes[0]?.rawValue;
        const m = raw && /[?&]c=(\d{6})/.exec(raw);
        if (m) { stopScan(); $("#dlgPair").close(); haptic(30); return joinCode(m[1]); }
      } catch {}
      requestAnimationFrame(loop);
    };
    loop();
  } catch { toast("Caméra indisponible"); }
};
function stopScan() { scanStream?.getTracks().forEach((t) => t.stop()); scanStream = null; $("#scanVideo").classList.add("hidden"); }
$("#dlgPair").addEventListener("close", stopScan);

/* ================= Compte ================= */
let accMode = "login";
function openAccount(reason) {
  if (auth) return openSettings();
  $("#accTitle").textContent = reason === "relay" ? "Relais nécessaire" : "Compte Passalis";
  $("#accIntro").innerHTML = reason === "relay"
    ? "Cet appareil n'est pas joignable directement (réseau différent). Connecte-toi pour passer par le <b>relais sécurisé</b>. Les fichiers restent chiffrés de bout en bout."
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
    $("#accPass").value = "";
    setAuth({ token: j.token, user: j.user });
    $("#dlgAccount").close();
    toast(accMode === "signup" ? "Compte créé · relais activé ✓" : "Connecté · relais activé ✓");
  } catch (x) { err.textContent = x.message; err.classList.remove("hidden"); }
  finally { btn.disabled = false; }
};
function renderAccount() {
  const box = $("#accountBox"); if (!box) return;
  if (auth) {
    box.innerHTML = `<span class="who">${esc(auth.user.name || auth.user.email)}<br><small class="muted">${esc(auth.user.email)} · relais actif</small></span><span style="display:flex;gap:6px"><button class="ghost" id="accOut">Déconnexion</button></span>`;
    $("#accOut").onclick = () => { setAuth(null); toast("Déconnecté"); };
  } else {
    box.innerHTML = `<span class="who muted">Non connecté · relais désactivé</span><button id="accIn">Se connecter</button>`;
    $("#accIn").onclick = () => { $("#dlgSettings").close(); openAccount(); };
  }
}
$("#relayPill").onclick = () => (auth ? openSettings() : openAccount());

/* ================= Réglages ================= */
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
function openSettings() {
  $("#setName").value = me.name; $("#setTheme").value = settings.theme;
  $("#setNotif").checked = settings.notif && "Notification" in window && Notification.permission === "granted";
  $("#setNotif").disabled = !("Notification" in window);
  $("#setHistory").checked = settings.history;
  renderTrusted(); renderAccount();
  const ib = $("#installBox");
  if (isStandalone()) ib.classList.add("hidden");
  else if (installEvt) { ib.innerHTML = `<span>Installer Passalis comme une appli</span><button class="mini" id="btnInstall" style="width:auto;padding:0 14px">Installer</button>`; ib.classList.remove("hidden"); $("#btnInstall").onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; ib.classList.add("hidden"); }; }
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
  if (e.target.checked && Notification.permission !== "granted") {
    const p = await Notification.requestPermission();
    if (p !== "granted") { e.target.checked = false; toast("Notifications refusées par le navigateur"); }
  }
});
$("#setSave").onclick = async () => {
  const n = $("#setName").value.trim().slice(0, 40);
  if (n && n !== me.name) {
    me.name = n; ls.set("name", n); renderMe();
    for (const r of rooms.values()) if (r.ws && r.ws.readyState === 1) r.ws.send(JSON.stringify({ type: "rename", name: n }));
  }
  settings.theme = $("#setTheme").value; settings.notif = $("#setNotif").checked;
  const hadHistory = settings.history; settings.history = $("#setHistory").checked;
  ls.set("settings", settings); applyTheme();
  if (hadHistory && !settings.history) await dbTx("readwrite", (s) => s.clear());
  if (!hadHistory && settings.history) for (const e of [...received].reverse()) await saveEntry(e);
  $("#dlgSettings").close(); toast("Réglages enregistrés");
};

/* ================= Démarrage ================= */
if (!window.RTCPeerConnection) toast("Ce navigateur ne gère pas WebRTC : utilise Safari, Chrome ou Firefox.", 8000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data === "shared") loadShared(); });
renderMe(); renderPeers(); updateStatus(); updateRelayPill();
if (auth) fetch("/api/auth/me", { headers: authHeaders() }).then((r) => { if (r.status === 401) setAuth(null, true); }).catch(() => {});
joinRoom("local");
if (auth) joinRoom("account");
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
if (new URLSearchParams(location.search).has("pair")) { history.replaceState(null, "", "/"); $("#btnPair").click(); }
loadHistory().then(loadShared);
setInterval(() => $$("#received .item .s").forEach((s, i) => { const e = received[i]; if (e) s.textContent = s.textContent.replace(/(à l'instant|il y a [^·]+|\d+ \S+\.?)$/, fmtAgo(e.at)); }), 60000);

window.__passalis = { me, allPeers, sendFiles, sendText, conns };
})();
