'use strict';
/**
 * configure-oem.js —— 配置 WPS oem.ini 以启用 jsapi 加载项（官方要求）
 *
 * 依据 WPS 官方文档《WPS 加载项可用性》：
 *   [Support]
 *   JsApiPlugin = true          # 启用加载项（必须）
 *   JsApiShowWebDebugger = true # 启用网页调试
 *   [Server]
 *   JSPluginsServer = http://127.0.0.1:36666/jsplugins.xml
 *
 * 安全策略：
 *  - 仅追加/更新这三个键，不改动任何现有行（含加密配置）。
 *  - 首次修改前备份为 oem.ini.bak-wps-proofreader。
 *  - 幂等：重复执行不产生重复段。
 *  - --remove 回滚：删除本脚本添加的段。
 *
 * 注意：JSPluginsServer 指向本地服务的 /jsplugins.xml（服务启动后可访问）。
 */

const fs = require('fs');
const path = require('path');

// 自动探测本机 WPS 版本的 oem.ini，避免硬编码版本号；可用 WPS_OEM_INI 覆盖
function findOemIni() {
  if (process.env.WPS_OEM_INI) return process.env.WPS_OEM_INI;
  const bases = [
    'C:\\Program Files (x86)\\Kingsoft\\WPS Office',
    'C:\\Program Files\\Kingsoft\\WPS Office',
  ];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base)) {
      const p = path.join(base, d, 'office6', 'cfgs', 'oem.ini');
      if (fs.existsSync(p)) return p;
    }
  }
  return path.join(bases[0], 'office6', 'cfgs', 'oem.ini');
}
const OEM = findOemIni();
const BAK = OEM + '.bak-wps-proofreader';
const MARK_BEGIN = '# >>> wps-proofreader (JS API addon) >>>';
const MARK_END = '# <<< wps-proofreader <<<';
const BLOCK = [
  MARK_BEGIN,
  '[Support]',
  'JsApiPlugin=true',
  'JsApiShowWebDebugger=true',
  '[Server]',
  'JSPluginsServer=http://127.0.0.1:36666/jsplugins.xml',
  MARK_END,
  '',
].join('\r\n');

function read() { return fs.readFileSync(OEM, 'utf8'); }

function removeBlock(s) {
  // 移除标记块（含标记本身）
  const re = new RegExp('\\r?\\n?' + escapeRe(MARK_BEGIN) + '[\\s\\S]*?' + escapeRe(MARK_END) + '\\r?\\n?', 'g');
  return s.replace(re, '\r\n');
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function ensureBackup() {
  if (!fs.existsSync(BAK)) { fs.copyFileSync(OEM, BAK); console.log('已备份 →', BAK); }
  else console.log('备份已存在，跳过 →', BAK);
}

function install() {
  if (!fs.existsSync(OEM)) { console.error('未找到 oem.ini:', OEM); process.exit(1); }
  ensureBackup();
  let s = read();
  s = removeBlock(s);
  // 确保块前有换行
  if (s && !s.endsWith('\n')) s += '\r\n';
  s += BLOCK;
  fs.writeFileSync(OEM, s, 'utf8');
  console.log('配置已写入 →', OEM);
  console.log('\n追加内容：\n' + BLOCK);
}

function uninstall() {
  if (!fs.existsSync(OEM)) { console.error('未找到 oem.ini:', OEM); process.exit(1); }
  let s = read();
  s = removeBlock(s);
  fs.writeFileSync(OEM, s, 'utf8');
  console.log('已移除本插件配置段 →', OEM);
}

if (process.argv.includes('--remove')) uninstall();
else install();
