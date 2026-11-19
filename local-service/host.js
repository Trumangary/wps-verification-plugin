'use strict';
/**
 * host.js —— 「随 Word 启停」宿主（常驻、无窗口）
 *
 * 职责：
 *  - 每秒检测 wps.exe（Word）：
 *      · 出现 → 以独立可见控制台窗口拉起校验服务 server.js（窗口实时显示后台 AI 状态）
 *      · 消失 → 服务应自行退出（server.js 内有同样的生命周期检测）；
 *               若 1 分钟后服务仍在（关闭失效）→ taskkill 强制结束
 *  - 服务崩溃而 WPS 仍在 → 自动重新拉起
 *  - 单实例：host.lock（PID 锁），防止重复运行
 *  - 日志：local-service/host.log（追加，超过 256KB 自动截断重写）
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

/* ---------------- 拉起服务（独立可见窗口，显示 AI 状态） ---------------- */
function spawnService() {
  // 与一键启动.cmd 同款：清代理变量后经 cmd start 新开控制台窗口
  const env = { ...process.env };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) delete env[k];
  try {
    spawn('cmd.exe', ['/c', `start "WPS校对服务" "${NODE}" "${SERVER}"`], {
      cwd: PROJ,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    log('已拉起校验服务（随 Word，可见状态窗口）');
  } catch (e) {
    log('拉起服务失败: ' + e.message);
  }
}

/* ---------------- 主循环 ---------------- */
let spawning = false;
let goneSince = 0;

async function tick() {
  let wps = false, svcPid = null;
  try { wps = await isWpsRunning(); } catch (e) { /* 视为未运行 */ }
  try { svcPid = await getServicePid(); } catch (e) { svcPid = null; }

  if (wps) {
    goneSince = 0;
    if (!svcPid && !spawning) {
      spawning = true;
      spawnService();
      setTimeout(() => { spawning = false; }, 10000); // 拉起冷却，避免重复 start
    }
    return;
  }

  // Word 未运行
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

log('宿主已启动（随 Word 启停）');
setInterval(tick, 1000);
tick();
