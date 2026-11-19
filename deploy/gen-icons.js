'use strict';
/** 纯 Node 标准库生成 16x16 RGBA PNG 图标（带简单图形），无需任何图片库。 */
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xEDB88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function makePng(size, pixelFn) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let p = 0;
  for (let y = 0; y < size; y++) {
    raw[p++] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x, y, size);
      raw[p++] = r; raw[p++] = g; raw[p++] = b; raw[p++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const S = 16;
const icons = {
  // 勾选标记（绿底白勾）
  'check.png': (x, y) => {
    const onCheck = (x >= 3 && x <= 5 && y >= 8 && y <= 10) || (x >= 5 && x <= 7 && y >= 10 && y <= 12) ||
      (x >= 7 && x <= 13 && y >= 4 && y <= 6);
    return onCheck ? [255, 255, 255, 255] : [46, 160, 67, 255];
  },
  // AI 星标（紫底白星，菱形近似）
  'ai.png': (x, y) => {
    const cx = 8, cy = 8;
    const d = Math.abs(x - cx) + Math.abs(y - cy);
    const d2 = Math.max(Math.abs(x - cx), Math.abs(y - cy));
    return (d <= 6 || d2 <= 2) ? [255, 255, 255, 255] : [123, 77, 191, 255];
  },
  // 清除（红底白叉）
  'clear.png': (x, y) => {
    const onX = Math.abs(x - y) <= 1 || Math.abs(x - (15 - y)) <= 1;
    return onX ? [255, 255, 255, 255] : [204, 60, 60, 255];
  },
  // 面板（蓝底白框）
  'pane.png': (x, y) => {
    const border = (x === 2 || x === 13 || y === 2 || y === 13) || (x === 10 && y > 2 && y < 13);
    return border ? [255, 255, 255, 255] : [52, 120, 190, 255];
  },
  // 关于（灰底白 i）
  'about.png': (x, y) => {
    const dot = (y === 3 || y === 4) && x >= 7 && x <= 8;
    const stem = x >= 7 && x <= 8 && y >= 6 && y <= 12;
    return (dot || stem) ? [255, 255, 255, 255] : [110, 110, 120, 255];
  },
};

const outDir = path.join(__dirname, '..', 'addon', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const [name, fn] of Object.entries(icons)) {
  fs.writeFileSync(path.join(outDir, name), makePng(S, fn));
  console.log('生成', name);
}
