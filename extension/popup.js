import { getKey, login, logout, save, recent, flash, BASE } from "./api.js";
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
  loadRecent();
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
