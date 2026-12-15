// Service worker: gestiona el clic y el atajo, guarda el estado por hostname y
// refleja en el icono lo que cada pestana informa.
"use strict";

const siteKeyPrefix = "site:";
const fileHost = "file://";
const preloadScriptId = "darkLightModePreload";
const contentStyleFiles = ["baseStyles.css"];
const contentScriptFiles = ["colorUtils.js", "themeEngine.js", "content.js"];

const statusAppearance = {
  on: { badge: "ON", badgeColor: "#1D9BF0", iconSuffix: "Active", title: "DarkLightMode: activo en este sitio" },
  dark: { badge: "DARK", badgeColor: "#38444D", iconSuffix: "", title: "DarkLightMode: esta página ya es oscura, no se modifica" },
  off: { badge: "", badgeColor: "#38444D", iconSuffix: "", title: "DarkLightMode: activar en este sitio" }
};

// Cola por pestana: evita que dos pulsaciones rapidas lean el mismo estado.
const toggleQueues = new Map();
let preloadSyncQueue = Promise.resolve();

// Devuelve la clave del sitio, o null si la extension no puede actuar en la URL.
function getSiteHost(url) {
  if (!url) {
    return null;
  }
  const { protocol, hostname } = new URL(url);
  if (protocol === "file:") {
    return fileHost;
  }
  return protocol === "http:" || protocol === "https:" ? hostname : null;
}

function getHostPattern(host) {
  return host === fileHost ? "file:///*" : `*://${host}/*`;
}

// Las pestanas abiertas antes de instalar la extension no tienen content script.
async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "ping" }, { frameId: 0 });
  } catch {
    const target = { tabId, allFrames: true };
    await chrome.scripting.insertCSS({ target, files: contentStyleFiles });
    await chrome.scripting.executeScript({ target, files: contentScriptFiles });
  }
}

// El content script observa chrome.storage: guardar el estado basta para avisar
// a todas las pestanas abiertas del mismo sitio.
async function toggleSite(tab) {
  const host = getSiteHost(tab.url);
  if (!host) {
    return;
  }
  await ensureContentScript(tab.id);
  const siteKey = siteKeyPrefix + host;
  const stored = await chrome.storage.local.get(siteKey);
  if (stored[siteKey]) {
    await chrome.storage.local.remove(siteKey);
  } else {
    await chrome.storage.local.set({ [siteKey]: true });
  }
}

function requestToggle(tab) {
  if (!tab?.id) {
    return;
  }
  const previous = toggleQueues.get(tab.id) ?? Promise.resolve();
  const next = previous
    .then(() => toggleSite(tab))
    .catch((error) => console.warn("No se pudo cambiar el modo en la pestaña", error));
  toggleQueues.set(tab.id, next);
}

async function showStatus(tabId, status) {
  const appearance = statusAppearance[status];
  if (!appearance) {
    return;
  }
  const iconPath = (size) => `icons/icon${size}${appearance.iconSuffix}.png`;
  try {
    await Promise.all([
      chrome.action.setBadgeText({ tabId, text: appearance.badge }),
      chrome.action.setBadgeBackgroundColor({ tabId, color: appearance.badgeColor }),
      chrome.action.setBadgeTextColor({ tabId, color: "#FFFFFF" }),
      chrome.action.setIcon({ tabId, path: { 16: iconPath(16), 48: iconPath(48) } }),
      chrome.action.setTitle({ tabId, title: appearance.title })
    ]);
  } catch (error) {
    // La pestana puede haberse cerrado mientras llegaba el mensaje.
    console.debug("No se pudo actualizar el icono", error);
  }
}

// Mantiene preload.js registrado exactamente en los sitios activados.
async function syncPreloadScript() {
  const stored = await chrome.storage.local.get(null);
  const matches = Object.keys(stored)
    .filter((key) => key.startsWith(siteKeyPrefix))
    .map((key) => getHostPattern(key.slice(siteKeyPrefix.length)));
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [preloadScriptId] });

  if (matches.length === 0) {
    if (registered.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: [preloadScriptId] });
    }
    return;
  }
  const preloadScript = { id: preloadScriptId, matches, js: ["preload.js"], runAt: "document_start" };
  if (registered.length > 0) {
    await chrome.scripting.updateContentScripts([preloadScript]);
  } else {
    await chrome.scripting.registerContentScripts([preloadScript]);
  }
}

function requestPreloadSync() {
  preloadSyncQueue = preloadSyncQueue
    .then(syncPreloadScript)
    .catch((error) => console.error("No se pudo registrar el arranque sin parpadeo", error));
}

chrome.action.onClicked.addListener(requestToggle);

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggleDarkMode") {
    requestToggle(tab);
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // Una pagina en prerenderizado todavia no es la que ve el usuario.
  if (message.type === "status" && sender.tab && sender.documentLifecycle !== "prerender") {
    showStatus(sender.tab.id, message.status);
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && Object.keys(changes).some((key) => key.startsWith(siteKeyPrefix))) {
    requestPreloadSync();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => toggleQueues.delete(tabId));

// Los scripts registrados se pierden al actualizar la extension.
chrome.runtime.onInstalled.addListener(requestPreloadSync);
chrome.runtime.onStartup.addListener(requestPreloadSync);
