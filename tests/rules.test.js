'use strict';
const test = require('node:test');
const assert = require('node:assert');
const rules = require('../local-service/rules');
process.env.WPS_PROOFREADER_NOLOG = '1'; // 测试不写 service.log
const { textToParsed, handleCheck } = require('../local-service/server');

function codes(text) { return rules.check(text).map(x => x.code); }

test('半角逗号出现在中文后 → HALF_WIDTH_PUNCT', () => {
  const r = rules.check('预计当月增长6.5%,累计增速9.5%');
  assert.ok(r.some(x => x.code === 'HALF_WIDTH_PUNCT' && x.suggestion === '，'));
});

test('重复标点 → REPEATED_PUNCT', () => {
  assert.ok(codes('项目完成。。下一步').includes('REPEATED_PUNCT'));
});

test('成对引号缺失 → UNBALANCED_PAIR', () => {
  const r = rules.check('他说“这是测试');
  assert.ok(r.some(x => x.code === 'UNBALANCED_PAIR'));
  assert.equal(rules.check('他说“这是测试”').filter(x => x.code === 'UNBALANCED_PAIR').length, 0);
});

test('汉字间多余空格 → EXTRA_SPACE_CJK，位置正确', () => {
  const text = '我县 将 持续落实';
  const r = rules.check(text);
  const e = r.find(x => x.code === 'EXTRA_SPACE_CJK');
  assert.ok(e);
  assert.equal(text.slice(e.start, e.end), ' ');
});

test('增长-12.3% → NEGATIVE_GROWTH 建议下降', () => {
  const r = rules.check('一般公共预算收入同比增长-14.16%');
  const e = r.find(x => x.code === 'NEGATIVE_GROWTH');
  assert.ok(e);
  assert.equal(e.suggestion, '下降14.16%');
});

test('截止+数字 → COMMON_TYPO 建议截至', () => {
  const r = rules.check('截止11月底总营收');
  assert.ok(r.some(x => x.code === 'COMMON_TYPO' && x.suggestion === '截至'));
  // 截止作为「报名截止」不应报
  assert.equal(rules.check('报名截止').filter(x => x.code === 'COMMON_TYPO').length, 0);
});

test('1-10月份 → DASH_RANGE', () => {
  const r = rules.check('1-10月份固定资产投资');
  assert.ok(r.some(x => x.code === 'DASH_RANGE' && x.suggestion.includes('—')));
});

test('重复词 → REPEATED_WORD', () => {
  assert.ok(codes('下一步我们我们持续做好').includes('REPEATED_WORD'));
});

test('位置与原文切片一致', () => {
  const text = '增长-14.16%，截止11月底。';
  for (const it of rules.check(text)) {
    assert.equal(typeof it.start, 'number');
    assert.ok(it.start >= 0 && it.end <= text.length);
  }
});

test('handleCheck 附带段落上下文', async () => {
  const parsed = textToParsed('第一段有错误,在这里。\n第二段正常。');
  const issues = await handleCheck(parsed);
  const e = issues.find(x => x.code === 'HALF_WIDTH_PUNCT');
  assert.ok(e);
  assert.equal(e.paraIndex, 0);
  assert.ok(e.context.includes('第一段'));
});
