// Pure Node.js PNG icon generator (zero dependencies)
// Generates 80x80 icon.png and 130x130 largeIcon.png for LG webOS
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size; // 0..1
      const ny = (y + 0.5) / size; // 0..1

      // Background gradient: deep slate to sky blue accent
      let r = Math.round(14 + ny * 12);
      let g = Math.round(28 + ny * 38);
      let b = Math.round(52 + ny * 56);
      let a = 255;

      // Subtle inner border
      const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
      if (edge < 0.04) {
        r = 56; g = 189; b = 248;
      }

      // House silhouette in center
      const dx = Math.abs(nx - 0.5);
      const roofTop = 0.20;
      const roofBase = 0.50;
      const houseBottom = 0.80;

      let inHouse = false;
      // Triangular roof
      if (ny >= roofTop && ny <= roofBase) {
        const roofHalfW = ((ny - roofTop) / (roofBase - roofTop)) * 0.34;
        if (dx <= roofHalfW) {
          inHouse = true;
        }
      }
      // House body
      if (ny > roofBase && ny <= houseBottom && dx <= 0.24) {
        inHouse = true;
      }
      // Door cutout
      const inDoor = (ny >= 0.58 && ny <= houseBottom && dx <= 0.065);

      if (inHouse && !inDoor) {
        r = 56; g = 189; b = 248; // #38bdf8
      } else if (inDoor) {
        r = 15; g = 23; b = 42;   // #0f172a
      }

      const idx = (y * size + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  return encodePNG(size, size, buf);
}

const appDir = path.join(__dirname, '..', 'app');
fs.writeFileSync(path.join(appDir, 'icon.png'), drawIcon(80));
fs.writeFileSync(path.join(appDir, 'largeIcon.png'), drawIcon(130));
console.log('Generated app/icon.png (80x80) and app/largeIcon.png (130x130)');
