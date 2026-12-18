// Menus contextuels, raccourci clavier et envoi vers un appareil
import { save, flash, BASE } from "./api.js";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const add = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts });
    add("page", "🔖 Enregistrer la page dans Passalis", ["page"]);
    add("link", "🔖 Enregistrer ce lien dans Passalis", ["link"]);
    add("selection", "🔖 Enregistrer la sélection dans Passalis", ["selection"]);
    add("image", "🔖 Enregistrer cette image (lien) dans Passalis", ["image"]);
    add("shot", "📸 Enregistrer avec une capture d'écran", ["page", "selection", "link", "image"]);
    add("send", "📲 Envoyer à un appareil avec Passalis", ["page", "link", "selection"]);
  });
  chrome.storage.local.get("key").then(({ key }) => { if (!key) chrome.action.openPopup?.().catch(() => {}); });
});

async function run(fn, tabId) {
  try { await fn(); await flash(true, tabId); }
  catch (e) { console.warn(e); await flash(false, tabId); }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const tabId = tab?.id;
  if (info.menuItemId === "send") {
    const v = info.linkUrl || info.selectionText || tab.url;
    return chrome.tabs.create({ url: BASE + "/?send=" + encodeURIComponent(v) });
  }
  run(async () => {
    if (info.menuItemId === "page") await save({ url: tab.url, title: tab.title });
    else if (info.menuItemId === "link") await save({ url: info.linkUrl, title: info.linkText || "" });
    else if (info.menuItemId === "image") await save({ url: info.srcUrl, title: tab.title });
    else if (info.menuItemId === "selection") await save({ url: tab.url, title: tab.title, note: info.selectionText });
    else if (info.menuItemId === "shot") {
      const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 85 });
      await save({ url: info.linkUrl || tab.url, title: tab.title, note: info.selectionText || "", shot });
    }
  }, tabId);
});

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== "save-page") return;
  tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (tab) run(() => save({ url: tab.url, title: tab.title }), tab.id);
});
