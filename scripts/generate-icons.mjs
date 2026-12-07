import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const output = new URL("../icons/", import.meta.url);
mkdirSync(output, { recursive: true });

function chunk(type, data) {
  const contents = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of contents) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, contents, checksum]);
}

function coverage(x, y, left, top, width, height, radius, size) {
  const dx = Math.abs(x - left - width / 2) - (width / 2 - radius);
  const dy = Math.abs(y - top - height / 2) - (height / 2 - radius);
  const distance = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
  return Math.max(0, Math.min(1, 0.5 - distance * size / 64));
}

function generate(name, size, fullBleed) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 8 bits per channel, RGBA
  header[9] = 6;
  const stride = 4 * size + 1;
  const pixels = Buffer.alloc(size * stride);
  const start = [121, 87, 233];
  const end = [79, 49, 173];
  const bars = [[16, 34, 13, [216, 202, 255]], [28, 26, 21, [233, 224, 255]], [40, 17, 30, [255, 255, 255]]];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5) * 64 / size;
      const y = (row + 0.5) * 64 / size;
      const offset = row * stride + col * 4 + 1;
      const rgb = start.map((value, i) => value + (end[i] - value) * (x + y) / 128);
      for (const [left, top, height, color] of bars) {
        const opacity = coverage(x, y, left, top, 8, height, 3, size);
        for (let i = 0; i < 3; i++) rgb[i] += (color[i] - rgb[i]) * opacity;
      }
      for (let i = 0; i < 3; i++) pixels[offset + i] = Math.round(rgb[i]);
      pixels[offset + 3] = fullBleed ? 255 : Math.round(255 * coverage(x, y, 0, 0, 64, 64, 14, size));
    }
  }
  writeFileSync(new URL(name, output), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0)),
  ]));
}

generate("icon-192.png", 192, false);
generate("icon-512.png", 512, false);
generate("icon-maskable-512.png", 512, true);
generate("apple-touch-icon.png", 180, true);
