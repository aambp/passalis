/* Passalis — transfert de fichiers P2P (WebRTC) entre iPhone, Android et ordinateurs. */
(() => {
"use strict";

const $ = (s) => document.querySelector(s);
const CHUNK = 64 * 1024;          // taille d'un message DataChannel
const BLOCK = 1024 * 1024;        // lecture disque par blocs de 1 Mo
const HIGH_WATER = 8 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

/* ---------- Identité ---------- */
const rid = (n = 10) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
const me = {
  id: sessionStorage.getItem("ps-id") || rid(),
  name: localStorage.getItem("ps-name") || randomName(),
  device: detectDevice(),
};
sessionStorage.setItem("ps-id", me.id);
localStorage.setItem("ps-name", me.name);

function randomName() {
  const a = ["Renard", "Faucon", "Lynx", "Panda", "Loutre", "Hibou", "Dauphin", "Koala", "Ours", "Tigre", "Lièvre", "Héron", "Gazelle", "Phoque", "Castor", "Fennec"];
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
const ICON_PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>';
const ICON_TABLET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>';
const ICON_PC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M1.5 20h21"/></svg>';
const deviceIcon = (d) => (d === "iphone" || d === "android" ? ICON_PHONE : d === "ipad" || d === "tablette" ? ICON_TABLET : ICON_PC);

/* ---------- Utilitaires UI ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function fmtSize(b) {
  if (b < 1024) return b + " o";
  const u = ["Ko", "Mo", "Go", "To"]; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return (b < 10 ? b.toFixed(1) : Math.round(b)) + " " + u[i];
}
let toastT;
function toast(msg, ms = 3200) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), ms);
}
document.addEventListener("click", (e) => { if (e.target.matches("[data-close]")) e.target.closest("dialog").close(); });

/* ---------- Wake lock (évite la mise en veille pendant un transfert) ---------- */
let wakeLock = null, activeTransfers = 0;
async function busy(delta) {
  activeTransfers += delta;
  try {
    if (activeTransfers > 0 && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    if (activeTransfers <= 0 && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}

/* ---------- Signalisation (WebSocket vers le Worker) ---------- */
const rooms = new Map(); // room -> { ws, peers: Map, retry }
const wsBase = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws";

function joinRoom(room) {
  if (rooms.has(room)) return;
  const r = { ws: null, peers: new Map(), retry: 0, timer: null, ping: null };
  rooms.set(room, r);
  connectRoom(room);
}
function leaveRoom(room) {
  const r = rooms.get(room); if (!r) return;
  rooms.delete(room);
  clearTimeout(r.timer); clearInterval(r.ping);
  try { r.ws && r.ws.close(); } catch {}
  renderPeers();
}
function connectRoom(room) {
  const r = rooms.get(room); if (!r) return;
  const q = new URLSearchParams({ room, id: me.id, name: me.name, device: me.device });
  const ws = new WebSocket(`${wsBase}?${q}`);
  r.ws = ws;
  ws.onopen = () => {
    r.retry = 0; updateStatus();
    clearInterval(r.ping); r.ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000);
  };
  ws.onmessage = (ev) => {
    if (ev.data === "pong") return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === "peers") {
      r.peers = new Map(m.peers.map((p) => [p.id, p]));
      renderPeers();
    } else if (m.type === "signal") {
      onSignal(m.from, m.data);
    }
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
  for (const r of rooms.values()) {
    if (r.peers.has(to) && r.ws && r.ws.readyState === 1) { r.ws.send(JSON.stringify({ type: "signal", to, data })); return true; }
  }
  return false;
}
function updateStatus() {
  const online = [...rooms.values()].some((r) => r.ws && r.ws.readyState === 1);
  const s = $("#status"); s.textContent = online ? "en ligne" : "hors ligne"; s.classList.toggle("off", !online);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  for (const [room, r] of rooms) if (!r.ws || r.ws.readyState > 1) { clearTimeout(r.timer); r.retry = 0; connectRoom(room); }
});

/* ---------- WebRTC ---------- */
let iceCache = null;
async function iceServers() {
  if (iceCache && Date.now() - iceCache.at < 3600e3) return iceCache.servers;
  try {
    const j = await (await fetch("/api/ice")).json();
    iceCache = { at: Date.now(), servers: j.iceServers };
  } catch { iceCache = { at: Date.now(), servers: [{ urls: "stun:stun.cloudflare.com:3478" }] }; }
  return iceCache.servers;
}

const conns = new Map(); // peerId -> Conn

class Conn {
  constructor(peerId, ice) {
    this.peerId = peerId;
    this.sid = rid(8);
    this.remoteSid = null;
    this.polite = me.id > peerId;
    this.makingOffer = false; this.ignoreOffer = false;
    this.dc = null; this.waiters = [];
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ice }));
    pc.onicecandidate = (e) => e.candidate && this.send({ candidate: e.candidate });
    pc.onnegotiationneeded = async () => {
      try { this.makingOffer = true; await pc.setLocalDescription(); this.send({ description: pc.localDescription }); }
      catch (e) { console.warn(e); } finally { this.makingOffer = false; }
    };
    pc.ondatachannel = (e) => this.setup(e.channel);
    pc.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(pc.connectionState)) this.destroy();
    };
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
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = LOW_WATER;
    ch._rx = null;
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
  let c = conns.get(peerId);
  if (c) return c;
  c = new Conn(peerId, await iceServers());
  conns.set(peerId, c);
  return c;
}

