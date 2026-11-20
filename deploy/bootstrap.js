'use strict';
/**
 * bootstrap.js —— 部署包一键安装 / 卸载 / 环境自检
 *
 * 用法（在部署包根目录执行，安装.cmd 会自动提权调用）：
 *   node deploy/bootstrap.js                 安装（幂等，可重复执行）
 *   node deploy/bootstrap.js --dry-run       只体检，不改动系统
 *   node deploy/bootstrap.js --key=sk-xxx    安装并写入 AI 主 Key
 *   node deploy/bootstrap.js --skip-oem      跳过 oem.ini（无管理员权限时）
 *   node deploy/bootstrap.js --no-autostart  不注册开机自启
 *   node deploy/bootstrap.js --uninstall     卸载（保留 config.json）
 *   node deploy/bootstrap.js --uninstall --purge  卸载并删除配置与日志
 *
 * 安装动作：
 *   ① 校验运行时与 WPS 环境
 *   ② 准备 config.json（不存在则从 config.example.json 复制）
 *   ③ 写入 jsplugins.xml（加载项注册）
 *   ④ 配置 oem.ini（启用 jsapi，需要管理员权限；失败则给出提示并继续）
 *   ⑤ 注册开机自启并启动宿主（后台隐藏，无窗口）
 *   ⑥ 等待本地服务就绪，输出后续操作提示
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const RT = require('./runtime-path');

const ROOT = RT.ROOT;
const LS = path.join(ROOT, 'local-service');
const CONFIG = path.join(LS, 'config.json');
const CONFIG_EXAMPLE = path.join(LS, 'config.example.json');
const PORT = 36666;

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const argVal = (f) => {
  const hit = argv.find((a) => a.startsWith(f + '='));
  return hit ? hit.slice(f.length + 1) : null;
};

const log = (s) => console.log(s);
const ok = (s) => console.log('  [OK]   ' + s);
const warn = (s) => console.log('  [注意] ' + s);
const bad = (s) => console.log('  [失败] ' + s);

function isAdmin() {
  // 写 Program Files 下的 oem.ini 需要管理员；用能否写入判定，避免依赖 net session
  const target = RT.findOemIni().path;
  if (!target) return false;
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch (e) { return false; }
}

function checkEnv() {
  log('\n[1/6] 环境检查');
  const nv = RT.nodeVersionOk();
  if (nv.ok) ok(`Node ${nv.version}（${process.execPath}）`);
  else { bad(`Node 版本过低：${nv.version}，需要 >= ${nv.need}`); return false; }

  const node = RT.findNode();
  if (node.path && path.resolve(node.path).toLowerCase() !== path.resolve(process.execPath).toLowerCase()) {
    warn(`系统另有可用 Node（${node.source}）：${node.path}`);
  }

  const oem = RT.findOemIni();
  if (oem.path) ok(`WPS 配置：${oem.path}`);
  else {
    bad('未找到 WPS（oem.ini）。请确认本机已安装 WPS 2019 专业版/政府版（11.8.x）。');
    log('        可用环境变量 WPS_OEM_INI 直接指定，例如：');
    log('        set WPS_OEM_INI=D:\\WPS\\11.8.6\\office6\\cfgs\\oem.ini');
    return false;
  }

  const wps = RT.findWpsExe();
  if (wps) ok(`WPS 主程序：${wps}`);
  else warn('未定位到 wps.exe（不影响安装，重启 WPS 请手动操作）');

  if (isAdmin()) ok('当前会话对 oem.ini 有写权限');
  else warn('当前会话无 oem.ini 写权限，第 4 步可能跳过（需以管理员身份重新运行）');

  return true;
}

function prepareConfig() {
  log('\n[2/6] 准备配置文件');
  if (fs.existsSync(CONFIG)) {
    ok('config.json 已存在，保留原有配置');
  } else {
    if (!fs.existsSync(CONFIG_EXAMPLE)) { bad('缺少 config.example.json'); return false; }
    fs.copyFileSync(CONFIG_EXAMPLE, CONFIG);
    ok('已从 config.example.json 生成 config.json');
  }

  const key = argVal('--key');
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); }
  catch (e) { bad('config.json 不是合法 JSON：' + e.message); return false; }

  if (key) {
    cfg.ai = cfg.ai || {};
    cfg.ai.enabled = true;
    cfg.ai.apiKey = key;
    cfg.ai.apiKeys = [key, ...(Array.isArray(cfg.ai.apiKeys) ? cfg.ai.apiKeys : []).filter((k) => k && k !== key)];
    fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
    ok('已写入 AI 主 Key（' + key.slice(0, 6) + '…）');
  }

  const keys = [cfg.ai && cfg.ai.apiKey, ...((cfg.ai && cfg.ai.apiKeys) || [])].filter(Boolean);
  const real = keys.filter((k) => /^sk-[A-Za-z0-9]{10,}$/.test(k) && !/REPLACE/i.test(k));
  if (real.length) ok(`AI 已配置（${real.length} 个可用 Key，模型 ${cfg.ai.model || '默认'}）`);
  else warn('AI 未配置（仍是占位 Key）。规则校对可用，AI 语义校对不可用。');
  if (!real.length) log('        配置方式：编辑 local-service\\config.json 的 ai.apiKey，或重跑安装带 --key=sk-xxx');

  return true;
}

function runNodeScript(rel, args, label) {
  const script = path.join(__dirname, rel);
  if (!fs.existsSync(script)) { warn(`缺少脚本 ${rel}，跳过 ${label}`); return false; }
  const r = spawnSync(process.execPath, [script].concat(args || []), {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
    env: process.env,
  });
  return r.status === 0;
}

function ping(timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/ping', timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve({ ok: true, info: JSON.parse(body) }); } catch (e) { resolve({ ok: true, info: null }); }
      });
    });
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    setTimeout(() => resolve({ ok: false }), timeoutMs || 1500);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function install() {
  log('================================================');
  log(' WPS 校对助手 - 部署安装');
  log('================================================');
  log(`部署目录：${ROOT}`);
  log(`版本：${readVersion()}`);

  if (!checkEnv()) { log('\n安装中止：环境检查未通过。'); return 2; }
  if (!prepareConfig()) { log('\n安装中止：配置文件准备失败。'); return 2; }

  log('\n[3/6] 注册加载项（jsplugins.xml）');
  const oemSkipped = has('--skip-oem');
  const r3 = spawnSync(process.execPath, [path.join(__dirname, 'install.js')], {
    cwd: ROOT, stdio: 'inherit', windowsHide: true, env: process.env,
  });
  if (r3.status === 0) ok('加载项节点已写入');
  else { bad('注册失败，请查看上方输出'); return 3; }

  log('\n[4/6] 配置 oem.ini（启用 jsapi）');
  if (oemSkipped) {
    warn('已按 --skip-oem 跳过。若功能区无「校对助手」，需以管理员身份重跑安装。');
  } else if (isAdmin()) {
    ok('已在第 3 步随 install.js 一并写入（本步仅校验）');
    const txt = (() => { try { return fs.readFileSync(RT.findOemIni().path, 'utf8'); } catch (e) { return ''; } })();
    if (/JsApiPlugin\s*=\s*true/i.test(txt) && /JSPluginsServer\s*=\s*http:\/\/127\.0\.0\.1:36666/i.test(txt)) {
      ok('oem.ini 关键项校验通过（JsApiPlugin / JSPluginsServer）');
    } else {
      warn('oem.ini 关键项未生效，请以管理员身份运行 deploy\\configure-oem.js');
    }
  } else {
    warn('无写权限，oem.ini 未配置。请右键「安装.cmd」→ 以管理员身份运行。');
  }

  log('\n[5/6] 注册开机自启并启动后台宿主');
  if (has('--no-autostart')) {
    warn('已按 --no-autostart 跳过自启注册，仅启动宿主');
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, [path.join(LS, 'host.js')], {
      cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    ok('宿主已在后台启动（无窗口）');
  } else {
    const okReg = runNodeScript('register-host.js', ['--now'], '自启注册');
    if (!okReg) warn('自启注册未完全成功（安全策略可能拦截），本次登录内宿主仍可用');
  }

  log('\n[6/6] 等待本地服务就绪');
  let ready = null;
  for (let i = 0; i < 20; i++) {
    ready = await ping(1000);
    if (ready.ok) break;
    await sleep(700);
  }
  if (ready.ok) {
    ok(`本地服务已就绪：http://127.0.0.1:${PORT}  版本 ${ready.info && ready.info.version}`);
  } else {
    bad('本地服务未就绪。请双击「查看后台状态.cmd」查看日志，或手动执行：');
    log(`        "${process.execPath}" local-service\\host.js`);
  }

  log('\n================================================');
  log(' 安装完成');
  log('================================================');
  log(' 后续步骤：');
  log('  1. 彻底退出 WPS（任务栏图标右键退出），再重新打开 Word 文档');
  log('  2. 功能区应出现「校对助手」选项卡；若无，见 README-部署.md 排障');
  log('  3. 日常无需任何操作：开机自动在后台运行，Word 打开即可用');
  log('  4. 查看运行状态：双击「查看后台状态.cmd」');
  log('  5. 卸载：双击「卸载.cmd」（加 --purge 可一并删除配置）');
  log('');
  return ready.ok ? 0 : 4;
}

function readVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch (e) { return 'unknown'; }
}

function killPort(port) {
  const r = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return false;
  const pids = new Set();
  for (const line of String(r.stdout).split(/\r?\n/)) {
    if (/LISTENING/i.test(line) && new RegExp(':' + port + '\\s').test(line)) {
      const p = parseInt(line.trim().split(/\s+/).pop(), 10);
      if (p) pids.add(p);
    }
  }
  for (const pid of pids) spawnSync('taskkill', ['/f', '/pid', String(pid)], { windowsHide: true });
  return pids.size > 0;
}

function killHost() {
  const lock = path.join(LS, 'host.lock');
  try {
    const pid = parseInt(fs.readFileSync(lock, 'utf8'), 10);
    if (pid) spawnSync('taskkill', ['/f', '/pid', String(pid)], { windowsHide: true });
  } catch (e) { /* 无锁文件 */ }
  try { fs.unlinkSync(lock); } catch (e) {}
}

