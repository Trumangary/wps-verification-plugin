'use strict';
/** 格式规范检查模块测试（Node 内存文档桩） */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'addon', 'public', 'js', 'format-check.js'), 'utf8');

function para(o) {
  return {
    Range: {
      Text: o.text || '',
      Start: o.start || 0,
      End: o.end || (o.text || '').length,
      Font: { NameFarEast: o.font || '', Name: o.font || '', Size: o.size || 0 },
    },
    Alignment: o.align === undefined ? -1 : o.align,
    LineSpacingRule: o.lineRule === undefined ? -1 : o.lineRule,
    LineSpacing: o.lineSpacing || 0,
    FirstLineIndent: o.indent || 0,
  };
}

function makeDoc(paras, footerText, linesPage) {
  return {
    Paragraphs: { Count: paras.length, Item: (i) => paras[i - 1] },
    Sections: {
      Count: 1,
      Item: () => ({ Footers: { Count: 1, Item: () => ({ Range: { Text: footerText || '' } }) } }),
    },
    PageSetup: { LinesPage: linesPage === undefined ? 0 : linesPage },
  };
}

const sandbox = { window: {}, console: { log: () => {}, warn: () => {} } };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(SRC, sandbox);
const check = sandbox.checkDocumentFormat;
assert.strictEqual(typeof check, 'function');

console.log('PASS 1: 模块导出 checkDocumentFormat');

