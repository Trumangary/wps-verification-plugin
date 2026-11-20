'use strict';
/**
 * vbs.test.cjs —— 自启脚本生成器回归测试
 *
 * 背景：v1.5.3 及以前 buildVbs() 在路径后多写了一个引号（四个应为三个），
 * 生成的 VBS 报「未结束的字符串常量（800A0409）」，每次开机弹窗且宿主无法启动。
 * 本测试锁死该缺陷：引号必须成对、必须静默错误、必须隐藏窗口。
 */

const assert = require('assert');
const { buildVbs } = require('../deploy/register-host');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

const vbs = buildVbs();
const lines = vbs.split('\r\n');

console.log('vbs.test');

check('使用 CRLF 换行', () => {
  assert.ok(vbs.includes('\r\n'), 'no CRLF');
  assert.ok(!/[^\r]\n/.test(vbs), 'found bare LF');
});

check('首行含 On Error Resume Next（任何异常不弹窗）', () => {
  assert.ok(lines.some((l) => /^\s*On Error Resume Next\s*$/i.test(l)), 'missing On Error Resume Next');
});

check('每行引号数量为偶数（VB 字符串闭合）', () => {
  lines.forEach((l, i) => {
    const q = (l.match(/"/g) || []).length;
    assert.strictEqual(q % 2, 0, `line ${i + 1} has odd quote count: ${q}`);
  });
});

check('Run 行以 0,False 结尾（隐藏窗口、不等待）', () => {
  const run = lines.find((l) => /\.Run\s/.test(l));
  assert.ok(run, 'no Run statement');
  assert.ok(/,\s*0\s*,\s*False\s*$/.test(run.trim()), 'tail is not ", 0, False": ' + run.slice(-30));
});

check('Run 行为 """exe"" ""script""" 形态（三引号开头/结尾）', () => {
  const run = lines.find((l) => /\.Run\s/.test(l));
  const m = run.match(/\.Run\s+("""[\s\S]*?""")\s*,/);
  assert.ok(m, 'argument literal not in expected shape');
  const literal = m[1];
  // 去掉外层可执行部分，反解出实际命令行
  const inner = literal.slice(1, -1).replace(/""/g, '"');
  assert.strictEqual((inner.match(/"/g) || []).length, 4, 'expected 4 inner quotes: ' + inner);
});

check('实际命令行为 "node" "host.js" 两段', () => {
  const run = lines.find((l) => /\.Run\s/.test(l));
  const m = run.match(/\.Run\s+("""[\s\S]*?""")\s*,/);
  const cmd = m[1].slice(1, -1).replace(/""/g, '"');
  const parts = cmd.match(/"([^"]+)"/g) || [];
  assert.strictEqual(parts.length, 2, 'expected 2 quoted args, got ' + parts.length);
  assert.ok(/node\.exe$/i.test(parts[0].replace(/"/g, '')), 'first arg not node.exe: ' + parts[0]);
  assert.ok(/host\.js$/i.test(parts[1].replace(/"/g, '')), 'second arg not host.js: ' + parts[1]);
});

check('路径含中文时不写入非 ASCII 字符（VBS 用 ASCII 编码保存）', () => {
  // eslint-disable-next-line no-control-regex
  assert.ok(/^[\x00-\x7F]*$/.test(vbs), 'non-ASCII content in VBS');
});

console.log(`\n# pass ${pass}\n# fail ${fail}`);
process.exit(fail ? 1 : 0);
