/**
 * main.js —— WPS 文字校对加载项入口（jsapi 模式）
 * 目标：WPS 2019 专业增强版（11.8.6.11825）
 *
 * 暴露给 ribbon.xml onAction 的全局函数：
 *   OnCheckAll, OnCheckAI, OnCheckFormat, OnClearMarks, OnTogglePane, OnAbout
 *
 * 【关键约束】WPS 2019 的 ribbon onAction 回调必须同步执行且不返回 Promise；
 * 回调调用栈内若出现异步/Promise 桥接异常，WPS 会捕获并弹
 * "Error: arguments error at <anonymous>:1:xx"（本机已复现）。
 * 因此所有 OnXxx 仅做同步派发，并用 setTimeout 把异步实现移出回调调用栈；
 * 异步实现内部仅用 XMLHttpRequest，避开旧版 jsapi 对现代网络 API 的兼容问题。
 */

const SERVICE_BASE = 'http://127.0.0.1:36666';
let taskPane = null;
let cachedIssues = [];
let pendingPayload = null;
let lastClearInfo = null;
let commandTimer = null;
let currentMode = 'rules';
const HL_YELLOW = 7;
const HL_RED = 6;

/* ---------------------- 工具函数 ---------------------- */
function app() { return wps.Application; }
function doc() { return wps.Application.ActiveDocument; }
function log(...args) { try { console.log('[校对助手]', ...args); } catch (e) {} }

/**
 * Ribbon 按钮图标回调（ribbon.xml 各按钮 getImage="GetImage"）。
 *
 * 【实测结论 · WPS 2019 11.8.6】返回值会被 WPS 当作**相对加载项根 URL 的路径**
 * 直接拼接请求（实测 GET /http://127.0.0.1:36666/icons/ai.png 这种畸形路径）。
 * 因此必须返回纯相对路径（如 icons/check.png），绝对 URL / file URI / base64
 * data URI 均不被识别，会显示「?」占位图。相对路径的解析根为 jsplugins.xml
 * 中的 url（http://127.0.0.1:36666/），故 icons/xxx.png 命中本地服务静态目录。
 * 取值勿加查询串；如需更新图标请改文件名（服务端已设 Cache-Control: no-store）。
 */
const BUTTON_ICONS = {
  btnCheckAll: 'icons/check.png',
  btnCheckAI: 'icons/ai.png',
  btnCheckFormat: 'icons/format.png',
  btnClearMarks: 'icons/clear.png',
  btnPane: 'icons/pane.png',
  btnAbout: 'icons/about.png',
};
function GetImage(control) {
  try {
    const id = (control && (control.Id || control.id)) || '';
    return BUTTON_ICONS[id] || '';
  } catch (e) { return ''; }
}

/** XHR GET：返回 Promise<{status, text}>；timeout 用原生 XHR 属性，不依赖 Abort 控制器 */
function httpGet(url, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let xhr;
    try { xhr = new XMLHttpRequest(); }
    catch (e) { reject(e); return; }
    try {
      xhr.open('GET', url, true);
      xhr.timeout = timeoutMs || 5000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) resolve({ status: xhr.status, text: xhr.responseText || '' });
      };
      xhr.onerror = function () { reject(new Error('网络错误')); };
      xhr.ontimeout = function () { reject(new Error('请求超时')); };
      xhr.send();
    } catch (e) { reject(e); }
  });
}

/** XHR POST JSON：返回 Promise<{status, text}> */
function httpPostJson(url, obj, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let xhr;
    try { xhr = new XMLHttpRequest(); }
    catch (e) { reject(e); return; }
    try {
      xhr.open('POST', url, true);
      xhr.timeout = timeoutMs || 60000;
      xhr.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) resolve({ status: xhr.status, text: xhr.responseText || '' });
      };
      xhr.onerror = function () { reject(new Error('网络错误')); };
      xhr.ontimeout = function () { reject(new Error('请求超时')); };
      xhr.send(JSON.stringify(obj));
    } catch (e) { reject(e); }
  });
}