// 场景1：完全合规文档
let paras = [
  para({ text: '关于召开政府常务会议的通知\r', font: '方正小标宋简体', size: 22, align: 1, lineRule: 4, lineSpacing: 32 }),
  para({ text: '\r', font: '仿宋', size: 16, align: 3, lineRule: 1 }),
  para({ text: '各有关单位：\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '一、总体要求\r', font: '黑体', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '（一）加强领导\r', font: '楷体', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '1、明确任务\r', font: '楷体', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '武强县人民政府\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '2026年11月19日\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
];
let issues = check(makeDoc(paras, '- 1 -', 30)); // 每页行数设为30，验证已取消该检查
assert.strictEqual(issues.length, 0, '合规文档不应有问题，实际：' + issues.map(x => x.code).join(','));
assert.ok(!issues.some(x => x.code === 'FMT_LINES_PER_PAGE'), '每页行数检查应已取消');
console.log('PASS 2: 合规文档零告警（每页30行也不报，22行检查已取消）');

// 场景2：标题字体字号对齐行距错误 + 缺空行
paras = [
  para({ text: '关于召开政府常务会议的通知\r', font: '宋体', size: 16, align: 0, lineRule: 1, lineSpacing: 0 }),
  para({ text: '各有关单位：\r', font: '宋体', size: 14, lineRule: 0 }),
  para({ text: '武强县人民政府\r', font: '宋体', size: 14, lineRule: 0 }),
  para({ text: '2026年11月19日\r', font: '宋体', size: 14, lineRule: 0 }),
];
issues = check(makeDoc(paras, '', 0));
const codes = issues.map(x => x.code);
for (const c of ['FMT_TITLE_FONT', 'FMT_TITLE_SIZE', 'FMT_TITLE_ALIGN', 'FMT_TITLE_SPACING', 'FMT_TITLE_BLANK_LINE',
                 'FMT_BODY_FONT', 'FMT_BODY_SIZE', 'FMT_BODY_SPACING', 'FMT_PAGE_NUMBER']) {
  assert.ok(codes.includes(c), '缺少检查项 ' + c);
}
console.log('PASS 3: 标题/正文/页码错误均能检出（共 ' + codes.length + ' 项）');

// 场景3：层级标题字体错误
paras = [
  para({ text: '通知\r', font: '方正小标宋', size: 22, align: 1, lineRule: 4, lineSpacing: 32 }),
  para({ text: '\r', font: '仿宋', size: 16 }),
  para({ text: '正文内容\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '一、任务\r', font: '仿宋', size: 16, lineRule: 1 }),
  para({ text: '（一）子任务\r', font: '黑体', size: 16, lineRule: 1 }),
  para({ text: '武强县人民政府\r', font: '仿宋', size: 16, lineRule: 1 }),
  para({ text: '2026年11月19日\r', font: '仿宋', size: 16, lineRule: 1 }),
];
issues = check(makeDoc(paras, '-1-', 22));
const c3 = issues.map(x => x.code);
assert.ok(c3.includes('FMT_H1_FONT'), '一级标题字体错误未检出');
assert.ok(c3.includes('FMT_H2_FONT'), '二级标题字体错误未检出');
console.log('PASS 4: 一级/二级标题字体检查正常');

// 场景4：附件格式
paras = [
  para({ text: '通知\r', font: '方正小标宋', size: 22, align: 1, lineRule: 4, lineSpacing: 32 }),
  para({ text: '\r', font: '仿宋', size: 16 }),
  para({ text: '附件：1.工作方案\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
  para({ text: '武强县人民政府\r', font: '仿宋', size: 16, lineRule: 1 }),
  para({ text: '2026年11月19日\r', font: '仿宋', size: 16, lineRule: 1 }),
  para({ text: '附件1\r', font: '宋体', size: 14, indent: 200 }),
];
issues = check(makeDoc(paras, '-1-', 22));
const c4 = issues.map(x => x.code);
assert.ok(c4.includes('FMT_ATTACH_FONT'), '附件字体错误未检出');
assert.ok(c4.includes('FMT_ATTACH_SIZE'), '附件字号错误未检出');
assert.ok(c4.includes('FMT_ATTACH_INDENT'), '附件顶格检查未检出');
console.log('PASS 5: 附件字体/字号/顶格检查正常');

// 场景5：落款缺失
paras = [
  para({ text: '通知\r', font: '方正小标宋', size: 22, align: 1, lineRule: 4, lineSpacing: 32 }),
  para({ text: '\r', font: '仿宋', size: 16 }),
  para({ text: '正文内容\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
];
issues = check(makeDoc(paras, '-1-', 22));
const c5 = issues.map(x => x.code);
assert.ok(c5.includes('FMT_SIGNATURE'), '落款缺失未检出');
console.log('PASS 6: 落款缺失检查正常');

// 场景6：正文固定行距边界 —— 28/32 合规，27/33 及非固定行距报错；每页行数不影响
function bodyOnly(lineRule, lineSpacing, linesPage) {
  return [
    para({ text: '通知\r', font: '方正小标宋', size: 22, align: 1, lineRule: 4, lineSpacing: 32 }),
    para({ text: '\r', font: '仿宋', size: 16 }),
    para({ text: '正文内容\r', font: '仿宋', size: 16, lineRule, lineSpacing }),
    para({ text: '武强县人民政府\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
    para({ text: '2026年11月19日\r', font: '仿宋', size: 16, lineRule: 4, lineSpacing: 30 }),
  ];
}
function hasBodySpacing(rule, spacing, lp) {
  return check(makeDoc(bodyOnly(rule, spacing), '-1-', lp)).some(x => x.code === 'FMT_BODY_SPACING');
}
assert.strictEqual(hasBodySpacing(4, 28, 22), false, '固定行距28应合规');
assert.strictEqual(hasBodySpacing(4, 32, 30), false, '固定行距32应合规');
assert.strictEqual(hasBodySpacing(4, 27, 22), true, '固定行距27应报错');
assert.strictEqual(hasBodySpacing(4, 33, 22), true, '固定行距33应报错');
assert.strictEqual(hasBodySpacing(1, 30, 22), true, '1.5倍行距应报错（须固定值）');
console.log('PASS 7: 正文固定行距28-32合规，越界/非固定值报错；每页行数不影响');

console.log('\n全部 7 项格式检查断言通过。');
