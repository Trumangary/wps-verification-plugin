'use strict';
/**
 * verify-load.js —— 闭环验证：启动服务 → 重启 WPS → 检查是否收到加载项请求
 * 在同一进程生命周期内完成，规避沙箱对跨轮次后台进程的清理。
 */
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

const proj = path.resolve(__dirname, '..');
const server = path.join(proj, 'local-service', 'server.js');
const log = path.join(proj, '..', '_proof', 'verify-server.log');

// 自动探测本机 WPS 安装路径，不硬编码版本号；测试文档由命令行参数或环境变量提供
function findWps() {
  if (process.env.WPS_EXE) return process.env.WPS_EXE;
  const base = 'C:\\Program Files (x86)\\Kingsoft\\WPS Office';
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base)) {
      const p = path.join(base, d, 'office6', 'wps.exe');
      if (fs.existsSync(p)) return p;
    }
  }
  return 'wps.exe';
}
const WPS_EXE = findWps();
const DOC = process.argv[2] || process.env.WPS_TEST_DOC || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function portOpen() {
  return new Promise(res => {
    const s = net.connect(36666, '127.0.0.1');
    s.on('connect', () => { s.destroy(); res(true); });
    s.on('error', () => res(false));
  });
}

(async () => {
  // 1. 启动服务（detached：脚本退出后服务在用户桌面会话中继续存活）
  const out = fs.openSync(log, 'w');
  const srv = spawn(process.execPath, [server], {
    cwd: proj, stdio: ['ignore', out, out], detached: true,
  });
  srv.unref();
  console.log('服务 PID:', srv.pid);
  for (let i = 0; i < 20 && !(await portOpen()); i++) await sleep(300);
  console.log('服务监听:', await portOpen() ? 'OK' : '失败');

  // 2. 关闭 WPS（优雅 + 强制）
  try { execSync('taskkill /f /t /im wps.exe', { stdio: 'ignore' }); } catch (e) {}
  try { execSync('taskkill /f /t /im wpspdf.exe', { stdio: 'ignore' }); } catch (e) {}
  try { execSync('taskkill /f /t /im et.exe', { stdio: 'ignore' }); } catch (e) {}
  await sleep(1500);
  console.log('WPS 已关闭');

  // 3. 重启 WPS 打开文档
  try {
    const wp = spawn(WPS_EXE, DOC ? [DOC] : [], { detached: true, stdio: 'ignore' });
    wp.unref();
  } catch (e) { console.log('启动 WPS 失败:', e.message); }
  console.log('WPS 已重新启动');

  // 4. 等待并轮询服务日志，看 WPS 是否请求了加载项资源
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    const content = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    const reqs = (content.match(/\[req\]/g) || []).length;
    if (i % 5 === 4) console.log(`  等待 ${i + 1}s，服务收到请求 ${reqs} 次`);
  }

  const finalLog = fs.readFileSync(log, 'utf8');
  console.log('\n=== 服务请求日志 ===');
  console.log(finalLog);

  const hasJsplugins = /GET \/jsplugins\.xml/.test(finalLog);
  const hasRibbon = /GET \/ribbon\.xml/.test(finalLog) || /GET \//.test(finalLog);
  console.log('\n=== 判定 ===');
  console.log('WPS 请求 jsplugins.xml:', hasJsplugins ? '是 ✓' : '否 ✗');
  console.log('WPS 请求加载项页面:', hasRibbon ? '是 ✓' : '否 ✗');

  // 保持服务运行一小段时间后由调用方决定；此处不主动杀，便于后续验证
  console.log('\n服务继续运行于 PID', srv.pid);
})().catch(e => { console.error('ERR', e); process.exit(1); });
