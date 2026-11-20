'use strict';
/**
 * package.js —— 生成可移植部署包（dist/wps-proofreader-<version>/ + .zip）
 *
 * 用法：
 *   node deploy/package.js               打包（含便携 Node 运行时）
 *   node deploy/package.js --no-node     不打入 Node（目标机已装 Node 时体积更小）
 *   node deploy/package.js --no-zip      只生成目录，不压缩
 *
 * 设计要点：
 *  - 白名单复制，绝不把 config.json（含真实 API Key）、日志、锁文件、.git 带入包里。
 *  - 自带 runtime\node.exe，目标机无需安装 Node；scripts 全部按探测顺序找运行时。
 *  - 包内 README-部署.md 为部署人员写的操作手册。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = `wps-proofreader-${pkg.version}`;
const OUT = path.join(DIST, NAME);

const argv = process.argv.slice(2);
const WITH_NODE = !argv.includes('--no-node');
const DO_ZIP = !argv.includes('--no-zip');

/* ---------------- 白名单 ---------------- */
const FILES = [
  // 根目录入口
  '安装.cmd',
  '卸载.cmd',
  '静默启动.vbs',
  '查看后台状态.cmd',
  'package.json',
  // 服务端
  'local-service/server.js',
  'local-service/host.js',
  'local-service/ai.js',
  'local-service/rules.js',
  'local-service/docx-parser.js',
  'local-service/config.example.json',
  // 前端加载项
  'addon/public/index.html',
  'addon/public/jsplugins.xml',
  'addon/public/ribbon.xml',
  'addon/public/js/main.js',
  'addon/public/js/format-check.js',
  'addon/public/taskpane/index.html',
  // 部署脚本
  'deploy/bootstrap.js',
  'deploy/runtime-path.js',
  'deploy/install.js',
  'deploy/configure-oem.js',
  'deploy/register-host.js',
];

// 这些目录整棵复制
const DIRS = [
  'addon/public/icons',
  'addon/public/taskpane',
  'node_modules',
];

const SKIP_DIR_NAMES = new Set(['.git', '.github', '.vscode', 'dist', 'tests', '_proof', 'icon-src']);

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  const dst = path.join(OUT, rel);
  if (!fs.existsSync(src)) { console.log('  [跳过] 缺文件 ' + rel); return false; }
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  return true;
}

function copyDir(rel, filter) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) { console.log('  [跳过] 缺目录 ' + rel); return 0; }
  let n = 0;
  const walk = (from, to) => {
    ensureDir(to);
    for (const d of fs.readdirSync(from, { withFileTypes: true })) {
      if (SKIP_DIR_NAMES.has(d.name)) continue;
      const s = path.join(from, d.name);
      const t = path.join(to, d.name);
      if (d.isDirectory()) walk(s, t);
      else if (!filter || filter(s)) { fs.copyFileSync(s, t); n++; }
    }
  };
  walk(src, path.join(OUT, rel));
  return n;
}

function readVersionFile() {
  const bundled = WITH_NODE && fs.existsSync(path.join(OUT, 'runtime', 'node.exe'));
  return [
    `名称     : WPS 校对助手（${pkg.name}）`,
    `版本     : ${pkg.version}`,
    `打包时间 : ${new Date().toLocaleString('zh-CN')}`,
    `便携运行时: ${bundled ? '已内置（runtime\\node.exe，目标机无需安装 Node）' : '未内置（目标机需 Node >= 18）'}`,
    `适用环境 : WPS Office 2019 专业版/政府版（11.8.x），Windows 10/11 x64`,
    `加载方式 : oem.ini → JSPluginsServer=http://127.0.0.1:36666/jsplugins.xml`,
    '',
    '安装：解压后右键「安装.cmd」→ 以管理员身份运行。',
    '卸载：右键「卸载.cmd」→ 以管理员身份运行（加 --purge 可删配置）。',
  ].join('\r\n');
}

/* ---------------- 主流程 ---------------- */
console.log('=== 打包 WPS 校对助手 ===');
console.log('版本：' + pkg.version);
console.log('目标：' + OUT);

fs.rmSync(OUT, { recursive: true, force: true });
ensureDir(OUT);

let copied = 0;
for (const f of FILES) if (copyFile(f)) copied++;
for (const d of DIRS) copied += copyDir(d);
console.log(`已复制 ${copied} 个文件`);

// 部署手册
const doc = path.join(__dirname, 'DEPLOY.md');
if (fs.existsSync(doc)) {
  fs.copyFileSync(doc, path.join(OUT, 'README-部署.md'));
  copied++;
  console.log('已加入 README-部署.md');
} else {
  console.log('  [注意] 缺少 deploy/DEPLOY.md，部署包将不含说明文档');
}

// 便携 Node（目标机零依赖）
if (WITH_NODE) {
  ensureDir(path.join(OUT, 'runtime'));
  const exe = process.execPath;
  fs.copyFileSync(exe, path.join(OUT, 'runtime', 'node.exe'));
  const mb = (fs.statSync(path.join(OUT, 'runtime', 'node.exe')).size / 1048576).toFixed(1);
  console.log(`已内置 Node ${process.versions.node}（runtime\\node.exe，${mb} MB）`);
} else {
  console.log('按 --no-node 未内置 Node 运行时（目标机需 Node >= 18）');
}

fs.writeFileSync(path.join(OUT, 'VERSION.txt'), readVersionFile(), 'utf8');

// 统计体积
function sizeOf(p) {
  let total = 0;
  const walk = (q) => {
    for (const d of fs.readdirSync(q, { withFileTypes: true })) {
      const s = path.join(q, d.name);
      if (d.isDirectory()) walk(s);
      else total += fs.statSync(s).size;
    }
  };
  walk(p);
  return total;
}
const mb = (sizeOf(OUT) / 1048576).toFixed(1);
console.log(`\n目录已生成：${OUT}（${mb} MB）`);

// 压缩
if (DO_ZIP) {
  const zip = path.join(DIST, NAME + '.zip');
  try { fs.unlinkSync(zip); } catch (e) {}
  console.log('\n正在压缩…');
  const r = spawnSync('powershell', [
    '-NoProfile', '-NonInteractive', '-Command',
    `Compress-Archive -LiteralPath '${OUT}' -DestinationPath '${zip}' -CompressionLevel Optimal -Force`,
  ], { encoding: 'utf8', windowsHide: true });

  if (r.status === 0 && fs.existsSync(zip)) {
    console.log(`压缩完成：${zip}（${(fs.statSync(zip).size / 1048576).toFixed(1)} MB）`);
    console.log('\n分发方式：把这个 zip 拷到目标机 → 解压 → 右键「安装.cmd」以管理员身份运行。');
  } else {
    console.log('压缩失败，请手动压缩目录：' + OUT);
    if (r.stderr) console.log(String(r.stderr).trim().slice(0, 400));
  }
}

console.log('\n完成。');
