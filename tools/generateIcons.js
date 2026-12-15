// Genera los iconos PNG de la extension sin dependencias externas.
// Uso: node tools/generateIcons.js
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const iconSizes = [16, 48, 128];
const samplesPerAxis = 4;
const outputFolder = path.join(__dirname, "..", "extension", "icons");

const variants = {
  "": { tile: [101, 119, 134], moon: [247, 249, 249] },
  Active: { tile: [21, 32, 43], moon: [29, 155, 240] }
};

function isInsideTile(x, y) {
  const radius = 0.22;
  const dx = Math.max(radius - x, x - (1 - radius), 0);
  const dy = Math.max(radius - y, y - (1 - radius), 0);
  return Math.hypot(dx, dy) <= radius;
}

// Luna creciente: un circulo al que se le resta otro desplazado.
function isInsideMoon(x, y) {
  return Math.hypot(x - 0.48, y - 0.52) <= 0.32 && Math.hypot(x - 0.62, y - 0.39) > 0.26;
}

// Promedia varias muestras por pixel para suavizar los bordes.
function renderPixel(pixelX, pixelY, size, colors) {
  const total = [0, 0, 0];
  let coveredSamples = 0;
  for (let index = 0; index < samplesPerAxis ** 2; index += 1) {
    const x = (pixelX + ((index % samplesPerAxis) + 0.5) / samplesPerAxis) / size;
    const y = (pixelY + (Math.floor(index / samplesPerAxis) + 0.5) / samplesPerAxis) / size;
    if (isInsideTile(x, y)) {
      const color = isInsideMoon(x, y) ? colors.moon : colors.tile;
      color.forEach((value, channel) => { total[channel] += value; });
      coveredSamples += 1;
    }
  }
  if (coveredSamples === 0) {
    return [0, 0, 0, 0];
  }
  const alpha = Math.round((255 * coveredSamples) / samplesPerAxis ** 2);
  return [...total.map((value) => Math.round(value / coveredSamples)), alpha];
}

function createChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return chunk;
}

function encodePng(size, colors) {
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    // El primer byte de cada fila es el filtro PNG (0 = ninguno).
    const row = [0];
    for (let x = 0; x < size; x += 1) {
      row.push(...renderPixel(x, y, size, colors));
    }
    rows.push(Buffer.from(row));
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  // 8 bits por canal, color RGBA.
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    createChunk("IHDR", header),
    createChunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    createChunk("IEND", Buffer.alloc(0))
  ]);
}

fs.mkdirSync(outputFolder, { recursive: true });
for (const [suffix, colors] of Object.entries(variants)) {
  for (const size of iconSizes) {
    fs.writeFileSync(path.join(outputFolder, `icon${size}${suffix}.png`), encodePng(size, colors));
  }
}