/** 解析 JSON；解析失败时抛出含响应片段的错误，便于定位 */
function parseJson(text) {
  try { return JSON.parse(text); }
  catch (e) { throw new Error('响应不是合法 JSON：' + String(text || '').slice(0, 200)); }
}

/** 服务探活：存活返回 true，否则 false */
async function pingService() {
  try {
    const r = await httpGet(`${SERVICE_BASE}/ping`, 1500);
    return r.status >= 200 && r.status < 300;
  } catch (e) { return false; }
}

/** 确保本地服务在线；离线时给出明确提示 */
async function ensureService() {
  if (await pingService()) return true;
  alert('本地校验服务未启动。\n\n请先运行项目根目录的「一键启动.cmd」后重试。');
  return false;
}

/** 读取当前文档全文（WPS Range.Text 的连续文本） */
function getDocumentText() {
  const d = doc();
  if (!d) throw new Error('没有打开的文档');
  return d.Content.Text || '';
}

/** 构造用于定位的锚点：优先使用服务端返回的上下文，否则从服务端文本按 start/end 截取。 */
function issueAnchors(it, fullText) {
  const original = String(it.original || '');
  let before = '', after = '';
  const ctx = String(it.context || '');
  if (ctx && original && ctx.indexOf(original) >= 0) {
    const i = ctx.indexOf(original);
    before = ctx.slice(0, i);
    after = ctx.slice(i + original.length);
    // 截取较短但足够唯一的锚点，避免跨段噪声
    if (before.length > 12) before = before.slice(-12);
    if (after.length > 12) after = after.slice(0, 12);
  } else if (typeof it.start === 'number' && fullText) {
    before = fullText.slice(Math.max(0, it.start - 12), it.start);
    after = fullText.slice(it.end, it.end + 12);
  }
  return { original, before, after };
}

/**
 * 在文档中定位问题区间。
 * 文档 Range 的位置口径可能与 Content.Text 下标不同；逐段扫描 Find 更可靠。
 * 返回 {start,end} 或 null。
 */
function locateRange(d, it) {
  const anchors = issueAnchors(it, d.Content.Text || '');
  const original = anchors.original;
  if (!original) {
    if (typeof it.start !== 'number' || it.end <= it.start) return null;
    return { start: it.start, end: it.end };
  }

  // 策略 1：在期望位置附近 ±3 做精确文本匹配（最快，多数命中）
  if (typeof it.start === 'number') {
    const near = [0, -1, 1, -2, 2, -3, 3];
    for (const delta of near) {
      const s = Math.max(0, it.start + delta);
      const e = s + original.length;
      try {
        if (e <= d.Content.End && (d.Range(s, e).Text || '') === original) return { start: s, end: e };
      } catch (e) {}
    }
  }

  // 策略 2：全文查找原文；用前后文锚点消歧（同名错误出现多次时）
  const step = 400, docLen = d.Content.End;
  const overlap = 40;
  let pos = 0, scanned = 0;
  const candidates = [];
  while (pos < docLen && scanned < 1000000) {
    const chunkEnd = Math.min(docLen, pos + step);
    let chunk = '';
    try { chunk = d.Range(pos, chunkEnd).Text || ''; } catch (e) { break; }
    scanned += chunk.length;
    let from = 0, idx;
    while ((idx = chunk.indexOf(original, from)) !== -1) {
      candidates.push(pos + idx);
      from = idx + 1;
      if (candidates.length > 2000) break;
    }
    if (candidates.length > 2000) break;
    if (chunkEnd >= docLen) break;
    pos = chunkEnd - Math.min(overlap, chunk.length);
    if (pos <= 0) pos = chunkEnd;
  }

  let best = null, bestScore = -1;
  for (const s of candidates) {
    const e = s + original.length;
    let score = 0;
    if (anchors.before) {
      let prev = '';
      try { prev = d.Range(Math.max(0, s - anchors.before.length), s).Text || ''; } catch (e) {}
      if (prev === anchors.before) score += 2;
      else if (prev.slice(-4) === anchors.before.slice(-4)) score += 1;
    }
    if (anchors.after) {
      let next = '';
      try { next = d.Range(e, Math.min(docLen, e + anchors.after.length)).Text || ''; } catch (e) {}
      if (next === anchors.after) score += 2;
      else if (next.slice(0, 4) === anchors.after.slice(0, 4)) score += 1;
    }
    if (typeof it.start === 'number') {
      const dist = Math.abs(s - it.start);
      if (dist <= 3) score += 2;
      else if (dist <= 20) score += 1;
    }
    if (score > bestScore) { bestScore = score; best = { start: s, end: e }; }
  }
  return best;
}

