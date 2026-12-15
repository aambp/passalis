import { parse, THEMES } from "/lib/secretqr.js";

const $ = (s) => document.querySelector(s);
let sealed, T, revealed = null;

function show(id, on = true) { $(id).classList.toggle("hidden", !on); }

function applyTheme(h) {
  T = THEMES[h.theme] || THEMES.secret;
  document.documentElement.style.setProperty("--a", T.bg[0]);
  document.documentElement.style.setProperty("--b", T.bg[1]);
  document.documentElement.style.setProperty("--acc", T.accent);
  $("#emoji").textContent = T.emoji;
  $("#title").textContent = h.step ? `${T.title} · ${h.step}` : T.title;
  $("#seal").textContent = T.emoji;
}

function countdown(openAt) {
  show("#countBox");
  const tick = () => {
    const s = Math.max(0, Math.round((openAt - Date.now()) / 1000));
    if (s <= 0) { show("#countBox", false); clearInterval(iv); next(); return; }
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    $("#count").textContent = (d ? d + " j " : "") + [h, m, x].map((v) => String(v).padStart(2, "0")).join(":");
  };
  const iv = setInterval(tick, 1000); tick();
  $("#sub").textContent = "À ouvrir le " + new Date(openAt).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });
}

function next() {
  if (sealed.needsPassword) {
    show("#pwBox");
    $("#hint").textContent = sealed.header.hint ? (sealed.header.step ? "❓ Énigme : " : "🔒 Indice : ") + sealed.header.hint : "🔒 Ce message est protégé par un mot de passe.";
    if (sealed.header.step) $("#pw").placeholder = "Ta réponse";
    setTimeout(() => $("#pw").focus(), 100);
  } else showEnvelope();
}

$("#pwForm").onsubmit = async (e) => {
  e.preventDefault();
  $("#err").textContent = "";
  const b = $("#pwForm button"); b.disabled = true; b.textContent = "…";
  try { revealed = await sealed.open($("#pw").value); show("#pwBox", false); showEnvelope(); }
  catch (x) { $("#err").textContent = x.message; navigator.vibrate && navigator.vibrate([60, 40, 60]); $("#pw").select(); }
  finally { b.disabled = false; b.textContent = "Ouvrir"; }
};

function showEnvelope() {
  show("#envBox");
  $("#env").onclick = async () => {
    if ($("#env").classList.contains("open")) return;
    try { revealed ??= await sealed.open(); } catch (x) { $("#fatal").textContent = x.message; return; }
    $("#env").classList.add("open");
    navigator.vibrate && navigator.vibrate(30);
    setTimeout(() => { show("#envBox", false); reveal(); }, 650);
  };
}

function reveal() {
  $("#msg").textContent = revealed.text;
  $("#from").textContent = revealed.from ? "— " + revealed.from : "";
  $("#sub").textContent = "";
  show("#card"); show("#actions");
  $("#copy").onclick = async () => { try { await navigator.clipboard.writeText(revealed.text); $("#copy").textContent = "Copié ✓"; } catch {} };
  burst();
}

/* Pluie d'emojis */
function burst() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = $("#fx"), g = c.getContext("2d"), dpr = devicePixelRatio || 1;
  const resize = () => { c.width = innerWidth * dpr; c.height = innerHeight * dpr; };
  resize(); addEventListener("resize", resize);
  const parts = Array.from({ length: 70 }, () => ({
    x: Math.random() * innerWidth, y: -40 - Math.random() * innerHeight * 0.8,
    vy: 1.5 + Math.random() * 3, vx: -1 + Math.random() * 2, r: Math.random() * Math.PI, vr: -0.05 + Math.random() * 0.1,
    s: 22 + Math.random() * 26, e: T.fx[Math.floor(Math.random() * T.fx.length)],
  }));
  const t0 = performance.now();
  const frame = (t) => {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight);
    const fade = Math.max(0, 1 - (t - t0) / 5000);
    g.globalAlpha = fade;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.font = `${p.s}px serif`; g.textAlign = "center"; g.fillText(p.e, 0, 0); g.restore();
    }
    if (fade > 0) requestAnimationFrame(frame); else g.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(frame);
}

try {
  if (!location.hash || location.hash.length < 20) throw new Error("Lien incomplet : scanne à nouveau le QR code.");
  sealed = parse(location.hash);
  applyTheme(sealed.header);
  if (sealed.header.openAt && sealed.header.openAt > Date.now()) countdown(sealed.header.openAt);
  else next();
} catch (e) {
  $("#fatal").textContent = e.message || "Message illisible";
}
addEventListener("hashchange", () => location.reload());