// Les messages d'un même pair sont traités dans l'ordre (offre avant candidats ICE)
const sigQueues = new Map();
function onSignal(from, data) {
  const q = (sigQueues.get(from) || Promise.resolve()).then(() => handleSignal(from, data)).catch((e) => console.warn(e));
  sigQueues.set(from, q);
}
async function handleSignal(from, data) {
  let c = conns.get(from);
  // Le pair a recréé sa connexion : on repart de zéro
  if (c && c.remoteSid && data.sid !== c.remoteSid) {
    if (data.description && data.description.type === "offer") { c.destroy(); c = null; }
    else return;
  }
  if (!c) c = await getConn(from);
  if (!c.remoteSid) c.remoteSid = data.sid;
  await c.onSignal(data);
}

/* ---------- Protocole de transfert ----------
   texte JSON : {t:"offer",tid,files[]} {t:"answer",tid,ok} {t:"file",tid,i} {t:"end",tid,i} {t:"cancel",tid}
   binaire    : morceaux du fichier en cours                                                          */
const outgoing = new Map(); // tid -> { answer:fn, cancelled }
const incoming = new Map(); // tid -> state

function onChannelMessage(conn, ch, data) {
  if (typeof data !== "string") {
    const rx = ch._rx; if (!rx) return;
    rx.parts.push(data); rx.got += data.byteLength; rx.st.done += data.byteLength;
    rx.st.ui.progress(rx.st.done, rx.st.total);
    return;
  }
  let m; try { m = JSON.parse(data); } catch { return; }
  if (m.t === "offer") return askIncoming(conn, ch, m);
  if (m.t === "answer") return outgoing.get(m.tid)?.answer(m.ok);
  if (m.t === "cancel") {
    const o = outgoing.get(m.tid); if (o) { o.cancelled = true; o.answer && o.answer(false); }
    const st = incoming.get(m.tid); if (st) { st.ui.state("Annulé par l'expéditeur"); endIncoming(m.tid, ch); }
    return;
  }
  const st = incoming.get(m.tid); if (!st) return;
  if (m.t === "file") { ch._rx = { st, i: m.i, parts: [], got: 0 }; }
  else if (m.t === "end" && ch._rx && ch._rx.st === st) {
    const meta = st.files[m.i];
    const file = new File(ch._rx.parts, meta.name, { type: meta.type || "application/octet-stream", lastModified: meta.lastModified || Date.now() });
    ch._rx = null;
    addReceived(file, st.from);
    if (m.i === st.files.length - 1) { st.ui.state("Reçu ✓"); st.ui.progress(1, 1); setTimeout(() => st.ui.remove(), 2500); endIncoming(m.tid, ch); }
  }
}
function endIncoming(tid, ch) { if (incoming.delete(tid)) busy(-1); if (ch._rx && ch._rx.st.tid === tid) ch._rx = null; }
function failRx(ch) {
  for (const [tid, st] of incoming) if (st.ch === ch) { st.ui.state("Connexion perdue"); endIncoming(tid, ch); }
}

