'use strict';
/**
 * runtime-path.js —— 跨机器环境探测（部署包可移植性的唯一来源）
 *
 * 解决的问题：本项目原先在 .cmd/.vbs 里硬编码了开发机的 Node 路径
 *   （%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6\node.exe），
 *   换一台机器必然找不到运行时。此处统一按优先级探测，任何脚本都不再写死。
 *
 * Node 探测顺序：
 *   ① 环境变量 WPS_PROOFREADER_NODE（部署人员可强制指定）
 *   ② 部署包内 runtime\node.exe（随包分发的便携运行时，零依赖）
 *   ③ PATH 中的 node（where node）
 *   ④ %ProgramFiles%\nodejs\node.exe 与 %ProgramFiles(x86)%\nodejs\node.exe
 *   ⑤ 开发机兼容路径 %USERPROFILE%\.workbuddy\binaries\node\versions\*\node.exe
 *
 * WPS 探测顺序：
 *   ① 环境变量 WPS_OEM_INI（直接指定 oem.ini）
 *   ② Program Files (x86) / Program Files / %LOCALAPPDATA% 下的 Kingsoft\WPS Office\<版本>\office6\cfgs\oem.ini
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? 'node.exe' : 'node';

function exists(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
}

function dirExists(p) {
  try { return !!p && fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

/** 在目录下按一级子目录通配查找文件，例如 versions\*\node.exe */
function globOneLevel(base, sub, name) {
  const out = [];
  if (!dirExists(base)) return out;
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return out; }
  for (const d of entries) {
    if (!d.isDirectory()) continue;
    const p = path.join(base, d.name, ...(sub ? [sub] : []), name);
    if (exists(p)) out.push(p);
  }
  // 版本号降序，优先取高版本
  return out.sort().reverse();
}

/** 返回 { path, source }；找不到返回 { path: null } */
function findNode() {
  const tried = [];

  if (process.env.WPS_PROOFREADER_NODE) {
    const p = process.env.WPS_PROOFREADER_NODE;
    tried.push(p);
    if (exists(p)) return { path: p, source: 'WPS_PROOFREADER_NODE' };
  }

  const bundled = path.join(ROOT, 'runtime', EXE);
  tried.push(bundled);
  if (exists(bundled)) return { path: bundled, source: 'runtime/（随包便携运行时）' };

  try {
    const r = spawnSync('where', ['node'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) {
      for (const line of String(r.stdout || '').split(/\r?\n/)) {
        const p = line.trim();
        if (p && exists(p)) { tried.push(p); return { path: p, source: 'PATH' }; }
      }
    }
  } catch (e) { /* where 不可用则跳过 */ }

  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  for (const p of [
    path.join(pf, 'nodejs', EXE),
    path.join(pf86, 'nodejs', EXE),
  ]) {
    tried.push(p);
    if (exists(p)) return { path: p, source: 'Program Files\\nodejs' };
  }

  // 开发机兼容：WorkBuddy 托管的 Node
  const devBase = path.join(os.homedir(), '.workbuddy', 'binaries', 'node', 'versions');
  for (const p of globOneLevel(devBase, null, EXE)) {
    tried.push(p);
    return { path: p, source: '开发机兼容路径（.workbuddy）' };
  }

  return { path: null, source: null, tried };
}

/** 返回 { path, source }；找不到返回 { path: null, tried } */
function findOemIni() {
  const tried = [];
  if (process.env.WPS_OEM_INI) {
    const p = process.env.WPS_OEM_INI;
    tried.push(p);
    if (exists(p)) return { path: p, source: 'WPS_OEM_INI' };
  }

  const lp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const bases = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Kingsoft', 'WPS Office'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Kingsoft', 'WPS Office'),
    path.join(lp, 'Kingsoft', 'WPS Office'),
  ];

  for (const base of bases) {
    if (!dirExists(base)) { tried.push(base + '（不存在）'); continue; }
    // 版本目录结构：<base>\<版本>\office6\cfgs\oem.ini
    for (const d of (() => {
      try { return fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return []; }
    })()) {
      if (!d.isDirectory()) continue;
      const p = path.join(base, d.name, 'office6', 'cfgs', 'oem.ini');
      tried.push(p);
      if (exists(p)) return { path: p, source: base };
    }
    // 兼容无版本层的结构
    const flat = path.join(base, 'office6', 'cfgs', 'oem.ini');
    tried.push(flat);
    if (exists(flat)) return { path: flat, source: base };
  }

  return { path: null, source: null, tried };
}

/** WPS 可执行文件（仅用于安装后提示重启；找不到不影响安装） */
function findWpsExe() {
  const ini = findOemIni().path;
  if (!ini) return null;
  // oem.ini 位于 <版本>\office6\cfgs\，可执行文件在其上一级 office6\ 内
  const office6 = path.resolve(path.dirname(ini), '..');
  for (const name of ['wps.exe', 'wpsoffice.exe']) {
    const p = path.join(office6, name);
    if (exists(p)) return p;
  }
  return null;
}

function nodeVersionOk() {
  const major = parseInt(String(process.versions.node).split('.')[0], 10);
  return { ok: major >= 18, version: process.versions.node, need: 18 };
}

module.exports = { ROOT, IS_WIN, findNode, findOemIni, findWpsExe, nodeVersionOk, exists, dirExists };