/** 仅按严重程度着色高亮，问题详情完整显示在右侧结果面板（不写批注） */
function applyHighlights(issues) {
  const d = doc();
  let ok = 0, fail = 0;
  const used = {};
  for (const it of issues) {
    try {
      const found = locateRange(d, it);
      if (!found) { fail++; continue; }
      // 同一处原文可能出现多次：按已用位置跳过，避免重复标记同一处
      const key = found.start + ':' + found.end + ':' + (it.original || '');
      if (used[key]) {
        // 尝试下一个候选：从 found.end 之后重新定位
        let nextFound = null;
        const step = 400, docLen = d.Content.End;
        for (let pos = found.end; pos < docLen && !nextFound; pos += step) {
          const chunkEnd = Math.min(docLen, pos + step);
          let chunk = '';
          try { chunk = d.Range(pos, chunkEnd).Text || ''; } catch (e) { break; }
          const idx = chunk.indexOf(String(it.original || ''));
          if (idx !== -1) nextFound = { start: pos + idx, end: pos + idx + String(it.original).length };
        }
        if (!nextFound) { fail++; continue; }
        found.start = nextFound.start; found.end = nextFound.end;
      }
      const range = d.Range(found.start, found.end);
      range.HighlightColorIndex = it.severity === 'error' ? HL_RED : HL_YELLOW;
      used[found.start + ':' + found.end + ':' + (it.original || '')] = true;
      ok++;
    } catch (e) {
      fail++;
      log('高亮失败', it.start, e.message);
    }
  }
  try { app().DisplayScreenTips = true; } catch (e) {}
  return { ok, fail };
}

/** 清除全部校对标记（高亮着色）。整段 + 分块双保险，WPS 2019 对超长 Range 的一次性赋值可能失效。 */
function clearMarks() {
  const d = doc();
  const errors = [];
  let chunks = 0;
  try { d.Content.HighlightColorIndex = 0; } catch (e) { errors.push('content: ' + e.message); }
  try {
    const end = d.Content.End;
    const step = 500;
    for (let pos = 0; pos < end; pos += step) {
      try { d.Range(pos, Math.min(end, pos + step)).HighlightColorIndex = 0; chunks++; }
      catch (e) {}
    }
  } catch (e) { errors.push('chunks: ' + e.message); }

  lastClearInfo = { chunks, errors };
  log('clearMarks', lastClearInfo);
  return chunks;
}

/* ---------------------- 面板点选自动改正 ---------------------- */
const CM_TO_PT_FIX = 28.3465;

/**
 * 执行单条格式自动调整（fix 描述符由 format-check.js 提供）。
 * kind: para（字体/字号/对齐/行距/首行缩进）、margin（页边距）、
 *       footer（页脚"-1-"页码域）、insertParaBefore（段落前插空行）
 */