function uninstall() {
  log('================================================');
  log(' WPS 校对助手 - 卸载');
  log('================================================');
  log(`部署目录：${ROOT}`);

  log('\n[1/4] 停止后台进程');
  killHost();
  const killed = killPort(PORT);
  ok(killed ? '本地服务已停止' : '本地服务未运行');

  log('\n[2/4] 移除加载项注册');
  const r2 = spawnSync(process.execPath, [path.join(__dirname, 'install.js'), '--remove'], {
    cwd: ROOT, stdio: 'inherit', windowsHide: true, env: process.env,
  });
  ok(r2.status === 0 ? 'jsplugins.xml 已清理' : '清理部分失败，见上方输出');

  log('\n[3/4] 注销开机自启');
  const r3 = spawnSync(process.execPath, [path.join(__dirname, 'register-host.js'), '--remove'], {
    cwd: ROOT, stdio: 'inherit', windowsHide: true, env: process.env,
  });
  ok(r3.status === 0 ? '自启项已注销' : '注销部分失败，见上方输出');

  log('\n[4/4] 清理本地状态');
  if (has('--purge')) {
    for (const f of ['config.json', 'ignored.json', 'service.log', 'host.log', 'register.log', 'autostart.txt']) {
      try { fs.unlinkSync(path.join(LS, f)); } catch (e) {}
    }
    ok('已删除配置与日志（--purge）');
  } else {
    warn('保留 config.json 与日志；需要彻底清除请加 --purge');
  }

  log('\n卸载完成。请重启 WPS 使改动生效。');
  log('（部署目录可直接删除；oem.ini 已回滚到安装前状态）');
  return 0;
}

(async () => {
  if (has('--dry-run')) {
    log('=== 环境自检（--dry-run，不做任何改动）===');
    const okAll = checkEnv();
    const node = RT.findNode();
    log(`\nNode 探测结果：${node.path || '未找到'}（来源：${node.source || '-'}）`);
    if (node.tried) log('已尝试：\n  ' + node.tried.join('\n  '));
    const oem = RT.findOemIni();
    log(`oem.ini：${oem.path || '未找到'}`);
    if (oem.tried) log('已尝试：\n  ' + oem.tried.join('\n  '));
    log(`配置文件：${fs.existsSync(CONFIG) ? '已存在' : '待生成'}`);
    log(`写权限：${isAdmin() ? '有' : '无（需管理员）'}`);
    log(`\n结论：${okAll ? '环境满足，可直接安装' : '环境不满足，请按上方提示处理'}`);
    process.exit(okAll ? 0 : 2);
  }
  if (has('--uninstall')) process.exit(uninstall());
  const code = await install();
  process.exit(code);
})();
