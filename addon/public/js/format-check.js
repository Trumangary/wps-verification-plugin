/**
 * format-check.js —— 会议文件格式规范检查（WPS jsapi 端）
 * 依据用户提供的格式要求：
 *   标题：2号方正小标宋，固定行距32磅，居中
 *   正文：与标题空一行，3号仿宋，固定行距28-32磅
 *   一级标题：一、二、三……，3号黑体
 *   二级及以下：（一）/1、/(1)，3号楷体
 *   页码：页脚居中 "-1-"
 *   页边距：上3.5cm 下3cm 左右2.5cm
 *   落款：行文机关全称/简称 + 右下角阿拉伯数字成文时间
 *   附件：正文后注明顺序和名称；附件首页左上角"附件1"（3号楷体）
 *
 * 所有属性读取均 try/catch；属性不可用时跳过该项，避免误报。
 */

(function (global) {
  'use strict';

  var FONT_SIZE_2 = 22;   // 2号
  var FONT_SIZE_3 = 16;   // 3号
  var ALIGN_CENTER = 1;   // wdAlignParagraphCenter
  var LINE_EXACTLY = 4;   // wdLineSpaceExactly
  var BODY_LINE_MIN = 28; // 正文固定行距下限（磅）
  var BODY_LINE_MAX = 32; // 正文固定行距上限（磅）
  var CM_TO_PT = 28.3465; // 1 厘米 = 28.3465 磅
  var MARGIN_TOL = 2;     // 页边距容差（磅，约 0.07cm，吸收 WPS 内部舍入）
  // 自动调整目标字体（公文标准字体；名称写入文档不要求本机已安装）
  var FIX_FONT_TITLE = '方正小标宋简体';
  var FIX_FONT_BODY = '仿宋_GB2312';
  var FIX_FONT_H1 = '黑体';
  var FIX_FONT_H2 = '楷体_GB2312';

  /**
   * fix 描述符（供 main.js applyFormatFix 自动调整）：
   *   { kind:'para', font?, size?, align?, lineRule?, lineSpacing?, firstLineIndent? } 段落样式
   *   { kind:'margin', key, cm }                                  页边距
   *   { kind:'footer' }                                           页脚"-1-"页码
   *   { kind:'insertParaBefore' }                                 在目标段落前插空行
   * 落款/成文时间内容需人工确定，不提供 fix。
   */
  function issue(code, severity, message, paraIndex, start, end, detail, fix, fixText) {
    return {
      type: 'format',
      severity: severity,
      code: code,
      message: message,
      detail: detail || '',
      paraIndex: typeof paraIndex === 'number' ? paraIndex : null,
      start: typeof start === 'number' ? start : 0,
      end: typeof end === 'number' ? end : 0,
      original: '',
      suggestion: '',
      fix: fix || null,
      fixText: fixText || '',
    };
  }

  function cleanText(s) {
    return String(s || '').replace(/[\r\n\x07\v\f]/g, '').replace(/^\s+|\s+$/g, '');
  }

  function fontNameOf(font) {
    if (!font) return '';
    try { return String(font.NameFarEast || font.Name || font.NameAscii || ''); }
    catch (e) { return ''; }
  }

  function sizeOf(font) {
    try { return Number(font && font.Size) || 0; }
    catch (e) { return 0; }
  }

  function near(a, b, tol) { return Math.abs(a - b) <= (tol || 0.6); }

  function containsFont(actual, expected) {
    var a = String(actual || '').toLowerCase().replace(/\s/g, '');
    return a.indexOf(String(expected).toLowerCase()) >= 0;
  }

  function isBlank(p) {
    return !cleanText(p.text);
  }

  /** 读取文档全部段落，返回 [{index,text,start,end,p,font,size,align,lineRule,lineSpacing,indent}] */
  function readParagraphs(doc) {
    var out = [];
    var count = 0;
    try { count = doc.Paragraphs.Count || 0; } catch (e) { return out; }
    for (var i = 1; i <= count; i++) {
      var p = null;
      try { p = doc.Paragraphs.Item(i); } catch (e) { continue; }
      if (!p) continue;
      var text = '';
      var start = 0, end = 0;
      try {
        text = p.Range && p.Range.Text || '';
        start = p.Range.Start || 0;
        end = p.Range.End || 0;
      } catch (e) {}
      var font = null;
      try { font = p.Range && p.Range.Font; } catch (e) {}
      var align = -1, lineRule = -1, lineSpacing = 0, indent = 0;
      try { align = p.Alignment; } catch (e) {}
      try { lineRule = p.LineSpacingRule; } catch (e) {}
      try { lineSpacing = p.LineSpacing; } catch (e) {}
      try { indent = p.FirstLineIndent; } catch (e) {}
      out.push({
        index: i, text: text, clean: cleanText(text), start: start, end: end,
        p: p, font: font, name: fontNameOf(font), size: sizeOf(font),
        align: align, lineRule: lineRule, lineSpacing: lineSpacing, indent: indent,
      });
    }
    return out;
  }

  function addIfKnown(list, cond, issueObj) {
    // 属性无法读取（值为 -1 / 0 / 空）时跳过，避免误报
    if (cond === false) list.push(issueObj);
  }

  function checkTitle(paras, issues) {
    var title = null;
    for (var i = 0; i < paras.length; i++) {
      if (!isBlank(paras[i])) { title = paras[i]; break; }
    }
    if (!title) return;

    if (title.name) {
      addIfKnown(issues, containsFont(title.name, '方正小标宋'),
        issue('FMT_TITLE_FONT', 'error', '标题应使用2号方正小标宋字体',
          title.index, title.start, Math.min(title.start + title.clean.length, title.end),
          '实际字体：' + title.name,
          { kind: 'para', font: FIX_FONT_TITLE }, '设为' + FIX_FONT_TITLE));
    }
    if (title.size > 0) {
      addIfKnown(issues, near(title.size, FONT_SIZE_2),
        issue('FMT_TITLE_SIZE', 'error', '标题字号应为2号（22磅）',
          title.index, title.start, Math.min(title.start + title.clean.length, title.end),
          '实际字号：' + title.size + '磅',
          { kind: 'para', size: FONT_SIZE_2 }, '设为2号（22磅）'));
    }
    if (title.align >= 0) {
      addIfKnown(issues, title.align === ALIGN_CENTER,
        issue('FMT_TITLE_ALIGN', 'error', '标题应居中排版',
          title.index, title.start, Math.min(title.start + title.clean.length, title.end),
          '实际对齐值：' + title.align,
          { kind: 'para', align: ALIGN_CENTER }, '居中'));
    }
    if (title.lineRule >= 0) {
      var ok = title.lineRule === LINE_EXACTLY && (!title.lineSpacing || near(title.lineSpacing, 32));
      addIfKnown(issues, ok,
        issue('FMT_TITLE_SPACING', 'error', '标题行间距应为固定值32磅',
          title.index, title.start, Math.min(title.start + title.clean.length, title.end),
          '实际：规则' + title.lineRule + '，值' + title.lineSpacing,
          { kind: 'para', lineRule: LINE_EXACTLY, lineSpacing: 32 }, '固定值32磅'));
    }

    // 标题与正文之间空一行
    var idx = paras.indexOf(title);
    if (idx + 1 < paras.length && paras.length > 1) {
      var next = paras[idx + 1];
      var blankCount = 0;
      for (var j = idx + 1; j < paras.length && isBlank(paras[j]); j++) blankCount++;
      addIfKnown(issues, blankCount >= 1,
        issue('FMT_TITLE_BLANK_LINE', 'warning', '标题与正文之间应空出一行',
          next.index, next.start, next.start + 1, '实际空行数：' + blankCount,
          { kind: 'insertParaBefore' }, '在正文前插入空行'));
    }
  }

  function checkBody(paras, issues) {
    var body = null;
    // 跳过首个非空段落（标题）
    var titleSeen = false;
    for (var i = 0; i < paras.length; i++) {
      var t = paras[i].clean;
      if (!t) continue;
      if (!titleSeen) { titleSeen = true; continue; }
      // 跳过标题、标题编号、附件标识
      if (/^[一二三四五六七八九十]+、/.test(t)) continue;
      if (/^附\s*件\s*\d/.test(t)) continue;
      body = paras[i]; break;
    }
    if (!body) return;

    if (body.name) {
      addIfKnown(issues, containsFont(body.name, '仿宋'),
        issue('FMT_BODY_FONT', 'error', '正文应使用3号仿宋体字',
          body.index, body.start, Math.min(body.start + body.clean.length, body.end),
          '实际字体：' + body.name,
          { kind: 'para', font: FIX_FONT_BODY }, '设为' + FIX_FONT_BODY));
    }
    if (body.size > 0) {
      addIfKnown(issues, near(body.size, FONT_SIZE_3),
        issue('FMT_BODY_SIZE', 'error', '正文字号应为3号（16磅）',
          body.index, body.start, Math.min(body.start + body.clean.length, body.end),
          '实际字号：' + body.size + '磅',
          { kind: 'para', size: FONT_SIZE_3 }, '设为3号（16磅）'));
    }
    // 正文行距：固定值 28-32 磅之间均可
    if (body.lineRule >= 0) {
      var okSpacing = body.lineRule === LINE_EXACTLY &&
        body.lineSpacing >= BODY_LINE_MIN && body.lineSpacing <= BODY_LINE_MAX;
      addIfKnown(issues, okSpacing,
        issue('FMT_BODY_SPACING', 'error', '正文行间距应为固定值28-32磅',
          body.index, body.start, Math.min(body.start + body.clean.length, body.end),
          '实际：规则' + body.lineRule + '，值' + body.lineSpacing + '磅',
          { kind: 'para', lineRule: LINE_EXACTLY, lineSpacing: 30 }, '固定值30磅（28-32均可）'));
    }
    // 已按要求取消“每页22行字”检查项。
  }

  function checkHeadings(paras, issues) {
    for (var i = 0; i < paras.length; i++) {
      var p = paras[i];
      var t = p.clean;
      if (!t) continue;
      var level = 0, expected = '';
      if (/^[一二三四五六七八九十百]+、/.test(t)) { level = 1; expected = '黑体'; }
      else if (/^[（(][一二三四五六七八九十]+[)）]/.test(t) ||
               /^\d+、/.test(t) ||
               /^[（(]\d+[)）]/.test(t)) { level = 2; expected = '楷体'; }

      if (!level) continue;
      var fixFont = level === 1 ? FIX_FONT_H1 : FIX_FONT_H2;
      if (p.name) {
        addIfKnown(issues, containsFont(p.name, expected),
          issue(level === 1 ? 'FMT_H1_FONT' : 'FMT_H2_FONT', 'error',
            (level === 1 ? '一级标题' : '二级以下标题') + '应使用3号' + expected + '字',
            p.index, p.start, Math.min(p.start + t.length, p.end),
            '实际字体：' + p.name,
            { kind: 'para', font: fixFont }, '设为' + fixFont));
      }
      if (p.size > 0) {
        addIfKnown(issues, near(p.size, FONT_SIZE_3),
          issue(level === 1 ? 'FMT_H1_SIZE' : 'FMT_H2_SIZE', 'error',
            (level === 1 ? '一级标题' : '二级以下标题') + '字号应为3号（16磅）',
            p.index, p.start, Math.min(p.start + t.length, p.end),
            '实际字号：' + p.size + '磅',
            { kind: 'para', size: FONT_SIZE_3 }, '设为3号（16磅）'));
      }
    }
  }

  /** 页边距检查：上3.5cm 下3cm 左右2.5cm（PageSetup 值单位为磅） */
  function checkMargins(doc, issues) {
    var ps = null;
    try { ps = doc.PageSetup; } catch (e) {}
    if (!ps) {
      try {
        if (doc.Sections && doc.Sections.Count) ps = doc.Sections.Item(1).PageSetup;
      } catch (e) {}
    }
    if (!ps) return;

    var expect = [
      { key: 'TopMargin',    code: 'FMT_MARGIN_TOP',    label: '上边距', cm: 3.5 },
      { key: 'BottomMargin', code: 'FMT_MARGIN_BOTTOM', label: '下边距', cm: 3   },
      { key: 'LeftMargin',   code: 'FMT_MARGIN_LEFT',   label: '左边距', cm: 2.5 },
      { key: 'RightMargin',  code: 'FMT_MARGIN_RIGHT',  label: '右边距', cm: 2.5 },
    ];
    for (var i = 0; i < expect.length; i++) {
      var m = expect[i];
      var actual = 0;
      try { actual = Number(ps[m.key]) || 0; } catch (e) { continue; }
      if (actual <= 0) continue; // 属性不可读 / 未设置时跳过，避免误报
      var expectPt = m.cm * CM_TO_PT;
      if (Math.abs(actual - expectPt) > MARGIN_TOL) {
        issues.push(issue(m.code, 'error',
          '页边距' + m.label + '应为' + m.cm + 'cm',
          null, 0, 0,
          '实际：' + (actual / CM_TO_PT).toFixed(2) + 'cm（' + actual.toFixed(1) + '磅）',
          { kind: 'margin', key: m.key, cm: m.cm }, '设为' + m.cm + 'cm'));
      }
    }
  }

  function checkFooter(doc, issues) {
    try {
      if (!doc.Sections || !doc.Sections.Count) return;
      var sec = doc.Sections.Item(1);
      if (!sec || !sec.Footers || !sec.Footers.Count) return;
      var footer = sec.Footers.Item(1);
      var txt = footer.Range && footer.Range.Text || '';
      if (!/[-—–]\s*\d+\s*[-—–]/.test(String(txt))) {
        issues.push(issue('FMT_PAGE_NUMBER', 'warning', '页脚居中应插入"-1-"字样页码',
          null, 0, 0, '页脚内容：' + cleanText(txt),
          { kind: 'footer' }, '页脚居中插入"-1-"页码（自动编号）'));
      }
    } catch (e) {}
  }

  function checkSignature(paras, issues) {
    var tail = [];
    for (var i = paras.length - 1; i >= 0 && tail.length < 5; i--) {
      if (!isBlank(paras[i])) tail.unshift(paras[i]);
    }
    if (!tail.length) return;

    var hasDate = false, hasOrgan = false;
    for (var j = 0; j < tail.length; j++) {
      var t = tail[j].clean;
      // 阿拉伯数字成文时间：2026年11月19日
      if (/^\d{4}年\d{1,2}月\d{1,2}日$/.test(t)) hasDate = true;
      // 行文机关：以人民政府/办公室/局/委员会/厅/部等结尾
      if (/(人民政府|办公室|委员会|管理局|分局|厅|局|部|署|院)$/.test(t)) hasOrgan = true;
    }
    if (!hasOrgan) {
      issues.push(issue('FMT_SIGNATURE', 'warning', '正文结尾右下方应标署行文机关全称或规范化简称',
        tail[tail.length - 1].index, tail[tail.length - 1].start, tail[tail.length - 1].end, ''));
    } else if (!hasDate) {
      issues.push(issue('FMT_DATE', 'warning', '行文机关署名右下方应用阿拉伯数字标注成文时间',
        tail[tail.length - 1].index, tail[tail.length - 1].start, tail[tail.length - 1].end, ''));
    }
  }

  function checkAttachments(paras, issues) {
    var hasAttachmentRef = false;
    for (var i = 0; i < paras.length; i++) {
      if (/^附\s*件\s*[：:]/.test(paras[i].clean)) hasAttachmentRef = true;
    }
    if (!hasAttachmentRef) return;

    for (var j = 0; j < paras.length; j++) {
      var p = paras[j];
      var m = p.clean.match(/^附\s*件\s*(\d+)/);
      if (!m) continue;
      if (p.name && !containsFont(p.name, '楷体')) {
        issues.push(issue('FMT_ATTACH_FONT', 'error', '附件首页"附件N"字样应使用3号楷体字',
          p.index, p.start, Math.min(p.start + p.clean.length, p.end), '实际字体：' + p.name,
          { kind: 'para', font: FIX_FONT_H2 }, '设为' + FIX_FONT_H2));
      }
      if (p.size > 0 && !near(p.size, FONT_SIZE_3)) {
        issues.push(issue('FMT_ATTACH_SIZE', 'error', '附件首页"附件N"字号应为3号（16磅）',
          p.index, p.start, Math.min(p.start + p.clean.length, p.end), '实际字号：' + p.size + '磅',
          { kind: 'para', size: FONT_SIZE_3 }, '设为3号（16磅）'));
      }
      if (p.indent > 0) {
        issues.push(issue('FMT_ATTACH_INDENT', 'warning', '附件首页"附件N"应顶格（左对齐）',
          p.index, p.start, Math.min(p.start + p.clean.length, p.end), '实际首行缩进：' + p.indent,
          { kind: 'para', firstLineIndent: 0 }, '取消首行缩进、顶格'));
      }
    }
  }

  /** 主入口：检查当前文档格式，返回问题数组 */
  function checkDocumentFormat(doc) {
    var issues = [];
    if (!doc) return issues;
    global.__formatDoc = doc;
    try {
      var paras = readParagraphs(doc);
      if (!paras.length) return issues;
      checkTitle(paras, issues);
      checkBody(paras, issues);
      checkHeadings(paras, issues);
      checkMargins(doc, issues);
      checkFooter(doc, issues);
      checkSignature(paras, issues);
      checkAttachments(paras, issues);
    } finally {
      try { delete global.__formatDoc; } catch (e) { global.__formatDoc = null; }
    }
    issues.sort(function (a, b) { return (a.start || 0) - (b.start || 0); });
    return issues;
  }

  global.checkDocumentFormat = checkDocumentFormat;
  global.__formatInternals = {
    readParagraphs: readParagraphs, cleanText: cleanText, containsFont: containsFont,
  };
})(typeof window !== 'undefined' ? window : globalThis);