function applyFormatFix(d, it) {
  const fix = it && it.fix;
  if (!fix || !fix.kind) throw new Error('该项无自动调整方案');
  if (fix.kind === 'para') {
    if (typeof it.paraIndex !== 'number') throw new Error('缺少段落索引');
    const p = d.Paragraphs.Item(it.paraIndex);
    if (!p) throw new Error('段落 ' + it.paraIndex + ' 不存在');
    if (fix.font) {
      try { p.Range.Font.NameFarEast = fix.font; } catch (e) {}
      try { p.Range.Font.Name = fix.font; } catch (e) {}
      try { p.Range.Font.NameAscii = fix.font; } catch (e) {}
    }
    if (fix.size) { p.Range.Font.Size = fix.size; }
    if (typeof fix.align === 'number') { p.Alignment = fix.align; }
    if (typeof fix.lineRule === 'number') {
      p.LineSpacingRule = fix.lineRule;
      if (fix.lineSpacing) p.LineSpacing = fix.lineSpacing;
    }
    if (typeof fix.firstLineIndent === 'number') { p.FirstLineIndent = fix.firstLineIndent; }
    // 清除该段校对高亮
    try {
      const s = p.Range.Start, e = p.Range.End;
      if (e > s) d.Range(s, e).HighlightColorIndex = 0;
    } catch (e) {}
    return;
  }
  if (fix.kind === 'margin') {
    let ps = null;
    try { ps = d.PageSetup; } catch (e) {}
    if (!ps) { try { ps = d.Sections.Item(1).PageSetup; } catch (e) {} }
    if (!ps) throw new Error('PageSetup 不可用');
    ps[fix.key] = Number(fix.cm) * CM_TO_PT_FIX;
    return;
  }
  if (fix.kind === 'footer') {
    const sec = d.Sections.Item(1);
    const footer = sec.Footers.Item(1);
    const fr = footer.Range;
    fr.Text = '-1-';
    try { fr.ParagraphFormat.Alignment = 1; } catch (e) {}
    // 尝试把中间的 "1" 升级为 PAGE 域（多页文档自动编号）；失败则保留 "-1-" 文本
    try {
      const one = footer.Range;
      one.Start = one.Start + 1;
      one.End = one.End - 1;
      one.Fields.Add(one, 33); // wdFieldPage = 33
    } catch (e) { log('页码域降级为文本', e.message); }
    return;
  }
  if (fix.kind === 'insertParaBefore') {
    if (typeof it.paraIndex !== 'number') throw new Error('缺少段落索引');
    const p = d.Paragraphs.Item(it.paraIndex);
    if (!p) throw new Error('段落 ' + it.paraIndex + ' 不存在');
    p.Range.InsertParagraphBefore();
    return;
  }
  throw new Error('未知调整类型：' + fix.kind);
}

/**
 * 按面板给出的索引列表自动改正。
 * 文本类从后往前替换（避免位置漂移）；格式类不改文字位置，
 * 插空行类会改变段落索引，放最末尾且按段落索引倒序执行。
 */
function applyFixes(indices) {
  const d = doc();
  const list = (indices || []).filter(function (i) { return Number.isInteger(i) && i >= 0 && i < cachedIssues.length; });
  const textList = [], fmtList = [];
  for (const idx of list) {
    const it = cachedIssues[idx];
    if (it && it.type === 'format' && it.fix) fmtList.push(idx);
    else textList.push(idx);
  }
  // 文本替换按 start 倒序，不影响尚未处理的前文位置
  textList.sort(function (a, b) { return (cachedIssues[b].start || 0) - (cachedIssues[a].start || 0); });
  // 格式调整：非插段在前；同类按段落索引倒序（插空行放最后，避免索引偏移）
  fmtList.sort(function (a, b) {
    const ka = cachedIssues[a].fix.kind === 'insertParaBefore' ? 1 : 0;
    const kb = cachedIssues[b].fix.kind === 'insertParaBefore' ? 1 : 0;
    if (ka !== kb) return ka - kb;
    return (cachedIssues[b].paraIndex || 0) - (cachedIssues[a].paraIndex || 0);
  });
  let ok = 0, fail = 0;
  const done = [];
  for (const idx of textList) {
    const it = cachedIssues[idx];
    if (!it || typeof it.suggestion !== 'string' || it.suggestion === it.original) { fail++; continue; }
    if (typeof it.start !== 'number' || typeof it.end !== 'number') { fail++; continue; }
    try {
      const found = locateRange(d, it);
      if (!found) { fail++; continue; }
      if ((d.Range(found.start, found.end).Text || '') !== String(it.original)) { fail++; continue; }
      const range = d.Range(found.start, found.end);
      range.HighlightColorIndex = 0;
      range.Text = it.suggestion;
      ok++;
      done.push(idx);
    } catch (e) {
      fail++;
      log('改正失败', idx, e.message);
    }
  }
  for (const idx of fmtList) {
    const it = cachedIssues[idx];
    try {
      applyFormatFix(d, it);
      ok++;
      done.push(idx);
    } catch (e) {
      fail++;
      log('格式调整失败', idx, e.message);
    }
  }
  return { ok: ok, fail: fail, done: done };
}

