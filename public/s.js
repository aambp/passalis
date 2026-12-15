import { THEMES } from "/lib/secretqr.js";
import * as S from "/lib/smsg.js";

const $ = (s) => document.querySelector(s);
const show = (id, on = true) => $(id).classList.toggle("hidden", !on);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const id = location.pathname.split("/").pop();
const k1 = location.hash.slice(1);
const contribToken = new URLSearchParams(location.search).get("c");
let M, T, ctx, opened;

function applyTheme(th, title) {
  T = THEMES[th] || THEMES.secret;
  const r = document.documentElement.style;
  r.setProperty("--a", T.bg[0]); r.setProperty("--b", T.bg[1]); r.setProperty("--acc", T.accent);
  $("#emoji").textContent = T.emoji; $("#seal").textContent = T.emoji;
  $("#title").textContent = title || T.title;
}
const fail = (m) => { $("#fatal").textContent = m; };
const fmtDate = (t) => new Date(t).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });

function countdown(unlockAt, serverNow) {
  const skew = serverNow - Date.now();
  show("#countBox");
  $("#sub").textContent = "S'ouvrira le " + fmtDate(unlockAt);
  const tick = () => {
    const s = Math.max(0, Math.round((unlockAt - Date.now() - skew) / 1000));
    if (!s) { clearInterval(iv); location.reload(); return; }
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    $("#count").textContent = (d ? d + " j " : "") + [h, m, x].map((v) => String(v).padStart(2, "0")).join(":");
  };
  const iv = setInterval(tick, 1000); tick();
}

async function doOpen(password) {
  const k1b = S.fromB64u(k1);
  const pw = await S.pwBits(password, k1b);
  const r = await S.open(id, M.hasPw ? await S.verifier(pw) : undefined);
  ctx = { id, k1: k1b, k2: S.fromB64u(r.k2), pw };
  opened = r;
  return r;
}

async function render() {
  const out = $("#out");
  $("#sub").textContent = "";
  if (opened.burned) out.insertAdjacentHTML("beforeend", `<div class="warn">🔥 Ce message vient de s'autodétruire : il ne pourra plus être rouvert. Garde-le en tête !</div>`);
  else if (opened.readsLeft != null) out.insertAdjacentHTML("beforeend", `<div class="warn">👁️ Encore ${opened.readsLeft} ouverture${opened.readsLeft > 1 ? "s" : ""} possible${opened.readsLeft > 1 ? "s" : ""} avant destruction.</div>`);
  if (M.kind === "advent") return renderAdvent(out);
  const box = M.kind === "card" ? Object.assign(document.createElement("div"), { className: "wall" }) : out;
  if (box !== out) out.append(box);
  let i = 0;
  for (const it of opened.items) {
    if (!it.ct) continue;
    const el = await itemEl(it, i++);
    if (el) box.append(el);
  }
  if (M.kind === "card" && !i) out.insertAdjacentHTML("beforeend", `<div class="warn">Personne n'a encore écrit sur cette carte.</div>`);
  if (M.kind === "msg" && M.allowReply) show("#replyBox");
  show("#actions"); burst();
}
async function itemEl(it, i) {
  try {
    const k2 = it.k2 ? S.fromB64u(it.k2) : ctx.k2;
    const { obj, n } = await S.openItem(ctx, it.ct, k2);
    const el = document.createElement("div"); el.className = "card"; el.style.setProperty("--d", i * 0.08 + "s");
    el.innerHTML = `<div class="msg">${esc(obj.t || "")}</div>${obj.f ? `<div class="from">— ${esc(obj.f)}</div>` : ""}`;
    if (it.media && it.mt) {
      const mb = document.createElement("div"); mb.className = "media"; mb.textContent = "Chargement de la pièce jointe…";
      el.insertBefore(mb, el.querySelector(".from"));
      S.media(id, it.idx, it.mt).then((buf) => S.openMedia(ctx, n, k2, buf, obj.m?.type)).then((blob) => {
        const u = URL.createObjectURL(blob), t = obj.m?.type || "";
        mb.innerHTML = t.startsWith("image/") ? `<img src="${u}" alt="">` : t.startsWith("video/") ? `<video src="${u}" controls playsinline></video>` : t.startsWith("audio/") ? `<audio src="${u}" controls></audio>` : `<a href="${u}" download="${esc(obj.m?.name || "fichier")}">Télécharger ${esc(obj.m?.name || "la pièce jointe")}</a>`;
      }).catch((e) => { mb.textContent = e.message; });
    }
    return el;
  } catch { return null; }
}
function renderAdvent(out) {
  const seen = new Set(JSON.parse(localStorage.getItem("adv-" + id) || "[]"));
  const grid = document.createElement("div"); grid.className = "advent";
  const view = document.createElement("div");
  opened.items.forEach((it, i) => {
    const b = document.createElement("button");
    const d = new Date(it.unlockAt || Date.now());
    b.className = "door" + (!it.ct ? " locked" : seen.has(i) ? " seen" : "");
    b.innerHTML = `${i + 1}<small>${it.ct ? (seen.has(i) ? "ouvert" : "à ouvrir") : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</small>`;
    if (it.ct) b.onclick = async () => {
      seen.add(i); localStorage.setItem("adv-" + id, JSON.stringify([...seen])); b.classList.add("seen"); b.querySelector("small").textContent = "ouvert";
      view.innerHTML = ""; const el = await itemEl(it, 0); if (el) { view.append(el); el.scrollIntoView({ behavior: "smooth", block: "center" }); burst(); }
    };
    grid.append(b);
  });
  const next = opened.items.find((x) => !x.ct);
  $("#sub").textContent = next ? `Prochaine surprise le ${fmtDate(next.unlockAt)}` : "Toutes les surprises sont débloquées !";
  out.append(grid, view);
  show("#actions");
}

