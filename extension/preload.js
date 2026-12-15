// Arranque sincrono para los sitios activados.
//
// background.js registra este archivo solo en los hostnames guardados, de modo
// que su mera ejecucion ya significa "sitio activado". Asi la capa base se
// muestra antes del primer pintado, sin esperar a chrome.storage (asincrono).
// El orden respecto a content.js no esta garantizado: por eso deja una marca y
// ademas llama a la funcion si ya existe.
"use strict";

globalThis.darkLightModePreload = true;
globalThis.darkLightModeShowBase?.();