/** 处理来自任务窗格的修正命令，执行后刷新结果面板 */
function handleFixCommand(cmd) {
  try {
    const indices = (cmd && cmd.indices) || [];
    const res = applyFixes(indices);
    const doneSet = {};
    res.done.forEach(function (i) { doneSet[i] = true; });
    const remaining = cachedIssues.filter(function (_, i) { return !doneSet[i]; });
    cachedIssues = remaining;
    const mode = currentMode === 'ai' ? 'ai' : (currentMode === 'format' ? 'format' : 'rules');
    pushToPane({ issues: remaining, mode: mode, stats: { ok: res.ok, fail: res.fail, fixed: true } });
    log('fix command done', res);
  } catch (e) {
    log('fix command error', e.message);
  }
}

/**
 * 处理忽略命令：清除指定问题的高亮（不改原文），从缓存移除并刷新面板。
 * 指纹已由面板POST到 /api/ignored 持久化，后续校对会自动过滤同类问题。
 */
function handleIgnoreCommand(cmd) {
  try {
    const indices = (cmd && cmd.indices) || [];
    const d = doc();
    const doneSet = {};
    let cleared = 0;
    for (const idx of indices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= cachedIssues.length) continue;
      const it = cachedIssues[idx];
      try {
        const found = locateRange(d, it);
        if (found) {
          d.Range(found.start, found.end).HighlightColorIndex = 0;
        }
      } catch (e) { log('忽略清标记失败', idx, e.message); }
      doneSet[idx] = true;
      cleared++;
    }
    const remaining = cachedIssues.filter(function (_, i) { return !doneSet[i]; });
    cachedIssues = remaining;
    const mode = currentMode === 'ai' ? 'ai' : (currentMode === 'format' ? 'format' : 'rules');
    pushToPane({ issues: remaining, mode: mode, stats: { ignored: true, ok: cleared, fail: 0 } });
    log('ignore command done', { cleared, remaining: remaining.length });
  } catch (e) {
    log('ignore command error', e.message);
  }
}

/** 轮询本地服务的命令队列；任务窗格通过HTTP提交修正请求，规避postMessage不可达 */
function startCommandPolling() {
  if (commandTimer) return;
  commandTimer = setInterval(function () {
    httpGet(`${SERVICE_BASE}/api/command`, 3000)
      .then(function (r) { return parseJson(r.text); })
      .then(function (d) {
        if (!d.ok || !d.commands || !d.commands.length) return;
        for (const cmd of d.commands) {
          if (cmd.action === 'fix') handleFixCommand(cmd);
          else if (cmd.action === 'ignore') handleIgnoreCommand(cmd);
        }
      })
      .catch(function (e) { log('命令轮询失败', e.message); });
  }, 600);
}

