// Orquesta el modo oscuro en un documento: decide si toca activarlo, arranca o
// detiene el motor e informa del resultado al service worker.
"use strict";

(() => {
  // Unica definicion de la paleta Dim. El resto de archivos la recibe de aqui,
  // baseStyles.css incluido (a traves de variables CSS).
  const palette = {
    background: "#15202B",
    surface: "#1E2732",
    surfaceHigh: "#273340",
    border: "#38444D",
    textPrimary: "#F7F9F9",
    textSecondary: "#8B98A5",
    link: "#1D9BF0",
    logoPlate: "#E1E8ED"
  };

  const config = {
    // Contraste WCAG minimo. El de texto grande se usa tambien en iconos.
    textContrast: 4.5,
    largeTextContrast: 3,
    borderContrast: 1.5,

    // Placa clara detras de logos oscuros con transparencia.
    enableLogoBacking: true,
    logoSampleSize: 24,
    imagesPerPass: 12,
    darkInkLuminance: 0.1,

    // Luminancia media por debajo de la cual una pagina ya se considera oscura.
    nativeDarkLuminance: 0.12,

    // Diferencia entre canales (0 a 1) a partir de la cual un color es "de marca".
    neutralColorfulness: 0.12,
    pastelLuminance: 0.6,
    pastelColorfulness: 0.5,

    // Luminancia original que separa texto principal, secundario y ya claro.
    primaryTextLuminance: 0.1,
    secondaryTextLuminance: 0.35,

    // Contraste minimo con el fondo para que una superficie cuente como elevada.
    surfaceDifference: 1.02,
    opaqueAlpha: 0.95,
    subtleOverlayAlpha: 0.3,

    // Tamano maximo, en pixeles, de un icono de interfaz. El ancho es mayor para
    // admitir logotipos de una linea.
    iconMaxSize: 48,
    iconMaxWidth: 160,
    maxSvgShapes: 40,
    maxSiblingsChecked: 12,

    // Rendimiento: tamanos en elementos, tiempos en milisegundos.
    batchSize: 250,
    urgentSubtreeSize: 400,
    hoverSubtreeSize: 120,
    frameBudget: 10,
    idleTimeout: 200,
    fullPassDelay: 150,
    hostCheckInterval: 500,
    hostCheckAttempts: 10
  };

  const rootAttribute = "data-dark-light-mode";
  const replaceEvent = "darkLightModeReplace";
  const siteKey = `site:${location.protocol === "file:" ? "file://" : location.hostname}`;
  // Los anuncios del mismo origen son contenido de terceros: no se tocan.
  const contentFramePattern = /(^|[^a-z])(ads?|advert\w*|google_ads\w*|banner)([^a-z]|$)/i;

  const lifetime = new AbortController();
  let isEnabled = false;
  let status = "off";
  let nativeWatcher = null;

  const engine = globalThis.createThemeEngine({
    palette,
    config,
    colorUtils: globalThis.colorUtils,
    onNativeDark: yieldToNativeDark
  });

  function isTopFrame() {
    return window === window.top;
  }

  // Devuelve el <html> de la pagina principal, o null si este iframe es de otro
  // origen o contiene publicidad y por tanto no debe modificarse.
  function getTopRoot() {
    try {
      const frame = window.frameElement;
      const isContentFrame =
        frame && contentFramePattern.test([frame.id, frame.name, frame.className].join(" "));
      return isContentFrame ? null : window.top.document.documentElement;
    } catch {
      // SecurityError: el navegador no deja leer un documento de otro origen.
      return null;
    }
  }

  function reportStatus(newStatus) {
    status = newStatus;
    if (isTopFrame()) {
      chrome.runtime.sendMessage({ type: "status", status }).catch((error) => {
        console.debug("DarkLightMode: no se pudo informar del estado", error);
      });
    }
  }

  // Espera a que haya body y hojas de estilo cargadas: antes de eso los colores
  // calculados no son todavia los de la pagina.
  function waitForStyles() {
    const isReady = () => {
      if (document.readyState === "complete") {
        return true;
      }
      const pendingSheets = [...document.querySelectorAll('link[rel~="stylesheet"]:not([disabled])')].filter(
        (link) => link.sheet === null && (!link.media || matchMedia(link.media).matches)
      );
      return Boolean(document.body) && pendingSheets.length === 0;
    };
    return new Promise((resolve) => {
      if (isReady()) {
        resolve();
        return;
      }
      const waiting = new AbortController();
      const observer = new MutationObserver(check);
      function check() {
        if (isReady()) {
          observer.disconnect();
          waiting.abort();
          resolve();
        }
      }
      observer.observe(document, { childList: true, subtree: true });
      document.addEventListener("load", check, { capture: true, signal: waiting.signal });
      document.addEventListener("readystatechange", check, { signal: waiting.signal });
    });
  }

  // La pagina ya es oscura: se retira todo y solo se vigila si pasa a ser clara.
  function yieldToNativeDark() {
    engine.stop();
    reportStatus("dark");
    watchNativeTheme();
  }

  function watchNativeTheme() {
    stopWatchingNativeTheme();
    let timer = 0;
    const listeners = new AbortController();
    const recheck = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!engine.isNativeDark()) {
          stopWatchingNativeTheme();
          startEngine();
        }
      }, config.fullPassDelay);
    };
    const observer = new MutationObserver(recheck);
    for (const element of [document.documentElement, document.body]) {
      observer.observe(element, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    }
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", recheck, { signal: listeners.signal });
    window.addEventListener("load", recheck, { signal: listeners.signal });
    nativeWatcher = {
      stop: () => {
        clearTimeout(timer);
        listeners.abort();
        observer.disconnect();
      }
    };
  }

  function stopWatchingNativeTheme() {
    nativeWatcher?.stop();
    nativeWatcher = null;
  }

  function startEngine() {
    engine.start();
    reportStatus("on");
  }

  async function activate() {
    engine.showBase();
    await waitForStyles();
    // El usuario pudo desactivarlo mientras cargaba la pagina.
    if (!isEnabled || status === "on") {
      return;
    }
    if (engine.isNativeDark()) {
      yieldToNativeDark();
    } else {
      startEngine();
    }
  }

  function deactivate() {
    stopWatchingNativeTheme();
    engine.stop();
    reportStatus("off");
  }

  function setEnabled(shouldEnable) {
    if (shouldEnable === isEnabled) {
      return;
    }
    isEnabled = shouldEnable;
    if (isEnabled) {
      activate();
    } else {
      deactivate();
    }
  }

  async function syncWithStorage() {
    const stored = await chrome.storage.local.get(siteKey);
    setEnabled(Boolean(stored[siteKey]));
  }

  function handleStorageChange(changes, areaName) {
    if (areaName === "local" && changes[siteKey]) {
      setEnabled(Boolean(changes[siteKey].newValue));
    }
  }

  function handleMessage(message, sender, sendResponse) {
    if (message.type === "ping") {
      sendResponse({ isReady: true });
    }
  }

  function startTopFrame() {
    // preload.js solo se ejecuta en sitios activados. Si llega antes que este
    // archivo deja la marca; si llega despues, llama a la funcion.
    globalThis.darkLightModeShowBase = () => setEnabled(true);
    if (globalThis.darkLightModePreload) {
      setEnabled(true);
    }
    chrome.storage.onChanged.addListener(handleStorageChange);
    chrome.runtime.onMessage.addListener(handleMessage);
    // Al volver con el boton Atras la pagina se restaura sin volver a cargar el
    // script: hay que releer el estado y repintar el icono.
    window.addEventListener(
      "pageshow",
      async (event) => {
        if (event.persisted) {
          await syncWithStorage();
          reportStatus(status);
        }
      },
      { signal: lifetime.signal }
    );
    document.addEventListener("prerenderingchange", () => reportStatus(status), { signal: lifetime.signal });
    syncWithStorage();
  }

  // Un iframe del mismo origen copia lo que haga la pagina principal.
  function startChildFrame() {
    const topRoot = getTopRoot();
    if (!topRoot) {
      return;
    }
    const syncWithTop = () => setEnabled(topRoot.hasAttribute(rootAttribute));
    const observer = new MutationObserver(syncWithTop);
    observer.observe(topRoot, { attributes: true, attributeFilter: [rootAttribute] });
    lifetime.signal.addEventListener("abort", () => observer.disconnect());
    syncWithTop();
  }

  // Al recargar la extension, el script anterior sigue vivo en la pagina pero ya
  // sin conexion. El nuevo le pide que lo deshaga todo antes de empezar.
  function replacePreviousInstance() {
    document.dispatchEvent(new CustomEvent(replaceEvent));
    document.addEventListener(
      replaceEvent,
      () => {
        lifetime.abort();
        stopWatchingNativeTheme();
        isEnabled = false;
        engine.stop();
      },
      { signal: lifetime.signal }
    );
  }

  if (!(document.documentElement instanceof HTMLHtmlElement)) {
    // XML o SVG abiertos directamente: no hay pagina que adaptar.
    return;
  }
  replacePreviousInstance();
  if (isTopFrame()) {
    startTopFrame();
  } else {
    startChildFrame();
  }
})();
