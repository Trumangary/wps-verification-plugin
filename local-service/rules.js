'use strict';
/**
 * rules.js
 * 基于 GB/T 15834-2011《标点符号用法》的确定性规则引擎。
 * 每条规则扫描全文，返回结构化问题：{ type, severity, code, message, suggestion, start, end, original }
 * 位置为传入 text 中的字符偏移（UTF-16 code unit 之外按 JS 索引，与 WPS Range 基本一致）。
 */

const CJK = '\\u4e00-\\u9fa5';
const reCjk = new RegExp(`[${CJK}]`);

function isCjk(ch) { return !!ch && reCjk.test(ch); }

/** 生成问题的辅助函数 */
function issue(type, severity, code, message, suggestion, start, end, original) {
  return { type, severity, code, message, suggestion, start, end, original };
}

/* ------------------------------------------------------------------ */
/* 规则 1：中英文标点混用 —— 半角标点出现在中文语境                     */
/* ------------------------------------------------------------------ */
function ruleHalfWidthPunctuation(text) {
  const out = [];
  // 中文语境判定：半角 , ; : ! ?
  // 情况A：汉字后紧跟半角标点 → 全角
  // 情况B：数字/字母后紧跟半角标点，且标点后是汉字（如 6.5%,累计）→ 全角
  const map = { ',': '，', ';': '；', ':': '：', '!': '！', '?': '？' };
  let m;
  const reA = new RegExp(`([${CJK}])([,;:!?])`, 'g');
  const hitPos = new Set();
  while ((m = reA.exec(text)) !== null) {
    hitPos.add(m.index + 1);
  }
  const reB = new RegExp(`([0-9A-Za-z%])([,;:!?])(?=[${CJK}])`, 'g');
  while ((m = reB.exec(text)) !== null) {
    hitPos.add(m.index + 1);
  }
  for (const pos of [...hitPos].sort((a, b) => a - b)) {
    const p = text[pos];
    if (!map[p]) continue;
    out.push(issue('punctuation', 'error', 'HALF_WIDTH_PUNCT',
      `中文语境中应使用全角标点「${map[p]}」`,
      map[p], pos, pos + 1, p));
  }
  // 半角括号包裹中文内容： (中文) → （中文）——仅当括号内出现中文
  const reParen = new RegExp(`\\(([^()]*[${CJK}][^()]*)\\)`, 'g');
  while ((m = reParen.exec(text)) !== null) {
    out.push(issue('punctuation', 'error', 'HALF_WIDTH_PAREN',
      '中文语境中应使用全角括号',
      `（${m[1]}）`, m.index, m.index + m[0].length, m[0]));
  }
  // 半角引号包裹中文内容： "中文" → “中文”
  const reQuote = new RegExp(`"([^"]*[${CJK}][^"]*)"`, 'g');
  while ((m = reQuote.exec(text)) !== null) {
    out.push(issue('punctuation', 'warning', 'HALF_WIDTH_QUOTE',
      '中文语境中建议使用全角引号',
      `“${m[1]}”`, m.index, m.index + m[0].length, m[0]));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 2：连续重复标点                                                 */
/* ------------------------------------------------------------------ */
function ruleRepeatedPunctuation(text) {
  const out = [];
  const re = /([。，、；：！？,.!?;:])\1+/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const ch = m[1];
    out.push(issue('punctuation', 'error', 'REPEATED_PUNCT',
      `连续重复标点「${m[0]}」，应保留一个`,
      ch, m.index, m.index + m[0].length, m[0]));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 3：成对标点不匹配（引号、括号、书名号）                          */
/* ------------------------------------------------------------------ */
function ruleUnbalancedPairs(text) {
  const out = [];
  const pairs = [
    { open: '“', close: '”', name: '双引号' },
    { open: '‘', close: '’', name: '单引号' },
    { open: '（', close: '）', name: '圆括号' },
    { open: '《', close: '》', name: '书名号' },
    { open: '【', close: '】', name: '方头括号' },
  ];
  for (const pair of pairs) {
    const stack = [];
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === pair.open) stack.push(i);
      else if (ch === pair.close) {
        if (stack.length === 0) {
          out.push(issue('punctuation', 'error', 'UNBALANCED_PAIR',
            `${pair.name}「${pair.close}」缺少对应的「${pair.open}」`,
            '', i, i + 1, ch));
        } else stack.pop();
      }
    }
    for (const pos of stack) {
      out.push(issue('punctuation', 'error', 'UNBALANCED_PAIR',
        `${pair.name}「${pair.open}」缺少对应的「${pair.close}」`,
        '', pos, pos + 1, text[pos]));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 4：中文之间多余半角空格                                         */
/* ------------------------------------------------------------------ */
function ruleExtraSpaceBetweenCjk(text) {
  const out = [];
  const re = new RegExp(`([${CJK}])[ \\t]+([${CJK}])`, 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    const spaceStart = m.index + 1;
    const spaceEnd = spaceStart + (m[0].length - 2);
    out.push(issue('format', 'warning', 'EXTRA_SPACE_CJK',
      '汉字之间的多余空格应删除',
      '', spaceStart, spaceEnd, text.slice(spaceStart, spaceEnd)));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 5：负值表达矛盾 —— 增长/下降 与正负号混用                       */
/* ------------------------------------------------------------------ */
function ruleNegativeGrowth(text) {
  const out = [];
  // 「增长-12.3%」「增长 -12.3%」→「下降12.3%」
  const re = /(增长|提高|上升|增加|上涨)\s*[-－−]\s*([\d.]+%?)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const verb = m[1];
    const fixed = { '增长': '下降', '提高': '降低', '上升': '下降', '增加': '减少', '上涨': '下跌' }[verb] || '下降';
    out.push(issue('wording', 'error', 'NEGATIVE_GROWTH',
      `「${verb}」与负值矛盾，应改为「${fixed}」`,
      `${fixed}${m[2]}`, m.index, m.index + m[0].length, m[0]));
  }
  // 「下降-12.3%」→「下降12.3%」（双重否定）
  const re2 = /(下降|降低|减少|下跌)\s*[-－−]\s*([\d.]+%?)/g;
  while ((m = re2.exec(text)) !== null) {
    out.push(issue('wording', 'error', 'DOUBLE_NEGATIVE',
      '「下降」后不应再带负号',
      `${m[1]}${m[2]}`, m.index, m.index + m[0].length, m[0]));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 6：常见易错词                                                    */
/* ------------------------------------------------------------------ */
function ruleCommonTypos(text) {
  const out = [];
  const dict = [
    { bad: '截止', good: '截至', hint: '表示「到某时为止」应用「截至」', whenAfter: /[\d０-９]/ },
    { bad: '政财', good: '财政', hint: '疑为「财政」词序颠倒' },
    { bad: '既使', good: '即使', hint: '应为「即使」' },
    { bad: '按装', good: '安装', hint: '应为「安装」' },
    { bad: '帐目', good: '账目', hint: '应为「账目」' },
    { bad: '渡过难关', good: '度过难关', hint: '「度过」用于时间' },
    { bad: '做出决定', good: '作出决定', hint: '公文习惯用「作出」' },
  ];
  for (const entry of dict) {
    let from = 0, idx;
    while ((idx = text.indexOf(entry.bad, from)) !== -1) {
      const after = text[idx + entry.bad.length];
      if (entry.whenAfter && (!after || !entry.whenAfter.test(after))) {
        from = idx + entry.bad.length;
        continue;
      }
      out.push(issue('wording', 'warning', 'COMMON_TYPO',
        entry.hint, entry.good, idx, idx + entry.bad.length, entry.bad));
      from = idx + entry.bad.length;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 7：连接号 —— 阿拉伯数字区间半角连字符                            */
/* ------------------------------------------------------------------ */
function ruleDashRange(text) {
  const out = [];
  // 1-10月份 / 1-11月 / 2026-2027年 → 一字线
  const re = /(\d)\s*[-－]\s*(\d{1,2})\s*(月|月份|年|季度)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push(issue('format', 'warning', 'DASH_RANGE',
      '数字区间建议使用一字线「—」',
      `${m[1]}—${m[2]}${m[3]}`, m.index, m.index + m[0].length, m[0]));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 8：连续重复字词（叠词误录）                                      */
/* ------------------------------------------------------------------ */
function ruleRepeatedWord(text) {
  const out = [];
  // 两字或三字词连续重复： 持续持续 / 我们我们
  const re = new RegExp(`([${CJK}]{2,3})\\1`, 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    const w = m[1];
    // 排除合理的叠词（如「渐渐」「刚刚」「研究研究」部分属于强调，仍是低优先级提示）
    out.push(issue('wording', 'warning', 'REPEATED_WORD',
      `词语「${w}」连续重复，请确认`,
      w, m.index, m.index + w.length, w));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 9：句末标点缺失（段落末无终止标点）                              */
/* ------------------------------------------------------------------ */
function ruleMissingTerminalPunct(text, paragraphs) {
  const out = [];
  if (!paragraphs) return out;
  const terminals = '。！？；：”’）》】,.!?;:';
  for (const p of paragraphs) {
    const t = p.text.replace(/\s+$/, '');
    if (!t) continue;
    const last = t[t.length - 1];
    if (!terminals.includes(last) && p.index < paragraphs.length - 1) {
      out.push(issue('format', 'info', 'NO_TERMINAL_PUNCT',
        '段落末尾缺少终止标点',
        `${t}。`, p.contentEnd, p.contentEnd, ''));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 规则 10：全角数字/字母混用（可选提示）                                */
/* ------------------------------------------------------------------ */
function ruleFullWidthDigit(text) {
  const out = [];
  const re = /[０-９Ａ-Ｚａ-ｚ]+/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push(issue('format', 'info', 'FULLWIDTH_ALNUM',
      '全角数字/字母建议改为半角',
      m[0].replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
            .replace(/[Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)),
      m.index, m.index + m[0].length, m[0]));
  }
  return out;
}

/** 全部规则 */
const ALL_RULES = [
  ruleHalfWidthPunctuation,
  ruleRepeatedPunctuation,
  ruleUnbalancedPairs,
  ruleExtraSpaceBetweenCjk,
  ruleNegativeGrowth,
  ruleCommonTypos,
  ruleDashRange,
  ruleRepeatedWord,
  ruleFullWidthDigit,
];

/**
 * 执行规则校验
 * @param {string} text 全文
 * @param {object} opts { paragraphs, enabledCodes }
 */
function check(text, opts = {}) {
  const optsRules = opts.enabledCodes ? new Set(opts.enabledCodes) : null;
  let issues = [];
  for (const r of ALL_RULES) {
    const found = r(text, opts.paragraphs);
    if (optsRules) {
      for (const it of found) if (!optsRules.has(it.code)) continue;
    }
    issues = issues.concat(found);
  }
  if (!optsRules || optsRules.has('NO_TERMINAL_PUNCT')) {
    issues = issues.concat(ruleMissingTerminalPunct(text, opts.paragraphs));
  }
  // 去重：同位置同类型只保留一条
  const seen = new Set();
  issues = issues.filter(it => {
    const key = `${it.start}|${it.end}|${it.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  issues.sort((a, b) => a.start - b.start || a.severity.localeCompare(b.severity));
  return issues;
}

/** 规则清单（供前端展示/筛选） */
function listRules() {
  return [
    { code: 'HALF_WIDTH_PUNCT', type: 'punctuation', label: '中英文标点混用', severity: 'error' },
    { code: 'HALF_WIDTH_PAREN', type: 'punctuation', label: '半角括号', severity: 'error' },
    { code: 'HALF_WIDTH_QUOTE', type: 'punctuation', label: '半角引号', severity: 'warning' },
    { code: 'REPEATED_PUNCT', type: 'punctuation', label: '重复标点', severity: 'error' },
    { code: 'UNBALANCED_PAIR', type: 'punctuation', label: '成对标点不匹配', severity: 'error' },
    { code: 'EXTRA_SPACE_CJK', type: 'format', label: '汉字间多余空格', severity: 'warning' },
    { code: 'NEGATIVE_GROWTH', type: 'wording', label: '负值表述矛盾', severity: 'error' },
    { code: 'DOUBLE_NEGATIVE', type: 'wording', label: '双重否定', severity: 'error' },
    { code: 'COMMON_TYPO', type: 'wording', label: '常见易错词', severity: 'warning' },
    { code: 'DASH_RANGE', type: 'format', label: '数字区间连接号', severity: 'warning' },
    { code: 'REPEATED_WORD', type: 'wording', label: '重复词语', severity: 'warning' },
    { code: 'FULLWIDTH_ALNUM', type: 'format', label: '全角数字字母', severity: 'info' },
    { code: 'NO_TERMINAL_PUNCT', type: 'format', label: '段末缺标点', severity: 'info' },
  ];
}

module.exports = { check, listRules, ALL_RULES };