/* ---------------------- 任务窗格 ---------------------- */
function togglePane() {
  if (taskPane) {
    try { taskPane.Visible = !taskPane.Visible; } catch (e) {}
  } else {
    const url = `${SERVICE_BASE}/addon/taskpane/index.html?v=1.4.7`;
    taskPane = wps.CreateTaskPane(url);
    try { taskPane.Width = 340; } catch (e) {}
    try { taskPane.Visible = true; } catch (e) {}
  }
}

/** 向任务窗格推送结果；窗格尚未就绪时缓存，等待其 READY 信号后补发。
 *  同时写入本地服务的 /api/set-result，供窗格轮询兜底（postMessage 在旧版 WPS 中不可靠）。 */
function pushToPane(payload) {
  cachedIssues = payload.issues || [];
  if (payload.mode) currentMode = payload.mode;
  pendingPayload = payload;
  if (!taskPane || !taskPane.Visible) togglePane();
  deliverPending(0);
  httpPostJson(`${SERVICE_BASE}/api/set-result`, { payload }, 5000)
    .then(function (r) { return parseJson(r.text); })
    .then(function (d) { log('结果已写入服务端兜底, seq=', d.seq); })
    .catch(function (e) { log('服务端兜底写入失败', e.message); });
}

/** 尝试推送；未就绪则延时重试（最多 5 秒），窗格加载完成后也会主动调用。 */
function deliverPending(attempt) {
  if (!pendingPayload) return;
  let ok = false;
  try {
    const ifr = taskPane && taskPane.Document && taskPane.Document.parentWindow;
    if (ifr && typeof ifr.postMessage === 'function') {
      ifr.postMessage({ type: 'PROOFREAD_RESULT', payload: pendingPayload }, '*');
      ok = true;
    }
  } catch (e) { log('推送窗格失败', e.message); }
  if (ok) {
    pendingPayload = null;
  } else if (attempt < 10) {
    setTimeout(function () { deliverPending(attempt + 1); }, 500);
  }
}

/** 由任务窗格在脚本初始化完成后回调，确保首次推送不会丢失。 */
function onTaskPaneReady() {
  deliverPending(0);
}

/** 推送 AI 进度（保留现有结果列表，不覆盖 cachedIssues） */
function pushProgress(progress) {
  if (!taskPane || !taskPane.Visible) togglePane();
  const payload = { issues: cachedIssues, mode: 'ai-progress', progress: progress };
  try {
    const ifr = taskPane && taskPane.Document && taskPane.Document.parentWindow;
    if (ifr && typeof ifr.postMessage === 'function') {
      ifr.postMessage({ type: 'PROOFREAD_RESULT', payload }, '*');
    }
  } catch (e) {}
  httpPostJson(`${SERVICE_BASE}/api/set-result`, { payload }, 5000).catch(function () {});
}

/* ---------------------- 异步实际逻辑（不暴露给 WPS） ---------------------- */
async function checkAllAsync() {
  try {
    if (!(await ensureService())) return;
    const text = getDocumentText();
    if (!text || text.length < 2) { alert('文档为空，无需校对。'); return; }
    clearMarks();
    const r = await httpPostJson(`${SERVICE_BASE}/api/check-text`, { text }, 60000);
    if (r.status < 200 || r.status >= 300) throw new Error('服务返回 HTTP ' + r.status);
    const data = parseJson(r.text);
    if (!data.ok) throw new Error(data.error || '服务返回错误');
    const res = applyHighlights(data.issues);
    pushToPane({ issues: data.issues, mode: 'rules', stats: res });
    alert(`全文校对完成。\n\n检出 ${data.count} 处问题，成功高亮 ${res.ok} 处${res.fail ? `，${res.fail} 处因位置漂移未标记` : ''}。\n问题详情见右侧「结果面板」。本插件不使用批注。`);
  } catch (e) {
    alert('校对失败：' + e.message);
    log(e);
  }
}

