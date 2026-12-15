import { info, manifest, downloadFile, linkKey, fromB64u } from "/lib/drops.js";
import { isNative, saveToDownloads, shareNative } from "/lib/native.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtSize = (b) => { if (b < 1024) return b + " o"; const u = ["Ko", "Mo", "Go"]; let i = -1; do { b /= 1024; i++; } while (b >= 1024 && i < 2); return (b < 10 ? b.toFixed(1) : Math.round(b)) + " " + u[i]; };
const ICON_DL = '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
const ICON_SH = '<svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
if (matchMedia("(prefers-color-scheme: dark)").matches) document.documentElement.dataset.theme = "dark";

const id = location.pathname.split("/").pop();
const secret = location.hash.slice(1);
let key, man, inf;
const got = new Map();

function fail(msg) { $("#title").textContent = "Lien indisponible"; $("#sub").textContent = ""; const e = $("#err"); e.textContent = msg; e.classList.remove("hidden"); }
function expiresIn(t) { const h = Math.round((t - Date.now()) / 3600e3); return h >= 24 ? `${Math.round(h / 24)} jour${h >= 48 ? "s" : ""}` : h >= 1 ? `${h} h` : "moins d'une heure"; }

async function open(pw) {
  try {
    key = await linkKey(fromB64u(secret), pw);
    man = await manifest(id, key);
  } catch (e) {
    if (inf.hasPw) { $("#err").textContent = "Mot de passe incorrect"; $("#err").classList.remove("hidden"); return; }
    return fail(e.message);
  }
  $("#pwForm").classList.add("hidden"); $("#err").classList.add("hidden");
  const n = man.files.length;
  $("#title").textContent = man.from ? `${man.from} t'envoie ${n > 1 ? n + " fichiers" : n ? "un fichier" : "un message"}` : `${n > 1 ? n + " fichiers" : n ? "Un fichier" : "Un message"} pour toi`;
  $("#sub").textContent = `${n ? fmtSize(inf.bytes) + " · " : ""}expire dans ${expiresIn(inf.expires)}`;
  if (man.text) { $("#text").textContent = man.text; $("#text").classList.remove("hidden"); }
  if (!n) return;
  const box = $("#files"); box.classList.remove("hidden");
  box.innerHTML = man.files.map((f, i) => `<div class="item" data-i="${i}"><span class="thumb">${esc((/\.([a-z0-9]{1,5})$/i.exec(f.name) || [, "fichier"])[1])}</span>
    <div class="info"><div class="t">${esc(f.name)}</div><div class="s"><span class="st">${fmtSize(f.size)}</span></div><div class="bar hidden"><i></i></div></div>
    <div class="btns"><button class="mini dl" title="Télécharger">${ICON_DL}</button></div></div>`).join("");
  box.addEventListener("click", (e) => { const b = e.target.closest(".dl,.sh"); if (!b) return; const i = +b.closest(".item").dataset.i; b.classList.contains("sh") ? share(i) : get(i, true); });
  if (n > 1) $("#allBox").classList.remove("hidden");
}

async function get(i, save) {
  const row = $(`.item[data-i="${i}"]`), f = man.files[i];
  if (got.has(i)) { if (save) saveFile(got.get(i)); return got.get(i); }
  row.querySelector(".bar").classList.remove("hidden");
  const st = row.querySelector(".st"), bar = row.querySelector(".bar i");
  row.querySelector(".btns").innerHTML = "";
  try {
    const { file } = await downloadFile(id, key, i, f, (d, t) => { bar.style.width = (d / t) * 100 + "%"; st.textContent = `${fmtSize(d)} / ${fmtSize(t)}`; }, "link");
    got.set(i, file);
    st.textContent = fmtSize(f.size) + " · prêt ✓"; row.classList.add("done");
    const canShare = isNative || (navigator.canShare && navigator.canShare({ files: [file] }));
    row.querySelector(".btns").innerHTML = `${canShare ? `<button class="ghost mini sh" title="Partager / Photos">${ICON_SH}</button>` : ""}<button class="mini dl" title="Enregistrer">${ICON_DL}</button>`;
    if (save) saveFile(file);
    return file;
  } catch (e) {
    st.textContent = "Erreur : " + e.message;
    row.querySelector(".btns").innerHTML = `<button class="mini dl" title="Réessayer">${ICON_DL}</button>`;
  }
}
function saveFile(file) {
  if (isNative) { saveToDownloads(file).then(() => toastMsg("Enregistré dans Téléchargements › Passalis ✓"), (e) => toastMsg("Échec : " + e.message)); return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name.split("/").pop();
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function share(i) { if (isNative) return shareNative([got.get(i)]).catch(() => {}); try { await navigator.share({ files: [got.get(i)] }); } catch {} }
function toastMsg(m) { const t = document.createElement("div"); t.className = "toast"; t.textContent = m; $("#toasts").append(t); setTimeout(() => t.remove(), 3500); }
$("#btnAll").onclick = async () => {
  $("#allBox").classList.add("hidden");
  const files = [];
  for (let i = 0; i < man.files.length; i++) { const f = await get(i, false); if (f) files.push(f); }
  if (navigator.canShare && navigator.canShare({ files }) && matchMedia("(hover:none)").matches) { try { await navigator.share({ files }); } catch {} }
  else for (const f of files) { saveFile(f); await new Promise((r) => setTimeout(r, 400)); }
};

(async () => {
  if (!/^[a-z0-9]{20}$/.test(id) || !secret) return fail("Lien incomplet : vérifie qu'il a été copié en entier.");
  try { inf = await info(id); } catch (e) { return fail(e.message); }
  if (inf.hasPw) {
    $("#title").textContent = "Fichiers protégés"; $("#sub").textContent = "Saisis le mot de passe communiqué par l'expéditeur.";
    $("#pwForm").classList.remove("hidden"); $("#pw").focus();
    $("#pwForm").onsubmit = (e) => { e.preventDefault(); open($("#pw").value); };
  } else open();
})();
