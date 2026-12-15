// Tests unitarios de colorUtils.js. Ejecutar con: node --test tests/colorUtils.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const colorUtils = require("../extension/colorUtils.js");

const white = { r: 255, g: 255, b: 255, a: 1 };
const black = { r: 0, g: 0, b: 0, a: 1 };
const dimBackground = colorUtils.parseColor("#15202B");
const dimSurfaceHigh = colorUtils.parseColor("#273340");

function assertClose(actual, expected, tolerance = 0.01) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} no se aproxima a ${expected}`);
}

test("parseColor interpreta los formatos de getComputedStyle", () => {
  assert.deepEqual(colorUtils.parseColor("rgb(29, 155, 240)"), { r: 29, g: 155, b: 240, a: 1 });
  assert.deepEqual(colorUtils.parseColor("rgba(0, 0, 0, 0.5)"), { r: 0, g: 0, b: 0, a: 0.5 });
  assert.deepEqual(colorUtils.parseColor("rgb(0 0 0 / 50%)"), { r: 0, g: 0, b: 0, a: 0.5 });
  assert.deepEqual(colorUtils.parseColor("color(srgb 1 0 0 / 0.25)"), { r: 255, g: 0, b: 0, a: 0.25 });
  assert.deepEqual(colorUtils.parseColor("#fff"), white);
  assert.equal(colorUtils.parseColor("transparent").a, 0);
});

test("parseColor devuelve null con formatos que no conoce", () => {
  for (const text of ["", "#12", "oklch(0.7 0.1 200)", "rgb(a, b, c)"]) {
    assert.equal(colorUtils.parseColor(text), null);
  }
});

test("relativeLuminance cumple los valores de referencia WCAG", () => {
  assert.equal(colorUtils.relativeLuminance(black), 0);
  assertClose(colorUtils.relativeLuminance(white), 1);
  assertClose(colorUtils.relativeLuminance({ r: 255, g: 0, b: 0 }), 0.2126, 0.0001);
  assertClose(colorUtils.relativeLuminance({ r: 0, g: 255, b: 0 }), 0.7152, 0.0001);
});

test("contrastRatio va de 1 a 21 y es simetrico", () => {
  assertClose(colorUtils.contrastRatio(black, white), 21);
  assert.equal(colorUtils.contrastRatio(white, white), 1);
  assert.equal(colorUtils.contrastRatio(dimBackground, white), colorUtils.contrastRatio(white, dimBackground));
  assertClose(colorUtils.contrastRatio({ r: 118, g: 118, b: 118 }, white), 4.54);
});

test("la conversion RGB a HSL es reversible", () => {
  for (const text of ["#1D9BF0", "#15202B", "#FF0000", "#00FF7F", "#808080", "#000000", "#FFFFFF"]) {
    const color = colorUtils.parseColor(text);
    assert.deepEqual(colorUtils.hslToRgb(colorUtils.rgbToHsl(color)), color);
  }
});

test("blendOver resuelve la transparencia", () => {
  assert.deepEqual(colorUtils.blendOver({ ...black, a: 0.5 }, white), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
  assert.deepEqual(colorUtils.blendOver({ ...black, a: 0 }, white), white);
  assert.deepEqual(colorUtils.blendOver(black, white), black);
});

test("adjustLightnessForContrast no toca un color que ya cumple", () => {
  assert.equal(colorUtils.adjustLightnessForContrast(white, [dimBackground], 4.5), white);
});

test("adjustLightnessForContrast alcanza el objetivo y conserva el tono", () => {
  const navy = colorUtils.parseColor("#000080");
  const adjusted = colorUtils.adjustLightnessForContrast(navy, [dimBackground], 4.5);
  assert.ok(colorUtils.contrastRatio(adjusted, dimBackground) >= 4.5);
  assertClose(colorUtils.rgbToHsl(adjusted).h, colorUtils.rgbToHsl(navy).h, 2);
});

test("adjustLightnessForContrast oscurece el texto sobre fondos claros", () => {
  const adjusted = colorUtils.adjustLightnessForContrast(colorUtils.parseColor("#FFE066"), [white], 4.5);
  assert.ok(colorUtils.contrastRatio(adjusted, white) >= 4.5);
});

test("adjustLightnessForContrast cumple 4.5 con cualquier gris sobre cualquier gris", () => {
  for (let backgroundValue = 0; backgroundValue <= 255; backgroundValue += 5) {
    const background = { r: backgroundValue, g: backgroundValue, b: backgroundValue, a: 1 };
    for (let textValue = 0; textValue <= 255; textValue += 15) {
      const text = { r: textValue, g: textValue, b: textValue, a: 1 };
      const adjusted = colorUtils.adjustLightnessForContrast(text, [background], 4.5);
      assert.ok(colorUtils.contrastRatio(adjusted, background) >= 4.5);
    }
  }
});

test("adjustLightnessForContrast devuelve el mejor intento si es imposible", () => {
  const gray = { r: 128, g: 128, b: 128, a: 1 };
  const adjusted = colorUtils.adjustLightnessForContrast(gray, [black, white], 10);
  assert.ok(colorUtils.minimumContrast(adjusted, [black, white]) >= colorUtils.minimumContrast(gray, [black, white]));
});

test("el enlace Dim necesita aclararse sobre la superficie mas elevada", () => {
  const link = colorUtils.parseColor("#1D9BF0");
  assert.ok(colorUtils.contrastRatio(link, dimBackground) >= 4.5);
  assert.ok(colorUtils.contrastRatio(link, dimSurfaceHigh) < 4.5);
  const adjusted = colorUtils.adjustLightnessForContrast(link, [dimSurfaceHigh], 4.5);
  assert.ok(colorUtils.contrastRatio(adjusted, dimSurfaceHigh) >= 4.5);
  assert.ok(colorUtils.rgbToHsl(adjusted).l > colorUtils.rgbToHsl(link).l);
});