/* ---------- Carte collective : ajout d'un mot ---------- */
async function contribMode() {
  $("#title").textContent = M.title || T.title;
  $("#sub").textContent = "Laisse ton mot : il sera chiffré, et révélé au destinataire" + (M.unlockAt > M.now ? " le " + fmtDate(M.unlockAt) : "") + ".";
  $("#cTitle").textContent = "Écrire sur la carte";
  $("#cName").value = localStorage.getItem("ps-cname") || "";
  show("#contribBox");
  $("#cGo").onclick = async () => {
    const t = $("#cText").value.trim(), f = $("#cName").value.trim(), file = $("#cFile").files[0];
    if (!t && !file) return ($("#cErr").textContent = "Écris un mot ou ajoute un média");
    if (file && file.size > 30 * 1024 * 1024) return ($("#cErr").textContent = "30 Mo maximum");
    $("#cGo").disabled = true; $("#cGo").textContent = "Chiffrement…"; $("#cErr").textContent = "";
    try {
      localStorage.setItem("ps-cname", f);
      await S.contribute(id, k1, contribToken, { t, f, m: file ? { type: file.type, name: file.name } : undefined }, file);
      $("#contribBox").innerHTML = `<b>Merci ${esc(f || "")} ! 💛</b><p>Ton mot est ajouté à la carte. Tu peux fermer cette page.</p>`;
      burst();
    } catch (e) { $("#cErr").textContent = e.message; $("#cGo").disabled = false; $("#cGo").textContent = "Ajouter mon mot"; }
  };
}

/* ---------- Démarrage ---------- */
async function start() {
  if (!/^[a-z0-9]{20}$/.test(id) || k1.length < 16) return fail("Lien incomplet : scanne à nouveau le QR code.");
  try { M = await S.meta(id); } catch (e) { return fail(e.message); }
  applyTheme(M.theme, M.title);
  if (contribToken) return contribMode();
  if (M.burned) { $("#sub").textContent = ""; return fail("🔥 Ce message s'est autodétruit après lecture."); }
  if (M.unlockAt > M.now) return countdown(M.unlockAt, M.now);
  const proceed = async (password) => {
    try { await doOpen(password); }
    catch (e) {
      if (e.status === 403 || e.status === 429) { $("#err").textContent = e.message; navigator.vibrate && navigator.vibrate([60, 40, 60]); return false; }
      if (e.status === 423) { countdown(e.data.unlockAt, e.data.now); return false; }
      fail(e.message); return false;
    }
    show("#pwBox", false); show("#burnBox", false);
    if (M.kind === "msg") {
      show("#envBox");
      $("#env").onclick = () => { $("#env").classList.add("open"); setTimeout(() => { show("#envBox", false); render(); }, 650); };
    } else render();
    return true;
  };
  const gate = () => {
    if (M.maxReads) {
      const left = Math.max(0, M.maxReads - M.reads);
      $("#burnTxt").innerHTML = left <= 1 ? "🔥 <b>Lecture unique.</b> Ce message sera détruit dès son ouverture : prends le temps de le lire." : `👁️ Ce message ne peut être ouvert que <b>${left} fois</b> encore avant de s'autodétruire.`;
      show("#burnBox"); $("#burnGo").onclick = () => { $("#burnGo").disabled = true; proceed(pending).then((ok) => { if (!ok) $("#burnGo").disabled = false; }); };
    } else proceed(pending);
  };
  let pending;
  if (M.hasPw) {
    show("#pwBox");
    $("#hint").textContent = M.hint ? "🔒 Indice : " + M.hint : "🔒 Ce message est protégé par un mot de passe.";
    $("#pwForm").onsubmit = async (e) => {
      e.preventDefault(); $("#err").textContent = "";
      pending = $("#pw").value;
      if (M.maxReads) { show("#pwBox", false); gate(); }
      else { const b = $("#pwForm button"); b.disabled = true; await proceed(pending); b.disabled = false; }
    };
  } else gate();
}

$("#replyGo").onclick = async () => {
  const t = $("#replyText").value.trim(); if (!t) return;
  $("#replyGo").disabled = true;
  try { await S.reply(id, await S.sealReply(ctx, t)); $("#replyBox").innerHTML = `<div class="warn">✅ Réponse envoyée, chiffrée : seul l'expéditeur pourra la lire.</div>`; }
  catch (e) { $("#replyGo").disabled = false; alert(e.message); }
};

function burst() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = $("#fx"), g = c.getContext("2d"), dpr = devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  const parts = Array.from({ length: 60 }, () => ({ x: Math.random() * innerWidth, y: -40 - Math.random() * innerHeight * 0.8, vy: 1.5 + Math.random() * 3, vx: -1 + Math.random() * 2, r: Math.random() * 3, vr: -0.05 + Math.random() * 0.1, s: 22 + Math.random() * 26, e: T.fx[Math.floor(Math.random() * T.fx.length)] }));
  const t0 = performance.now();
  const frame = (t) => {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight);
    const fade = Math.max(0, 1 - (t - t0) / 5000); g.globalAlpha = fade;
    for (const p of parts) { p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.font = `${p.s}px serif`; g.textAlign = "center"; g.fillText(p.e, 0, 0); g.restore(); }
    if (fade > 0) requestAnimationFrame(frame); else g.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(frame);
}
start();