/* File d'attente des demandes entrantes (une boîte de dialogue à la fois) */
const askQueue = [];
function askIncoming(conn, ch, m) {
  askQueue.push({ conn, ch, m });
  if (askQueue.length === 1) showAsk();
}
function showAsk() {
  const q = askQueue[0]; if (!q) return;
  const { conn, ch, m } = q;
  const peer = allPeers().get(conn.peerId) || { name: "Un appareil" };
  const total = m.files.reduce((a, f) => a + f.size, 0);
  $("#inTitle").textContent = `${peer.name} veut t'envoyer ${m.files.length > 1 ? m.files.length + " fichiers" : "un fichier"} (${fmtSize(total)})`;
  $("#inFiles").innerHTML = m.files.map((f) => `<li><span>${esc(f.name)}</span><span>${fmtSize(f.size)}</span></li>`).join("");
  const dlg = $("#dlgIncoming");
  const done = (ok) => {
    dlg.close(); $("#inYes").onclick = $("#inNo").onclick = null;
    if (ch.readyState === "open") {
      if (ok) {
        const ui = transferItem(`De ${peer.name}`, m.files, "Réception…", () => { ch.send(JSON.stringify({ t: "cancel", tid: m.tid })); ui.state("Annulé"); endIncoming(m.tid, ch); setTimeout(() => ui.remove(), 1500); });
        incoming.set(m.tid, { tid: m.tid, files: m.files, total, done: 0, ui, ch, from: peer.name });
        busy(1);
      }
      ch.send(JSON.stringify({ t: "answer", tid: m.tid, ok }));
    }
    askQueue.shift(); showAsk();
  };
  $("#inYes").onclick = () => done(true);
  $("#inNo").onclick = () => done(false);
  dlg.oncancel = (e) => { e.preventDefault(); done(false); };
  if (!dlg.open) dlg.showModal();
  if (navigator.vibrate) navigator.vibrate(120);
}

async function sendFiles(peerId, files) {
  files = [...files].filter((f) => f && f.size >= 0);
  if (!files.length) return;
  const peer = allPeers().get(peerId) || { name: "appareil" };
  const total = files.reduce((a, f) => a + f.size, 0);
  const tid = rid(12);
  const o = { cancelled: false, answer: null };
  outgoing.set(tid, o);
  let dc;
  const ui = transferItem(`Vers ${peer.name}`, files, "Connexion…", () => {
    o.cancelled = true; o.answer && o.answer(false);
    try { dc && dc.send(JSON.stringify({ t: "cancel", tid })); } catch {}
    ui.state("Annulé"); setTimeout(() => ui.remove(), 1500);
  });
  busy(1);
  try {
    const conn = await getConn(peerId);
    try { dc = await conn.channel(); }
    catch { throw new Error("Connexion impossible avec " + peer.name + " (réseaux trop restrictifs ?)"); }
    const maxMsg = Math.min(CHUNK, conn.pc.sctp?.maxMessageSize || CHUNK);
    ui.state(`En attente de ${peer.name}…`);
    const ok = await new Promise((res) => {
      o.answer = res;
      dc.send(JSON.stringify({ t: "offer", tid, files: files.map((f) => ({ name: f.name, size: f.size, type: f.type, lastModified: f.lastModified })) }));
    });
    o.answer = null;
    if (o.cancelled) return;
    if (!ok) { ui.state("Refusé"); setTimeout(() => ui.remove(), 2500); return; }
    ui.state("Envoi…");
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
        ui.progress(sent - dc.bufferedAmount, total);
      }
      dc.send(JSON.stringify({ t: "end", tid, i }));
    }
    while (dc.bufferedAmount > 0 && dc.readyState === "open") { ui.progress(sent - dc.bufferedAmount, total); await new Promise((r) => setTimeout(r, 150)); }
    ui.progress(1, 1); ui.state("Envoyé ✓"); setTimeout(() => ui.remove(), 2500);
  } catch (e) {
    ui.state(e.message || "Erreur"); toast(e.message || "Erreur de transfert");
  } finally {
    outgoing.delete(tid); busy(-1);
  }
}
function drained(dc) {
  return new Promise((res) => {
    const h = () => { dc.removeEventListener("bufferedamountlow", h); dc.removeEventListener("close", h); res(); };
    dc.addEventListener("bufferedamountlow", h); dc.addEventListener("close", h);
  });
}

