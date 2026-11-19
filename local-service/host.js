'use strict';
/**
 * host.js —— 「随 Word 启停」宿主（常驻、无窗口）
 *
 * 职责：
 *  - 每秒检测 wps.exe（Word）：
 *      · 出现 → 以完全隐藏方式拉起校验服务 server.js（无控制台窗口，CREATE_NO_WINDOW）
 *      · 消失 → 服务应自行退出（server.js 内有同样的生命周期检测）；
 *               若 1 分钟后服务仍在（关闭失效）→ taskkill 强制结束
 *  - 服务崩溃而 WPS 仍在 → 自动重新拉起
 *  - 单实例：host.lock（PID 锁），防止重复运行
 *  - 日志：local-service/host.log（追加，超过 256KB 自动截断重写）；
 *          服务自身日志：local-service/service.log
 *
 * 注册开机自启：node deploy/register-host.js（--remove 注销）
 */

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const NODE = process.execPath;
const SERVER = path.join(__dirname, 'server.js');
const PROJ = path.join(__dirname, '..');
const LOG = path.join(__dirname, 'host.log');
const LOCK = path.join(__dirname, 'host.lock');
const PORT = 36666;

/* ---------------- 单实例锁 ---------------- */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return false; }
}
if (fs.existsSync(LOCK)) {
  const old = parseInt(fs.readFileSync(LOCK, 'utf8'), 10);
  if (old && pidAlive(old)) process.exit(0); // 已有宿主在运行
}
fs.writeFileSync(LOCK, String(process.pid));
process.on('exit', () => { try { fs.unlinkSync(LOCK); } catch (e) {} });

function log(msg) {
  try {
    const line = `[${new Date().toLocaleString()}] ${msg}\n`;
    fs.appendFileSync(LOG, line);
    if (fs.statSync(LOG).size > 256 * 1024) fs.writeFileSync(LOG, line);
  } catch (e) { /* 日志失败不影响主逻辑 */ }
}

/* ---------------- 检测 ---------------- */
function isWpsRunning() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq wps.exe', '/NH'], { windowsHide: true }, (err, out) => {
      resolve(!err && /wps\.exe/i.test(String(out)));
    });
  });
}

function getServicePid() {
  return new Promise((resolve) => {
    execFile('netstat', ['-ano'], { windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      for (const line of String(out).split(/\r?\n/)) {
        if (/LISTENING/i.test(line) && new RegExp(':' + PORT + '\\s').test(line)) {
          const parts = line.trim().split(/\s+/);
          const pid = parseInt(parts[parts.length - 1], 10);
          if (pid) return resolve(pid);
        }
      }
      resolve(null);
    });
  });
}

/* ---------------- 拉起服务（完全隐藏，无任何窗口） ----------------
 * 直接以 CREATE_NO_WINDOW 启动 node 进程（不经 cmd start），因此不产生控制台窗口；
 * 服务的状态与 AI 进度写入 local-service/service.log。
 */
function spawnService() {
  const env = { ...process.env };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  try {
    const child = spawn(NODE, [SERVER], {
      cwd: PROJ,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,   // Windows: CREATE_NO_WINDOW —— 不创建控制台窗口
    });
    child.unref();
    log(`已拉起校验服务（后台隐藏，PID ${child.pid || '启动中'}）`);
  } catch (e) {
    log('拉起服务失败: ' + e.message);
  }
}

/* ---------------- 主循环 ----------------
 * 常驻模式（默认）：宿主在线期间始终保持服务运行 —— 加载项清单（jsplugins.xml/ribbon.xml）
 *   由该服务托管，必须早于 Word 打开文档就绪，否则功能区选项卡不出现（曾多次踩坑）。
 * 随 Word 退出模式（config.json: lifecycle.exitWithWord = true）：Word 关闭后服务退出，
 *   失效 1 分钟强制结束。
 */
const EXIT_WITH_WORD = (() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
    return !!(cfg.lifecycle && cfg.lifecycle.exitWithWord);
  } catch (e) { return false; }
})();

let spawning = false;
let goneSince = 0;

async function tick() {
  let wps = false, svcPid = null;
  try { wps = await isWpsRunning(); } catch (e) { /* 视为未运行 */ }
  try { svcPid = await getServicePid(); } catch (e) { svcPid = null; }

  // 服务缺席即拉起（无论 Word 是否在运行），保证 Word 启动瞬间清单已可访问
  if (!svcPid && !spawning) {
    spawning = true;
    spawnService();
    setTimeout(() => { spawning = false; }, 3000); // 拉起冷却，避免重复启动
    return;
  }

  if (!EXIT_WITH_WORD) return; // 常驻模式：不做任何关闭动作

  if (wps) { goneSince = 0; return; }

  // 随 Word 退出模式：Word 未运行
  if (svcPid) {
    if (!goneSince) {
      goneSince = Date.now();
      log(`WPS 已关闭，等待服务自行退出（PID ${svcPid}）`);
    }
    if (Date.now() - goneSince > 60 * 1000) {
      // 关闭失效兜底：延迟一分钟强制关闭
      execFile('taskkill', ['/f', '/pid', String(svcPid)], { windowsHide: true }, () => {});
      log(`服务未在 1 分钟内退出，已强制结束（PID ${svcPid}）`);
      goneSince = 0;
    }
  } else {
    goneSince = 0;
  }
}

log(`宿主已启动（${EXIT_WITH_WORD ? '随 Word 启停' : '常驻：保持服务在线'}）`);
setInterval(tick, 1000);
tick();
