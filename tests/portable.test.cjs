'use strict';
/**
 * portable.test.cjs —— 部署包可移植性回归测试
 *
 * 锁死的缺陷：
 *  ① 入口脚本曾硬编码开发机 Node 路径（...\versions\22.22.2-6\node.exe），换机器必失败；
 *  ② 打包白名单若混入 config.json（含真实 API Key）或日志，会造成密钥外泄；
 *  ③ 部署说明与安装器参数不一致，部署人员按文档操作会失败。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

/** 批处理/VBS 是 GBK 编码，按字节匹配 ASCII 片段即可 */
function asciiIncludes(rel, needle) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  return buf.indexOf(Buffer.from(needle, 'latin1')) >= 0;
}

const ENTRIES = ['安装.cmd', '卸载.cmd', '静默启动.vbs', '查看后台状态.cmd'];

console.log('portable.test');

check('入口脚本全部存在', () => {
  for (const f of ENTRIES) assert.ok(fs.existsSync(path.join(ROOT, f)), 'missing ' + f);
});

check('入口脚本优先探测包内 runtime\\node.exe', () => {
  for (const f of ENTRIES) {
    assert.ok(asciiIncludes(f, 'runtime\\node.exe'), f + ' 未探测 runtime\\node.exe');
  }
});

check('入口脚本不再锁定开发机 Node 版本目录', () => {
  for (const f of ENTRIES) {
    assert.ok(!asciiIncludes(f, '22.22.2-6'), f + ' 仍硬编码 22.22.2-6');
  }
});

check('入口脚本均有 PATH 回退（where node）', () => {
  for (const f of ENTRIES) {
    if (f.endsWith('.vbs')) {
      assert.ok(asciiIncludes(f, 'where ') || asciiIncludes(f, 'FindOnPath'), f + ' 无 PATH 探测');
    } else {
      assert.ok(asciiIncludes(f, 'where node'), f + ' 无 where node 回退');
    }
  }
});

const rt = require('../deploy/runtime-path');
check('runtime-path 能定位可用 Node（且文件真实存在）', () => {
  const n = rt.findNode();
  assert.ok(n.path, '未找到 node，已尝试：' + (n.tried || []).join(' | '));
  assert.ok(fs.existsSync(n.path), '探测结果不存在：' + n.path);
});

check('runtime-path 的 oem.ini 探测结果与文件系统一致', () => {
  const o = rt.findOemIni();
  if (!o.path) return; // 本机未装 WPS 时跳过（不视为失败）
  assert.ok(fs.existsSync(o.path), '探测结果不存在：' + o.path);
  assert.ok(/oem\.ini$/i.test(o.path), '结果不是 oem.ini：' + o.path);
});

check('bootstrap 支持文档中声明的全部参数', () => {
  const src = fs.readFileSync(path.join(ROOT, 'deploy', 'bootstrap.js'), 'utf8');
  for (const flag of ['--dry-run', '--key=', '--skip-oem', '--no-autostart', '--uninstall', '--purge']) {
    assert.ok(src.includes(flag), 'bootstrap 缺少参数 ' + flag);
  }
});

check('打包白名单排除密钥与日志', () => {
  const src = fs.readFileSync(path.join(ROOT, 'deploy', 'package.js'), 'utf8');
  assert.ok(!/local-service\/config\.json/.test(src), '白名单含 config.json（会泄露密钥）');
  assert.ok(!/ignored\.json/.test(src), '白名单含 ignored.json');
  assert.ok(!/service\.log/.test(src), '白名单含日志');
  assert.ok(/local-service\/config\.example\.json/.test(src), '白名单缺 config.example.json');
});

check('打包清单覆盖部署必需文件', () => {
  const src = fs.readFileSync(path.join(ROOT, 'deploy', 'package.js'), 'utf8');
  for (const needle of ['安装.cmd', '卸载.cmd', '静默启动.vbs', '查看后台状态.cmd',
    'deploy/bootstrap.js', 'deploy/runtime-path.js', 'deploy/register-host.js',
    'local-service/server.js', 'local-service/host.js']) {
    assert.ok(src.includes(needle), '打包清单缺 ' + needle);
  }
});

check('部署手册存在且覆盖关键步骤', () => {
  const doc = path.join(ROOT, 'deploy', 'DEPLOY.md');
  assert.ok(fs.existsSync(doc), 'missing deploy/DEPLOY.md');
  const t = fs.readFileSync(doc, 'utf8');
  for (const needle of ['安装.cmd', 'oem.ini', 'config.json', '卸载', '查看后台状态.cmd']) {
    assert.ok(t.includes(needle), 'DEPLOY.md 缺 ' + needle);
  }
});

console.log(`\n# pass ${pass}\n# fail ${fail}`);
process.exit(fail ? 1 : 0);
