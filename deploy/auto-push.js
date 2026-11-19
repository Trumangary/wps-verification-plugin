'use strict';
/** 由 .git/hooks/post-commit 调用：带 [auto-sync] 标记的提交自动推送到远端 */
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const now = new Date().toISOString();
try {
  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  execFileSync('git', ['push', '-u', 'origin', branch], { cwd: root, stdio: 'inherit' });
  console.log('[' + now + '] PUSH OK (' + branch + ')');
} catch (e) {
  console.error('[' + now + '] PUSH FAILED: ' + e.message);
  process.exitCode = 1;
}