/* ---------- Rendu ---------- */
function renderPeers() {
  const box = $("#peers");
  const peers = [...allPeers().values()].sort((a, b) => a.name.localeCompare(b.name));
  $("#empty").classList.toggle("hidden", peers.length > 0);
  box.innerHTML = peers.map((p) => `
    <button class="peer" data-id="${esc(p.id)}" title="Envoyer à ${esc(p.name)}">
      <span class="av">${deviceIcon(p.device)}</span>
      <span class="nm">${esc(p.name)}</span><span class="dv">${esc(DEVICE_LABEL[p.device] || p.device)}</span>
    </button>`).join("");
}

function transferItem(title, files, stateText, onCancel) {
  const el = document.createElement("div");
  el.className = "item";
  const label = files.length > 1 ? `${files.length} fichiers` : files[0].name;
  const total = files.reduce((a, f) => a + f.size, 0);
  el.innerHTML = `<div class="info"><div class="t">${esc(title)} — ${esc(label)}</div><div class="s"><span class="st">${esc(stateText)}</span> · ${fmtSize(total)} <span class="pc"></span></div><div class="bar"><i></i></div></div><div class="btns"><button class="ghost">Annuler</button></div>`;
  const btn = el.querySelector("button");
  btn.onclick = () => { btn.remove(); onCancel(); };
  $("#transfers").prepend(el);
  let last = 0;
  return {
    state: (t) => { el.querySelector(".st").textContent = t; if (/✓|Refusé|Annulé|perdue|Erreur|impossible/.test(t)) el.querySelector(".btns").innerHTML = ""; },
    progress: (done, tot) => {
      const now = performance.now(); if (now - last < 100 && done < tot) return; last = now;
      const p = tot ? Math.max(0, Math.min(100, (done / tot) * 100)) : 100;
      el.querySelector(".bar i").style.width = p + "%";
      el.querySelector(".pc").textContent = "· " + Math.floor(p) + " %";
    },
    remove: () => el.remove(),
  };
}

const canShareFiles = (files) => { try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; } };
function addReceived(file, from) {
  const url = URL.createObjectURL(file);
  const el = document.createElement("div");
  el.className = "item";
  const isImg = file.type.startsWith("image/");
  el.innerHTML = `${isImg ? `<img class="thumb" src="${url}" alt="">` : `<span class="thumb"></span>`}
    <div class="info"><div class="t">${esc(file.name)}</div><div class="s">${fmtSize(file.size)} · de ${esc(from)}</div></div>
    <div class="btns">${canShareFiles([file]) ? '<button class="ghost sh">Partager</button>' : ""}<a download="${esc(file.name)}" href="${url}"><button>Enregistrer</button></a></div>`;
  const sh = el.querySelector(".sh");
  if (sh) sh.onclick = () => navigator.share({ files: [file] }).catch(() => {});
  $("#received").prepend(el);
  if (navigator.vibrate) navigator.vibrate(60);
}

/* ---------- Choix des fichiers / glisser-déposer ---------- */
let pendingFiles = null; // fichiers reçus via le menu Partager d'Android
let pickTarget = null;
$("#peers").addEventListener("click", (e) => {
  const b = e.target.closest(".peer"); if (!b) return;
  if (pendingFiles) { const f = pendingFiles; clearPending(); sendFiles(b.dataset.id, f); return; }
  pickTarget = b.dataset.id;
  $("#filePick").value = ""; $("#filePick").click();
});
$("#filePick").addEventListener("change", (e) => { if (pickTarget && e.target.files.length) sendFiles(pickTarget, e.target.files); pickTarget = null; });