async function checkAIAsync() {
  let progressTimer = null;
  try {
    if (!(await ensureService())) return;
    const cfgResp = await httpGet(`${SERVICE_BASE}/api/config`, 5000);
    const cfg = parseJson(cfgResp.text);
    if (!cfg.config || !cfg.config.aiEnabled) {
      if (!confirm('AI 语义校对尚未配置密钥。\n\n请在 local-service/config.json 中填写 ai.apiKey 并设 enabled=true。\n\n仍要继续尝试吗？')) return;
    }
    const text = getDocumentText();
    if (!text) { alert('文档为空。'); return; }

    // 立即显示进度，避免长请求看起来像卡死
    pushProgress({ percent: 0, done: 0, total: 0, note: '任务已提交，正在连接模型…' });
    progressTimer = setInterval(function () {
      httpGet(`${SERVICE_BASE}/api/ai/status`, 3000)
        .then(function (rr) { return parseJson(rr.text); })
        .then(function (d) {
          const pr = d.progress || {};
          pushProgress({
            percent: typeof pr.percent === 'number' ? pr.percent : 0,
            done: pr.done || 0,
            total: pr.total || 0,
            note: pr.note || '处理中…',
          });
        })
        .catch(function () {});
    }, 700);

    const r = await httpPostJson(`${SERVICE_BASE}/api/ai`, { text }, 180000);
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    if (r.status < 200 || r.status >= 300) throw new Error('服务返回 HTTP ' + r.status);
    const data = parseJson(r.text);
    if (!data.ok) throw new Error(data.error || 'AI 服务错误');
    if (!data.enabled) { alert(data.note || 'AI 未启用'); return; }

    // 先把建议写入结果面板，再做高亮定位（定位可能较慢）
    pushToPane({ issues: data.suggestions, mode: 'ai', stats: { ok: 0, fail: 0 } });
    const res = applyHighlights(data.suggestions);
    pushToPane({ issues: data.suggestions, mode: 'ai', stats: res });
    alert(`AI 语义校对完成。\n\n${data.note}\n检出 ${data.suggestions.length} 条建议，标记 ${res.ok} 处。\n详细见「结果面板」。`);
  } catch (e) {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    pushProgress({ percent: 0, done: 0, total: 0, note: '校对失败：' + e.message });
    alert('AI 校对失败：' + e.message);
    log(e);
  }
}

/** 格式规范检查：读取 WPS 文档对象属性，不调用本地服务 */
async function checkFormatAsync() {
  try {
    const d = doc();
    if (!d) { alert('没有打开的文档。'); return; }
    if (typeof window.checkDocumentFormat !== 'function') {
      alert('格式检查模块未加载，请重启 WPS 后重试。');
      return;
    }
    const issues = window.checkDocumentFormat(d);
    pushToPane({ issues: issues, mode: 'format', stats: { ok: 0, fail: 0 } });
    const errs = issues.filter(x => x.severity === 'error').length;
    alert(`格式规范检查完成。\n\n共检出 ${issues.length} 项：错误 ${errs}，提示 ${issues.length - errs}。\n详细列表见「结果面板」。`);
  } catch (e) {
    alert('格式检查失败：' + e.message);
    log(e);
  }
}

async function aboutAsync() {
  let svc = '离线';
  if (await pingService()) {
    try {
      const r = await httpGet(`${SERVICE_BASE}/api/config`, 5000);
      const c = parseJson(r.text);
      svc = `在线（端口 ${c.config.port}，AI ${c.config.aiEnabled ? '已配置' : '未启用'}）`;
    } catch (e) { svc = '在线'; }
  }
  alert(`WPS 校对助手 v1.4.7\n\n目标版本：WPS 2019 专业增强版\n规则引擎：本地 GB/T 15834 标点规则 + 会议文件格式规范\nAI 模型：Qwen/Qwen2.5-7B-Instruct（双 Key 容灾）\n本地服务：${svc}\n\n内置 13 类文字规则 + 9 类格式检查（正文固定行距28-32磅；页边距上3.5/下3/左右2.5cm）。\n标记方式：仅高亮着色、不写批注；支持面板点选自动改正、忽略问题（同类自动跳过）。\nv1.4.7：格式类问题支持自动调整（字体/字号/对齐/行距/页边距/页码/插空行），落款与成文时间仍需手动。`);
}

