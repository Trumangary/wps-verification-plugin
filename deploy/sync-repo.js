'use strict';
/**
 * sync-repo.js —— 版本同步入口
 * 流程：脱敏检查 → 安装提交后自动推送 hook → git add → commit
 * 用法：
 *   node deploy/sync-repo.js          检查并同步（提交后由 hook 自动推送）
 *   node deploy/sync-repo.js --check  仅执行脱敏检查，不改动仓库
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
process.chdir(root);

function git(args, opts) {
  opts = opts || {};
  return execFileSync('git', args, {
    cwd: root,
    encoding: opts.raw ? undefined : 'utf8',
    stdio: opts.stdio || 'pipe',
  });
}

/** 扫描所有将被提交的文件，发现敏感信息即中止 */
function sensitiveScan() {
  const out = git(['ls-files', '--cached', '--others', '--exclude-standard']);
  const files = out.split(/\r?\n/).filter(Boolean);
  const patterns = [
    ['真实 API 密钥', /sk-[A-Za-z0-9]{32,}/],
    ['本机用户目录', /[Uu]sers[\\/]+10616/],
    ['微信文件路径', /xwechat_files|wxid_/i],
    ['WPS 账户或序列号', /1007904310|TJ3GN[0-9A-Z]+/i],
    ['具体公文文件名', /给市里报经济运行汇报/],
  ];
  const bad = [];
  for (const f of files) {
    // 同步脚本自身含检测特征字符串，不属于敏感数据
    if (f.replace(/\\/g, '/') === 'deploy/sync-repo.js') continue;
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) continue;
    let text;
    try { text = fs.readFileSync(f).toString('utf8'); } catch (e) { continue; }
    for (const item of patterns) {
      if (item[1].test(text)) bad.push(f + ' — ' + item[0]);
    }
  }
  return bad;
}

/** 安装 git hook：提交信息含 [auto-sync] 时自动推送 */
function ensureHook() {
  const hookDir = path.join(root, '.git', 'hooks');
  if (!fs.existsSync(hookDir)) { console.warn('未找到 .git/hooks，跳过 hook 安装'); return; }
  const hookFile = path.join(hookDir, 'post-commit');
  const nodePath = process.execPath.replace(/\\/g, '/');
  const script = [
    '#!/bin/sh',
    'MSG=$(git log -1 --pretty=%B)',
    'case "$MSG" in',
    '  *"[auto-sync]"*) ;;',
    '  *) exit 0 ;;',
    'esac',
    '"' + nodePath + '" "$(git rev-parse --show-toplevel)/deploy/auto-push.js" >> "$(git rev-parse --git-dir)/auto-push.log" 2>&1',
    '',
  ].join('\n');
  if (!fs.existsSync(hookFile) || fs.readFileSync(hookFile, 'utf8') !== script) {
    fs.writeFileSync(hookFile, script);
    try { fs.chmodSync(hookFile, 0o755); } catch (e) {}
    console.log('已安装提交后自动推送 hook');
  }
}

const serverSrc = fs.readFileSync(path.join(root, 'local-service', 'server.js'), 'utf8');
const mm = serverSrc.match(/SERVICE_VERSION\s*=\s*['"]([^'"]+)['"]/);
const version = mm ? mm[1] : 'unknown';

const bad = sensitiveScan();
if (bad.length) {
  console.error('脱敏检查未通过，已中止同步：');
  bad.forEach(x => console.error('  - ' + x));
  process.exit(1);
}
console.log('脱敏检查通过：未检出密钥、本机路径、微信目录或账户信息');
if (process.argv.indexOf('--check') >= 0) process.exit(0);

ensureHook();
git(['add', '-A'], { stdio: 'inherit' });
const changes = git(['status', '--porcelain']).trim();
if (!changes) { console.log('无文件变更，跳过提交。'); process.exit(0); }
const date = new Date().toISOString().slice(0, 10);
const msg = 'chore: sync v' + version + ' ' + date + ' [auto-sync]';
git(['commit', '-m', msg], { stdio: 'inherit' });
console.log('已提交：' + msg);
console.log('提交后 hook 自动推送；推送日志位于 .git/auto-push.log');