let dragDepth = 0;
addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
addEventListener("dragover", (e) => {
  e.preventDefault();
  document.querySelectorAll(".peer.drop").forEach((x) => x.classList.remove("drop"));
  e.target.closest?.(".peer")?.classList.add("drop");
});
addEventListener("drop", (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  document.querySelectorAll(".peer.drop").forEach((x) => x.classList.remove("drop"));
  const files = e.dataTransfer?.files; if (!files || !files.length) return;
  const b = e.target.closest?.(".peer");
  const peers = [...allPeers().keys()];
  if (b) sendFiles(b.dataset.id, files);
  else if (peers.length === 1) sendFiles(peers[0], files);
  else toast(peers.length ? "Dépose les fichiers sur un appareil" : "Aucun appareil connecté");
});

/* ---------- Partage depuis une autre appli (share_target) ---------- */
async function loadShared() {
  if (!new URLSearchParams(location.search).has("shared")) return;
  history.replaceState(null, "", "/");
  try {
    const cache = await caches.open("passalis-share");
    const reqs = await cache.keys(); const files = [];
    for (const r of reqs) {
      const res = await cache.match(r);
      files.push(new File([await res.blob()], decodeURIComponent(res.headers.get("x-name") || "fichier"), { type: res.headers.get("content-type") || "" }));
      await cache.delete(r);
    }
    if (!files.length) return;
    pendingFiles = files;
    const b = $("#sharedBanner");
    b.innerHTML = `<span><b>${files.length > 1 ? files.length + " fichiers prêts" : esc(files[0].name)}</b> — touche un appareil pour l'envoyer.</span><button class="ghost">Annuler</button>`;
    b.querySelector("button").onclick = clearPending;
    b.classList.remove("hidden");
  } catch (e) { console.warn(e); }
}
function clearPending() { pendingFiles = null; $("#sharedBanner").classList.add("hidden"); }

/* ---------- Appairage par code ---------- */
let myCode = sessionStorage.getItem("ps-code");
function genCode() { return String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)); }
function codeRooms() { return [...rooms.keys()].filter((r) => r !== "local"); }
function refreshPairDialog() {
  $("#btnLeave").classList.toggle("hidden", codeRooms().length === 0);
}
$("#btnPair").onclick = () => {
  if (!myCode) { myCode = genCode(); sessionStorage.setItem("ps-code", myCode); }
  joinRoom(myCode);
  $("#myCode").textContent = myCode;
  const qr = qrcode(0, "M"); qr.addData(`${location.origin}/?c=${myCode}`); qr.make();
  $("#qr").innerHTML = qr.createImgTag(4, 8);
  refreshPairDialog();
  $("#dlgPair").showModal();
};
$("#joinForm").onsubmit = (e) => {
  e.preventDefault();
  const c = $("#joinCode").value.replace(/\D/g, "");
  if (c.length !== 6) return toast("Le code fait 6 chiffres");
  joinRoom(c); $("#joinCode").value = ""; $("#dlgPair").close();
  toast("Code " + c + " rejoint — l'appareil va apparaître");
};
$("#btnLeave").onclick = () => {
  codeRooms().forEach(leaveRoom); myCode = null; sessionStorage.removeItem("ps-code");
  $("#dlgPair").close(); toast("Appairage par code arrêté");
};

/* ---------- Nom de l'appareil ---------- */
function renderMe() { $("#myName").textContent = me.name; }
$("#myName").onclick = () => { $("#nameInput").value = me.name; $("#dlgName").showModal(); };
$("#nameForm").onsubmit = (e) => {
  e.preventDefault();
  const n = $("#nameInput").value.trim().slice(0, 40); if (!n) return;
  me.name = n; localStorage.setItem("ps-name", n); renderMe();
  for (const r of rooms.values()) if (r.ws && r.ws.readyState === 1) r.ws.send(JSON.stringify({ type: "rename", name: n }));
  $("#dlgName").close();
};

/* ---------- Démarrage ---------- */
if (!window.RTCPeerConnection) toast("Ce navigateur ne gère pas WebRTC : utilise Safari, Chrome ou Firefox.", 8000);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
renderMe(); renderPeers();
joinRoom("local");
const qc = new URLSearchParams(location.search).get("c");
if (qc && /^\d{6}$/.test(qc)) { joinRoom(qc); history.replaceState(null, "", "/"); toast("Appairage avec le code " + qc + "…"); }
if (myCode) joinRoom(myCode);
loadShared();

// Exposé pour les tests
window.__passalis = { me, allPeers, sendFiles, conns };
})();
