'use strict';
/**
 * 【已停用 · v1.4.3 起】程序化图标生成器。
 *
 * 自 v1.4.3 起，功能区图标改用设计稿（蓝色线性图标集），
 * 由 `deploy/import-icons.py` 从 `deploy/icon-src/` 导入生成。
 * **请勿运行本脚本**：它会用程序化图形覆盖 addon/public/icons 下的设计稿图标。
 * 保留本文件仅作历史参考与无依赖兜底方案。
 *
 * 【重要 · v1.4.4 实测】GetImage 必须返回相对路径（如 icons/check.png），
 * 绝对 URL / file URI / data URI 均会被 WPS 2019 当作相对路径拼接而加载失败。
 */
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

const S = 32;
const T = [0, 0, 0, 0]; // 透明

// ---- 绘图辅助 ----
const inRect = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
// 点到线段距离（用于勾、叉）
function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const icons = {
  // 全文校对：放大镜 + 对勾（查找校验）
  'check.png': (x, y) => {
    if (inCircle(x, y, 13, 13, 9)) {
      // 镜圈边框
      const d = Math.hypot(x - 13, y - 13);
      if (d > 7) return [46, 160, 67, 255];
      // 镜内对勾
      if (distSeg(x, y, 9, 13, 12, 16) <= 1.3 || distSeg(x, y, 12, 16, 18, 9) <= 1.3) return [255, 255, 255, 255];
      return [238, 248, 240, 255];
    }
    // 手柄
    if (distSeg(x, y, 19, 19, 27, 27) <= 2.2) return [46, 160, 67, 255];
    return T;
  },

  // AI 语义校对：紫色圆底 + 白色四角星 + 两个小星点
  'ai.png': (x, y) => {
    if (!inCircle(x, y, 16, 16, 15)) return T;
    const base = [123, 77, 191, 255];
    const cx = 15, cy = 16;
    const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
    // 四角星：中心菱形 + 十字尖
    if (dx + dy <= 7 || (dx <= 1 && dy <= 11) || (dy <= 1 && dx <= 11)) return [255, 255, 255, 255];
    // 小星点
    if (inCircle(x, y, 25, 7, 2) || inCircle(x, y, 26, 23, 1.5)) return [220, 200, 255, 255];
    return base;
  },

  // 格式规范检查：蓝色标尺 + 刻度
  'format.png': (x, y) => {
    if (!inRect(x, y, 3, 9, 28, 22)) return T;
    // 尺身
    if (y >= 10 && y <= 21) {
      // 顶边高亮
      if (y === 10) return [90, 170, 235, 255];
      // 刻度线
      const majors = [5, 11, 17, 23];
      if (y >= 12 && y <= 16 && majors.some(m => Math.abs(x - m) <= 0.8)) return [255, 255, 255, 255];
      if (y >= 12 && y <= 14 && [8, 14, 20, 26].some(m => Math.abs(x - m) <= 0.7)) return [220, 240, 255, 255];
      return [52, 120, 190, 255];
    }
    return [30, 90, 150, 255];
  },

  // 清除校对标记：橡皮擦 + 擦除痕迹
  'clear.png': (x, y) => {
    // 擦痕（虚线）
    if (y >= 5 && y <= 7 && [3, 5, 7].some(b => x >= b * 4 && x <= b * 4 + 5)) return [150, 160, 170, 255];
    // 橡皮主体（倾斜矩形近似）
    if (inRect(x, y, 8, 12, 24, 26)) {
      if (y <= 14) return [230, 130, 130, 255];       // 顶部粉色
      if (x <= 12) return [245, 170, 170, 255];        // 左侧亮面
      if (y >= 23) return [200, 70, 70, 255];          // 底部深红（橡皮套）
      return [214, 90, 90, 255];
    }
    return T;
  },

  // 结果面板：窗口 + 左侧栏 + 列表行
  'pane.png': (x, y) => {
    if (!inRect(x, y, 3, 5, 28, 26)) return T;
    const border = (x <= 4 || x >= 27 || y <= 6 || y >= 25);
    if (border) return [52, 120, 190, 255];
    // 左侧导航栏
    if (x >= 6 && x <= 11) return [210, 230, 248, 255];
    // 右侧列表行
    if (x >= 14 && x <= 25 && ([10, 15, 20].some(ly => Math.abs(y - ly) <= 1))) return [120, 160, 200, 255];
    return [255, 255, 255, 255];
  },

  // 关于：灰色圆底 + 白色 i
  'about.png': (x, y) => {
    if (!inCircle(x, y, 16, 16, 15)) return T;
    const dot = inCircle(x, y, 16, 10, 2);
    const stem = inRect(x, y, 14, 14, 18, 24);
    return (dot || stem) ? [255, 255, 255, 255] : [110, 110, 120, 255];
  },
};

const outDir = path.join(__dirname, '..', 'addon', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const [name, fn] of Object.entries(icons)) {
  fs.writeFileSync(path.join(outDir, name), makePng(S, fn));
  console.log('生成', name);
}
