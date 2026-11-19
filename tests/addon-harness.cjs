'use strict';
/**
 * addon-harness.cjs —— Node 内存 jsapi 桩，执行真实 main.js 并断言核心行为。
 * 因为本机 Edge headless 截图/DOM 被沙箱阻断，改用此 harness 验证前端逻辑。
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'addon', 'public', 'js', 'main.js'), 'utf8');
const FORMAT_SRC = fs.readFileSync(path.join(__dirname, '..', 'addon', 'public', 'js', 'format-check.js'), 'utf8');
const RIBBON = fs.readFileSync(path.join(__dirname, '..', 'addon', 'public', 'ribbon.xml'), 'utf8');

// ---- 构造 WPS jsapi 桩 ----
const highlights = [];
let selectionHandler = null;

const mockRange = (start, end) => ({
  start, end, text: null,
  get Text() { return this.text === null ? `__RANGE_${start}_${end}__` : this.text; },
  set Text(v) { this.text = v; },
  get HighlightColorIndex() { return (highlights.find(h => h.start === start && h.end === end) || {}).color; },
  set HighlightColorIndex(v) {
    if (v === 0) {
      for (let i = highlights.length - 1; i >= 0; i--) {
        if (highlights[i].start >= start && highlights[i].end <= end) highlights.splice(i, 1);
      }
    } else {
      highlights.push({ start, end, color: v });
    }
  },
  SetRange(s, e) { this.start = s; this.end = e; },
  Select() { this.selected = true; },
});

const DOC_TEXT = '截止11月底,收入增长-14.16%。';
const mockDoc = {
  Content: (() => {
    // Content 用独立桩，其高亮赋值不记入 highlights（避免 clearMarks 干扰计数）
    return {
      start: 0, end: DOC_TEXT.length, End: DOC_TEXT.length, Text: DOC_TEXT,
      HighlightColorIndex: 0,
    };
  })(),
  // 按文档真实内容返回片段，让漂移校验通过
  Range(s, e) { const r = mockRange(s, e); r.text = DOC_TEXT.slice(s, e); return r; },
};

const wpsStub = {
  Application: {
    ActiveDocument: mockDoc,
    DisplayScreenTips: false,
    set WindowSelectionChange(fn) { selectionHandler = fn; },
    get WindowSelectionChange() { return selectionHandler; },
  },
  CreateTaskPane(url) {
    return { url, Visible: true, Width: 0,
      Document: { parentWindow: { postMessage: (...a) => posted.push(a) } } };
  },
};

const posted = [];
let alertMsg = '', confirmResult = true;
// XHR 桩：覆盖 XHR GET/POST，验证前端不再依赖 fetch/AbortController
function makeXHR() {
  const x = {
    readyState: 0, status: 0, responseText: '', timeout: 0,
    onreadystatechange: null, onerror: null, ontimeout: null,
    open(method, url) { this._method = method; this._url = url; },
    setRequestHeader() {},
    send(body) {
      const url = this._url || '';
      let obj = null;
      if (url.indexOf('/ping') >= 0) obj = { ok: true };
      else if (url.indexOf('/api/config') >= 0) obj = { ok: true, config: { port: 36666, aiEnabled: false, aiModel: 'Qwen/Qwen3-8B' } };
      else if (url.indexOf('/api/check-text') >= 0) {
        const parsed = JSON.parse(body);
        assert.strictEqual(parsed.text, mockDoc.Content.Text);
        obj = { ok: true, count: 2, issues: [
          { start: 0, end: 2, severity: 'warning', code: 'COMMON_TYPO', message: '截止应改截至', suggestion: '截至', original: '截止' },
          { start: 6, end: 7, severity: 'error', code: 'HALF_WIDTH_PUNCT', message: '半角逗号', suggestion: '，', original: ',' },
        ] };
      } else if (url.indexOf('/api/ai') >= 0) obj = { ok: true, enabled: true, suggestions: [], note: 'OK' };
      else if (url.indexOf('/api/set-result') >= 0) obj = { ok: true, seq: 1 };
      else if (url.indexOf('/api/command') >= 0) obj = { ok: true, commands: [] };
      else if (url.indexOf('/api/ai/status') >= 0) obj = { ok: true, progress: { active: false, percent: 100, note: '完成' } };
      else if (url.indexOf('/api/ignored') >= 0) obj = { ok: true, count: 0, items: [] };
      else obj = { ok: false };
      this.status = 200;
      this.responseText = JSON.stringify(obj);
      this.readyState = 4;
      if (this.onreadystatechange) this.onreadystatechange();
    },
  };
  return x;
}

const sandbox = {
  wps: wpsStub,
  window: {},
  console: { log: () => {}, warn: () => {} },
  XMLHttpRequest: makeXHR,
  alert: (m) => { alertMsg = m; },
  confirm: () => confirmResult,
  setTimeout: (fn) => { fn(); return 0; },
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
  document: { querySelectorAll: () => [] },
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(FORMAT_SRC, sandbox);
vm.runInContext(MAIN, sandbox);

// ---- 断言 ----
(async () => {
  // 1. 全局回调已导出
  for (const fn of ['GetImage', 'OnCheckAll', 'OnCheckAI', 'OnCheckFormat', 'OnClearMarks', 'OnTogglePane', 'OnAbout']) {
    assert.strictEqual(typeof sandbox[fn], 'function', `缺少 ${fn}`);
  }
  console.log('PASS 1: ribbon 回调全部导出');

  // 1b. 按钮图标：ribbon.xml 必须用 getImage（WPS 2019 不认 image 属性）；
  //     GetImage 必须返回**相对路径**（绝对 URL 会被 WPS 拼成非法地址 → 「?」占位）
  assert.ok(!/\bimage\s*=/.test(RIBBON), 'ribbon.xml 仍在用 WPS 不识别的 image 属性');
  const btnIds = ['btnCheckAll', 'btnCheckAI', 'btnCheckFormat', 'btnClearMarks', 'btnPane', 'btnAbout'];
  for (const id of btnIds) {
    assert.ok(RIBBON.indexOf('id="' + id + '"') >= 0, 'ribbon.xml 缺少按钮 ' + id);
    const url = sandbox.GetImage({ Id: id });
    assert.ok(/^icons\/[a-z]+\.png$/.test(url), id + ' 图标取值必须为相对路径 icons/x.png，实际: ' + url);
    assert.ok(!/^(https?|file|data):/i.test(url), id + ' 不得返回绝对 URL / file URI / data URI');
    assert.ok(url.indexOf('?') < 0, id + ' 图标路径不应带查询串');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'addon', 'public', url)), id + ' 图标文件不存在: ' + url);
  }
  // 每个按钮图标文件名互不相同（各有专属图标）
  const iconUrls = btnIds.map(id => sandbox.GetImage({ Id: id }));
  assert.strictEqual(new Set(iconUrls).size, btnIds.length, '存在按钮复用同一图标');
  assert.strictEqual(sandbox.GetImage({ Id: 'unknown' }), '', '未知按钮应返回空串');
  console.log('PASS 1b: 6 个按钮各有专属图标，ribbon 使用 getImage 回调');

  // 1c. 清除按钮名称为「清除校对标记」（v1.4.2 更名，防回归）
  assert.ok(/id="btnClearMarks"[\s\S]{0,240}?label="清除校对标记"/.test(RIBBON), '清除按钮名称未改为「清除校对标记」');
  assert.ok(!/label="清除高亮"/.test(RIBBON), 'ribbon.xml 仍残留旧按钮名「清除高亮」');
  console.log('PASS 1c: 清除按钮名称为「清除校对标记」');

  // 1e. 六按钮统一并列格局（v1.4.5）：全部 size="large"，无分隔线
  for (const id of btnIds) {
    const re = new RegExp('id="' + id + '"[\\s\\S]{0,200}?size="(\\w+)"');
    const m = RIBBON.match(re);
    assert.ok(m && m[1] === 'large', id + ' 按钮 size 应为 large，实际: ' + (m ? m[1] : '未声明'));
  }
  assert.ok(!/<separator/.test(RIBBON), 'ribbon.xml 仍残留分隔线，破坏统一并列格局');
  console.log('PASS 1e: 六按钮统一 large 并列格局，无分隔线');

  // 1d. 6 个图标文件均为有效 PNG 且为 32×32（v1.4.3 设计稿导入）
  for (const name of ['check', 'ai', 'format', 'clear', 'pane', 'about']) {
    const p = path.join(__dirname, '..', 'addon', 'public', 'icons', name + '.png');
    const buf = fs.readFileSync(p);
    assert.strictEqual(buf.slice(1, 4).toString('ascii'), 'PNG', name + '.png 不是有效 PNG');
    assert.strictEqual(buf.readUInt32BE(16), 32, name + '.png 宽度不是 32');
    assert.strictEqual(buf.readUInt32BE(20), 32, name + '.png 高度不是 32');
  }
  console.log('PASS 1d: 6 个图标均为 32×32 有效 PNG');

  // 2. 事件监听已注册
  assert.strictEqual(typeof selectionHandler, 'function', 'WindowSelectionChange 未注册');
  console.log('PASS 2: 选区变化监听已注册');

  // 2b. ribbon 回调不得声明为 async（WPS 2019 arguments error 防护，静态检查源码）
  for (const fn of ['OnCheckAll', 'OnCheckAI', 'OnCheckFormat', 'OnAbout', 'OnClearMarks', 'OnTogglePane']) {
    const re = new RegExp('async\\s+function\\s+' + fn + '\\b');
    assert.ok(!re.test(MAIN), `${fn} 被声明为 async，会触发 WPS arguments error`);
  }
  console.log('PASS 2b: ribbon 回调均为同步、非 async');

  // 2c. 回调不得直接调用异步实现（必须经 setTimeout 派移出调用栈）
  const cbBodies = ['OnCheckAll', 'OnCheckAI', 'OnCheckFormat', 'OnAbout', 'OnTogglePane', 'OnClearMarks']
    .map(fn => { const m = MAIN.match(new RegExp('function\\s+' + fn + '\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\}')); return m ? m[1] : ''; });
  assert.ok(cbBodies.every(b => b.indexOf('dispatchAsync') >= 0), '回调未通过 dispatchAsync 派发');
  assert.ok(!/fetch\s*\(|AbortController/.test(MAIN), 'main.js 仍在使用 fetch/AbortController');
  console.log('PASS 2c: 回调经 dispatchAsync 派发，且不再使用 fetch/AbortController');

  // 2d. WPS 2019 ribbon 硬约束：onAction 必须接收 control 且同步 return true
  for (const fn of ['OnCheckAll', 'OnCheckAI', 'OnCheckFormat', 'OnClearMarks', 'OnTogglePane', 'OnAbout']) {
    const re = new RegExp('function\\s+' + fn + '\\s*\\(\\s*control\\s*\\)[\\s\\S]*?\\n\\}');
    const m = MAIN.match(re);
    assert.ok(m, `${fn} 未接收 control 参数`);
    assert.ok(/return\s+true\s*;/.test(m[0]), `${fn} 缺少同步 return true（WPS 会弹 arguments error）`);
  }
  console.log('PASS 2d: 全部 onAction 回调接收 control 且同步 return true');

  // 3. 执行全文校对（回调为同步壳，await 内部异步实现）
  assert.strictEqual(typeof sandbox.__async.checkAllAsync, 'function', '缺少内部异步实现');
  await sandbox.__async.checkAllAsync();
  assert.ok(alertMsg.includes('检出 2 处'), '校对结果提示异常: ' + alertMsg);
  console.log('PASS 3: 全文校对流程完成 -', alertMsg.split('\n')[0]);

  // 4. 高亮已生成（不写批注）
  assert.strictEqual(highlights.length, 2, '高亮数应为 2，实际 ' + highlights.length);
  assert.strictEqual(highlights[1].color, 6, 'error 应为红色 wdRed=6');
  assert.strictEqual(highlights[0].color, 7, 'warning 应为黄色 wdYellow=7');
  console.log('PASS 4: 高亮 2 处（红1/黄1）、无批注');

  // 5. 结果已推送任务窗格
  const resultPost = posted.find(p => p[0] && p[0].type === 'PROOFREAD_RESULT');
  assert.ok(resultPost, '未推送结果到任务窗格');
  assert.strictEqual(resultPost[0].payload.issues.length, 2);
  console.log('PASS 5: 结果已推送任务窗格');

  // 6. 选区联动：点击高亮处触发 FOCUS_ISSUE
  // 模拟 cachedIssues 已缓存，选区落在第 2 条
  selectionHandler({ Range: { Start: 6 } });
  const focusPost = posted.find(p => p[0] && p[0].type === 'FOCUS_ISSUE');
  assert.ok(focusPost, '选区联动未触发 FOCUS_ISSUE');
  console.log('PASS 6: 选区联动定位正常');

  // 7. 清除校对标记（同时验证同步 return true）
  assert.strictEqual(sandbox.OnClearMarks({ Id: 'btnClearMarks' }), true, 'OnClearMarks 未返回 true');
  assert.ok(alertMsg.includes('已清除'), '清除提示异常');
  console.log('PASS 7: 清除校对标记正常 -', alertMsg.split('\n')[0]);

  // 8. 格式规范检查回调
  assert.strictEqual(sandbox.OnCheckFormat({ Id: 'btnCheckFormat' }), true, 'OnCheckFormat 未返回 true');
  assert.ok(alertMsg.includes('格式规范检查完成'), '格式检查提示异常: ' + alertMsg);
  console.log('PASS 8: 格式规范检查回调正常');

  // 9. 批注功能已移除：源码不得出现任何 WPS 批注 API 或批注常量
  assert.ok(!/Comments\.(Add|Item)|d\.Comments|\.ShowTip|MARK_PREFIX|isProofreadComment|removeCommentsInRange/.test(MAIN), 'main.js 仍残留批注 API');
  assert.ok(!('OnCheckHighlight' in sandbox), '不应再导出 OnCheckHighlight');
  assert.ok(!sandbox.__async.checkHighlightAsync, '不应再导出 checkHighlightAsync');
  console.log('PASS 9: 批注功能已彻底移除（无批注 API、无仅高亮按钮）');

  // 10. 面板点选自动改正：applyFixes 按索引执行替换
  await sandbox.__async.checkAllAsync();
  const fixRes = sandbox.__async.applyFixes([0]);
  assert.strictEqual(fixRes.ok, 1, '应成功改正 1 处，实际 ' + JSON.stringify(fixRes));
  assert.strictEqual(fixRes.done.length, 1, 'done 应有 1 项');
  assert.strictEqual(Number(fixRes.done[0]), 0, 'done[0] 应为索引 0');
  console.log('PASS 10: 点选自动改正成功 ' + fixRes.ok + ' 处');

  // 11. 命令处理：handleFixCommand 执行后刷新面板、移除已改正项
  await sandbox.__async.checkAllAsync();
  sandbox.__async.handleFixCommand({ action: 'fix', indices: [1] });
  const lastPost = posted.filter(p => p[0] && p[0].type === 'PROOFREAD_RESULT').pop();
  assert.ok(lastPost && lastPost[0].payload.stats && lastPost[0].payload.stats.fixed, '改正后应推送 fixed 标记');
  console.log('PASS 11: 修正命令处理后结果面板已刷新');

  // 12. 忽略命令：清除高亮、保留原文、从列表移除、标记 ignored
  await sandbox.__async.checkAllAsync();
  const beforeText = mockDoc.Content.Text;
  const beforeHl = highlights.length;
  sandbox.__async.handleIgnoreCommand({ action: 'ignore', indices: [0] });
  assert.strictEqual(mockDoc.Content.Text, beforeText, '忽略不应修改原文');
  assert.ok(highlights.length < beforeHl, '忽略应清除对应高亮');
  const ignorePost = posted.filter(p => p[0] && p[0].type === 'PROOFREAD_RESULT').pop();
  assert.ok(ignorePost && ignorePost[0].payload.stats && ignorePost[0].payload.stats.ignored, '忽略后应推送 ignored 标记');
  assert.strictEqual(ignorePost[0].payload.issues.length, 1, '忽略后剩余 1 项');
  console.log('PASS 12: 忽略命令 — 原文不变、标记清除、列表移除');

  // 13. 格式类自动调整：applyFixes 对带 fix 的格式问题执行属性修改（v1.4.7）
  const fmtLog = [];
  function fmtPara(text, fontName, size, align, lineRule, lineSpacing, indent, start) {
    const font = { NameFarEast: fontName, Name: fontName, NameAscii: fontName, Size: size };
    return {
      Range: {
        Text: text, Start: start, End: start + text.length, Font: font,
        InsertParagraphBefore() { fmtLog.push('insertParaBefore'); },
      },
      Alignment: align,
      LineSpacingRule: lineRule,
      LineSpacing: lineSpacing,
      FirstLineIndent: indent,
    };
  }
  const fmtParas = [
    fmtPara('某某市经济运行汇报', '宋体', 14, 0, 0, 0, 0, 0),      // 标题：字体/字号/对齐/行距错
    fmtPara('正文内容示例。', '黑体', 14, 0, 1, 12, 0, 20),        // 正文：字体/字号/行距错
    fmtPara('一、总体情况', '楷体', 14, 0, 0, 0, 0, 40),           // 一级标题：字体/字号错
  ];
  mockDoc.Paragraphs = { Count: fmtParas.length, Item: (i) => fmtParas[i - 1] };
  mockDoc.PageSetup = { TopMargin: 50, BottomMargin: 50, LeftMargin: 50, RightMargin: 50 };
  const footerRange = {
    _text: '（空）', Start: 0, End: 3,
    ParagraphFormat: { Alignment: -1 },
    Fields: { Add(r, t) { footerRange.fieldType = t; } },
  };
  Object.defineProperty(footerRange, 'Text', {
    get() { return this._text; },
    set(v) { this._text = String(v); this.Start = 0; this.End = this._text.length; },
  });
  mockDoc.Sections = { Count: 1, Item: () => ({ Footers: { Count: 1, Item: () => ({ Range: footerRange }) } }) };
  assert.strictEqual(sandbox.OnCheckFormat({ Id: 'btnCheckFormat' }), true);
  const fmtPost = posted.filter(p => p[0] && p[0].type === 'PROOFREAD_RESULT').pop();
  const fmtIssues = fmtPost[0].payload.issues;
  assert.strictEqual(fmtIssues.length, 16, '格式问题应为 16 项，实际 ' + fmtIssues.length);
  for (const it of fmtIssues) {
    if (it.code === 'FMT_SIGNATURE' || it.code === 'FMT_DATE') {
      assert.strictEqual(it.fix, null, it.code + ' 不应提供自动调整');
    } else {
      assert.ok(it.fix && it.fix.kind, it.code + ' 缺少 fix 描述符');
    }
  }
  const res13 = sandbox.__async.applyFixes(fmtIssues.map((_, i) => i));
  assert.strictEqual(res13.ok, 15, '应自动调整 15 项，实际 ' + JSON.stringify(res13));
  assert.strictEqual(res13.fail, 1, '落款类应为唯一手动项');
  // 段落样式已修改
  assert.strictEqual(fmtParas[0].Range.Font.NameFarEast, '方正小标宋简体', '标题字体未改');
  assert.strictEqual(fmtParas[0].Range.Font.Size, 22, '标题字号未改');
  assert.strictEqual(fmtParas[0].Alignment, 1, '标题未居中');
  assert.strictEqual(fmtParas[0].LineSpacingRule, 4, '标题行距规则未改');
  assert.strictEqual(fmtParas[0].LineSpacing, 32, '标题行距值未改');
  assert.ok(String(fmtParas[1].Range.Font.NameFarEast).indexOf('仿宋') >= 0, '正文字体未改');
  assert.strictEqual(fmtParas[1].Range.Font.Size, 16, '正文字号未改');
  assert.strictEqual(fmtParas[1].LineSpacing, 30, '正文行距未改');
  assert.strictEqual(fmtParas[2].Range.Font.NameFarEast, '黑体', '一级标题字体未改');
  // 页边距已修改（cm→pt）
  assert.ok(Math.abs(mockDoc.PageSetup.TopMargin - 3.5 * 28.3465) < 0.01, '上边距未改: ' + mockDoc.PageSetup.TopMargin);
  assert.ok(Math.abs(mockDoc.PageSetup.LeftMargin - 2.5 * 28.3465) < 0.01, '左边距未改: ' + mockDoc.PageSetup.LeftMargin);
  // 页脚已修改
  assert.strictEqual(footerRange._text, '-1-', '页脚未改为-1-: ' + footerRange._text);
  assert.strictEqual(footerRange.ParagraphFormat.Alignment, 1, '页脚未居中');
  assert.strictEqual(footerRange.fieldType, 33, '未升级为 PAGE 域');
  // 插空行已执行
  assert.ok(fmtLog.indexOf('insertParaBefore') >= 0, '未插入空行');
  console.log('PASS 13: 格式自动调整 — 段落样式/页边距/页码/插空行生效，落款类留手动');

  console.log('\n全部 13 项断言通过。');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