/* ---------------------- Ribbon 回调：同步 + 接 control + 必须 return true ---------------------- */
/**
 * WPS 2019 ribbon onAction 的三条硬约束（缺一即弹 arguments error）：
 *   1. 函数必须接收 control 参数（WPS 会传入按钮控件对象）；
 *   2. 必须同步 return true（官方社区：不返回 true 就会报错）；
 *   3. 调用栈内不得出现 async / Promise / fetch 等异步桥接。
 * 统一派发器把实际逻辑移出 onAction 调用栈。
 */
function dispatchAsync(fn) {
  try { setTimeout(function () { try { fn(); } catch (e) { log('异步逻辑异常', e && e.message); } }, 0); }
  catch (e) { log('派发失败', e && e.message); }
}
function OnCheckAll(control) { dispatchAsync(checkAllAsync); return true; }
function OnCheckAI(control) { dispatchAsync(checkAIAsync); return true; }
function OnClearMarks(control) {
  dispatchAsync(function () {
    try {
      const n = clearMarks();
      // 先刷新结果面板，再弹提示；alert 是模态的，会阻塞后续脚本
      pushToPane({ issues: [], mode: 'cleared', stats: { ok: 0, fail: 0 } });
      const info = lastClearInfo || {};
      let msg = `已清除全部校对标记（共处理 ${n} 段高亮着色）。本插件不使用批注，文档中其他批注未作改动。`;
      if (info.errors && info.errors.length) msg += '\n诊断：' + info.errors.slice(0, 2).join('；');
      alert(msg);
    } catch (e) { alert('清除失败：' + e.message); }
  });
  return true;
}
function OnTogglePane(control) { dispatchAsync(togglePane); return true; }
function OnCheckFormat(control) { dispatchAsync(checkFormatAsync); return true; }
function OnAbout(control) { dispatchAsync(aboutAsync); return true; }

/* ---------------------- 事件：点击高亮联动 ---------------------- */
function registerSelectionListener() {
  try {
    app().WindowSelectionChange = function (sel) {
      try {
        if (!sel || !sel.Range) return;
        const pos = sel.Range.Start;
        const hit = cachedIssues.find(x => pos >= x.start && pos <= x.end);
        if (hit && taskPane && taskPane.Visible) {
          const ifr = taskPane.Document && taskPane.Document.parentWindow;
          if (ifr) ifr.postMessage({ type: 'FOCUS_ISSUE', payload: hit }, '*');
        }
      } catch (e) {}
    };
    log('已注册 WindowSelectionChange');
  } catch (e) { log('事件注册失败', e.message); }
}

function OnAddinLoad(ribbonUI) {
  log('加载项已载入');
  try { if (ribbonUI) wps.ribbonUI = ribbonUI; } catch (e) {}
  try { registerSelectionListener(); } catch (e) {}
  try { startCommandPolling(); } catch (e) { log('命令轮询启动失败', e.message); }
  return true;
}

try { OnAddinLoad(); } catch (e) { log(e.message); }

window.GetImage = GetImage;
window.OnCheckAll = OnCheckAll;
window.OnCheckAI = OnCheckAI;
window.OnClearMarks = OnClearMarks;
window.OnTogglePane = OnTogglePane;
window.OnCheckFormat = OnCheckFormat;
window.OnAbout = OnAbout;
window.OnAddinLoad = OnAddinLoad;
window.onTaskPaneReady = onTaskPaneReady;

// 供 Node harness 直接 await 异步实现（不影响 WPS 回调签名）
window.__async = { checkAllAsync, checkAIAsync, aboutAsync, applyFixes, applyFormatFix, handleFixCommand, handleIgnoreCommand };
