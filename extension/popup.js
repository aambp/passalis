import { getKey, login, logout, save, recent, flash, BASE } from "./api.js";
import { hasSession, isUnlocked, unlockExt, loginsFor, fill, lockExt } from "./vault.js";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let tab = null;

async function show() {
  const key = await getKey();
  $("#login").classList.toggle("hidden", !!key);
  $("#saveForm").classList.toggle("hidden", !key);
  $("#who").textContent = key ? (await chrome.storage.local.get("email")).email || "" : "";
  if (!key) return $("#email").focus();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("#title").value = (tab?.title || "").replace(/^\(\d+\+?\)\s*/, ""); // retire le compteur de notifications « (3) »
  $("#url").textContent = tab?.url || "";
  $("#note").focus();
  loadRecent(); loadVault();
}
async function loadVault() {
  const box = $("#vault");
  if (!(await hasSession())) { box.innerHTML = `<span class="muted">Déconnecte-toi puis reconnecte-toi pour activer le coffre dans l'extension.</span>`; return; }
  if (!(await isUnlocked())) {
    box.innerHTML = `<div class="row" style="margin-top:0"><input id="vcode" type="password" placeholder="Code maître" autocomplete="off" style="margin:0"><button type="button" id="vgo">Ouvrir</button></div>`;
    const go = async () => { try { $("#vgo").disabled = true; await unlockExt($("#vcode").value); loadVault(); } catch (e) { $("#vgo").disabled = false; box.insertAdjacentHTML("beforeend", `<p class="err">${esc(e.message)}</p>`); } };
    $("#vgo").onclick = go; $("#vcode").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
    return;
  }
  box.innerHTML = `<span class="muted">…</span>`;
  try {
    const list = await loginsFor(tab?.url || "");
    box.innerHTML = (list?.length ? list.slice(0, 6).map((x, i) => `<div class="login"><span>${esc(x.title)}<small>${esc(x.user || "")}</small></span><button type="button" class="ghost" data-c="${i}" title="Copier le mot de passe">📋</button><button type="button" data-f="${i}">Remplir</button></div>`).join("")
      : `<span class="muted">Aucun identifiant pour ce site.</span>`) + `<button type="button" class="link" id="vlock" style="align-self:flex-start">Verrouiller</button>`;
    box.onclick = async (e) => {
      const f = e.target.closest("[data-f]"), c = e.target.closest("[data-c]");
      if (f) { const x = list[+f.dataset.f]; await fill(tab.id, x.user, x.pass).catch((err) => { box.insertAdjacentHTML("beforeend", `<p class="err">${esc(err.message)}</p>`); }); window.close(); }
      if (c) { await navigator.clipboard.writeText(list[+c.dataset.c].pass); c.textContent = "✓"; setTimeout(() => navigator.clipboard.writeText("").catch(() => {}), 30000); }
      if (e.target.id === "vlock") { await lockExt(); loadVault(); }
    };
  } catch (e) { box.innerHTML = `<span class="err">${esc(e.message === "NOSESSION" ? "Session expirée : reconnecte-toi" : e.message)}</span>`; }
}
async function loadRecent() {
  try {
    const items = await recent();
    $("#recent").innerHTML = items.length ? items.map((s) => `<a href="${esc(s.url || BASE + "/")}" target="_blank" title="${esc(s.url || "")}">${esc(s.title || s.url || (s.text || "").slice(0, 80) || "Capture")}</a>`).join("") : `<span class="muted">Rien pour l'instant</span>`;
  } catch (e) { $("#recent").textContent = e.message; }
}

$("#login").onsubmit = async (e) => {
  e.preventDefault(); $("#lerr").textContent = ""; $("#btnLogin").disabled = true;
  try { await login($("#email").value.trim(), $("#password").value); $("#password").value = ""; show(); }
  catch (err) { $("#lerr").textContent = err.message; }
  finally { $("#btnLogin").disabled = false; }
};
$("#saveForm").onsubmit = async (e) => {
  e.preventDefault(); $("#serr").textContent = ""; const b = $("#btnSave"); b.disabled = true; b.textContent = "…";
  try {
    const shot = $("#shot").checked ? await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 85 }) : null;
    const r = await save({ url: tab.url, title: $("#title").value.trim(), note: $("#note").value.trim(), tags: $("#tags").value, shot });
    b.textContent = r.existed ? "✓ Déjà enregistré" : "✓ Enregistré";
    flash(true, tab.id); setTimeout(() => window.close(), 900);
  } catch (err) { $("#serr").textContent = err.message; b.disabled = false; b.textContent = "🔖 Enregistrer"; }
};
$("#btnSend").onclick = () => chrome.tabs.create({ url: BASE + "/?send=" + encodeURIComponent(tab?.url || "") });
$("#btnLogout").onclick = async () => { await logout(); show(); };
show();
