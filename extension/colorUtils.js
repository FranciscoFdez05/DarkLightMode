// Utilidades de color puras, sin dependencias del DOM.
//
// Un color es un objeto { r, g, b, a } con r, g y b entre 0 y 255 y a entre
// 0 y 1. En HSL, h va de 0 a 360 y s y l de 0 a 1.
"use strict";

(() => {
  const lightnessStep = 0.01;

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function parseHexColor(text) {
    let digits = text.slice(1);
    if (digits.length === 3 || digits.length === 4) {
      digits = [...digits].map((digit) => digit + digit).join("");
    }
    if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(digits)) {
      return null;
    }
    const channel = (index) => parseInt(digits.slice(index * 2, index * 2 + 2), 16);
    return { r: channel(0), g: channel(1), b: channel(2), a: digits.length === 8 ? channel(3) / 255 : 1 };
  }

  // Interpreta hex, rgb(), rgba() y color(srgb ...), que es lo que serializa
  // getComputedStyle para casi todo. Devuelve null si el formato es otro.
  function parseColor(text) {
    const source = text.trim().toLowerCase();
    if (source === "transparent") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }
    if (source.startsWith("#")) {
      return parseHexColor(source);
    }
    const match = source.match(/^(rgba?\(|color\(srgb )([^()]+)\)$/);
    if (!match) {
      return null;
    }
    const parts = match[2].split(/[\s,/]+/).filter(Boolean);
    const isUnitRange = match[1].startsWith("color");
    const values = parts.map((part, index) => {
      if (part === "none") {
        return 0;
      }
      const number = parseFloat(part);
      if (part.endsWith("%")) {
        return index === 3 ? number / 100 : number * 2.55;
      }
      return isUnitRange && index < 3 ? number * 255 : number;
    });
    if (values.length < 3 || values.some(Number.isNaN)) {
      return null;
    }
    return {
      r: clamp(values[0], 0, 255),
      g: clamp(values[1], 0, 255),
      b: clamp(values[2], 0, 255),
      a: clamp(values[3] ?? 1, 0, 1)
    };
  }

  function toCssColor({ r, g, b, a = 1 }) {
    const channels = [r, g, b].map(Math.round).join(", ");
    return a >= 1 ? `rgb(${channels})` : `rgba(${channels}, ${Number(a.toFixed(3))})`;
  }

  function rgbToHsl({ r, g, b }) {
    const red = r / 255;
    const green = g / 255;
    const blue = b / 255;
    const maximum = Math.max(red, green, blue);
    const minimum = Math.min(red, green, blue);
    const delta = maximum - minimum;
    const l = (maximum + minimum) / 2;
    if (delta === 0) {
      return { h: 0, s: 0, l };
    }
    const s = delta / (1 - Math.abs(2 * l - 1));
    let sector;
    if (maximum === red) {
      sector = ((green - blue) / delta + 6) % 6;
    } else if (maximum === green) {
      sector = (blue - red) / delta + 2;
    } else {
      sector = (red - green) / delta + 4;
    }
    return { h: sector * 60, s, l };
  }

  function hslToRgb({ h, s, l }, a = 1) {
    const amplitude = s * Math.min(l, 1 - l);
    const channel = (offset) => {
      const position = (offset + h / 30) % 12;
      return Math.round(255 * (l - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1))));
    };
    return { r: channel(0), g: channel(8), b: channel(4), a };
  }

  // Luminancia relativa segun WCAG 2.x, de 0 (negro) a 1 (blanco).
  function relativeLuminance({ r, g, b }) {
    const linear = [r, g, b].map((value) => {
      const normalized = value / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }

  // Ratio WCAG entre dos colores opacos, de 1 a 21.
  function contrastRatio(first, second) {
    const firstLuminance = relativeLuminance(first);
    const secondLuminance = relativeLuminance(second);
    const lighter = Math.max(firstLuminance, secondLuminance);
    const darker = Math.min(firstLuminance, secondLuminance);
    return (lighter + 0.05) / (darker + 0.05);
  }

  // Peor contraste de un color frente a varios fondos (por ejemplo, un gradiente).
  function minimumContrast(color, backgrounds) {
    return Math.min(...backgrounds.map((background) => contrastRatio(color, background)));
  }

  // Compone un color con alfa sobre un fondo opaco y devuelve el color visible.
  function blendOver(color, background) {
    const mix = (front, back) => front * color.a + back * (1 - color.a);
    return { r: mix(color.r, background.r), g: mix(color.g, background.g), b: mix(color.b, background.b), a: 1 };
  }

  // Diferencia entre canales, de 0 a 1. Distingue mejor que la saturacion HSL un
  // color de marca de un blanco apenas tintado, cuya saturacion HSL puede ser 1.
  function colorfulness({ r, g, b }) {
    return (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  }

  // Cambia solo la luminosidad HSL hasta alcanzar el contraste pedido con todos
  // los fondos. Empieza alejandose del fondo y, si no llega, prueba al reves.
  // Si ningun tono lo consigue, devuelve el intento con mejor contraste.
  function adjustLightnessForContrast(color, backgrounds, targetRatio) {
    if (minimumContrast(color, backgrounds) >= targetRatio) {
      return color;
    }
    const { h, s, l } = rgbToHsl(color);
    const averageLuminance =
      backgrounds.reduce((total, background) => total + relativeLuminance(background), 0) / backgrounds.length;
    // 0.179 es la luminancia en la que blanco y negro contrastan por igual.
    const firstDirection = averageLuminance < 0.179 ? 1 : -1;
    let best = color;
    let bestContrast = minimumContrast(color, backgrounds);

    for (const direction of [firstDirection, -firstDirection]) {
      const stepCount = Math.ceil((direction > 0 ? 1 - l : l) / lightnessStep);
      for (let step = 1; step <= stepCount; step += 1) {
        const lightness = clamp(l + direction * step * lightnessStep, 0, 1);
        const candidate = hslToRgb({ h, s, l: lightness }, color.a);
        const contrast = minimumContrast(candidate, backgrounds);
        if (contrast >= targetRatio) {
          return candidate;
        }
        if (contrast > bestContrast) {
          best = candidate;
          bestContrast = contrast;
        }
      }
    }
    return best;
  }

  const colorUtils = {
    parseColor,
    toCssColor,
    rgbToHsl,
    hslToRgb,
    relativeLuminance,
    contrastRatio,
    minimumContrast,
    blendOver,
    colorfulness,
    adjustLightnessForContrast
  };

  globalThis.colorUtils = colorUtils;
  // Permite usar el modulo desde los tests de node.
  if (typeof module !== "undefined") {
    module.exports = colorUtils;
  }
})();
