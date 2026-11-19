'use strict';
/**
 * server.js
 * 本地常驻校验服务（单例）。监听回环地址，供 WPS 加载项调用。
 * 端点：
 *   GET  /ping              健康检查
 *   GET  /api/rules         规则清单
 *   POST /api/check-text    直接校验纯文本（前端已取到文档文本时用）
 *   POST /api/check-file    校验本地 docx 文件（传 path 或 base64）
 *   POST /api/ai            触发 AI 语义校对（需配置 apiKey）
 *   GET  /api/config        返回运行配置（是否启用 AI）
 *   GET  /api/ignored       获取已忽略问题指纹清单
 *   POST /api/ignored       批量加入忽略清单（按 规则+原文+上下文 生成指纹）
 *   DELETE /api/ignored     清空忽略清单
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseDocx, locateParagraph } = require('./docx-parser');
const rules = require('./rules');
const { checkAI, FIXED_MODEL } = require('./ai');

const ADDON_PUBLIC = path.join(__dirname, '..', 'addon', 'public');
const SERVICE_VERSION = '1.4.9';

// 静态资源 MIME 与路径白名单（防止目录穿越）
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

/** 托管加载项静态资源。/ → index.html，其余按 addon/public 相对路径。 */
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  // 仅允许 /addon/ 前缀或根下的加载项文件
  if (rel.startsWith('/addon/')) rel = rel.slice('/addon'.length);
  rel = decodeURIComponent(rel);
  if (rel.includes('..')) { res.writeHead(403); res.end('Forbidden'); return false; }
  const filePath = path.join(ADDON_PUBLIC, rel);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

const CONFIG_PATH = path.join(__dirname, 'config.json');
const DEFAULT_CONFIG = {
  port: 36666,
  host: '127.0.0.1',
  idleTimeoutMinutes: 30,
  ai: {
    enabled: false,
    apiKey: '',
    apiKeys: [],
    model: FIXED_MODEL,
    baseURL: 'https://api.siliconflow.cn/v1',
    enableThinking: false,
  },
};

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return {
      ...DEFAULT_CONFIG,
      ...raw,
      ai: { ...DEFAULT_CONFIG.ai, ...(raw.ai || {}) },
    };
  } catch (e) {
    return { ...DEFAULT_CONFIG };
  }
}

const config = loadConfig();

/* ---------------- 忽略清单（本地持久化，不入库） ----------------
 * 指纹 = 规则码 + 原文 + 上下文前后各 10 字。
 * 不使用 start 位置：文档增删后位置会漂移，上下文锚点才稳定。 */
const IGNORED_PATH = path.join(__dirname, 'ignored.json');

function loadIgnored() {
  try {
    const arr = JSON.parse(fs.readFileSync(IGNORED_PATH, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveIgnored(list) {
  fs.writeFileSync(IGNORED_PATH, JSON.stringify(list, null, 2), 'utf8');
}

function makeFingerprint(it) {
  const code = String((it && (it.code || it.type)) || '');
  const original = String((it && it.original) || '');
  const ctx = String((it && it.context) || '');
  let before = '', after = '';
  if (original && ctx) {
    const i = ctx.indexOf(original);
    if (i >= 0) {
      before = ctx.slice(0, i).slice(-10);
      after = ctx.slice(i + original.length).slice(0, 10);
    }
  }
  return [code, original, before, after].join('\u0001');
}

function filterIgnored(issues) {
  const list = loadIgnored();
  const set = new Set(list.map(x => x && x.fp).filter(Boolean));
  return (issues || []).filter(it => !set.has(makeFingerprint(it)));
}

let lastActivity = Date.now();
// 最近一次校对结果（供任务窗格在 postMessage 失效时轮询兜底）
let lastResult = null;
// AI 校对进度（前端轮询展示，证明任务未卡死）
let aiProgress = { active: false, jobId: null, done: 0, total: 0, percent: 0, note: '', at: 0 };
// 修正命令队列：任务窗格提交 → 主加载项轮询执行（postMessage 在 WPS 2019 不可靠）
let commandQueue = [];
let commandSeq = 0;

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 200 * 1024 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

/** 把纯文本也构造成 parsed 结构（供 AI 分块用） */
function textToParsed(text) {
  const lines = String(text).split('\n');
  const paragraphs = [];
  let off = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    paragraphs.push({ index: i, text: t, start: off, end: off + t.length + 1, contentEnd: off + t.length });
    off += t.length + 1;
  }
  return { fullText: text, paragraphs, charMap: [] };
}

async function handleCheck(parsed, opts = {}) {
  const issues = rules.check(parsed.fullText, { paragraphs: parsed.paragraphs, enabledCodes: opts.enabledCodes });
  // 附带段落信息，便于前端定位上下文
  for (const it of issues) {
    const p = locateParagraph(parsed, it.start);
    it.paraIndex = p ? p.index : null;
    it.context = p ? p.text.slice(Math.max(0, it.start - p.start - 12), it.start - p.start + (it.end - it.start) + 12) : '';
  }
  return issues;
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, `http://${config.host}:${config.port}`);
  const p = url.pathname;
  lastActivity = Date.now();
  // 轮询/数据同步端点不打印，避免刷屏淹没 AI 状态；其余请求照常记录
  //   GET /api/command(0.6s) /api/ai/status(0.7s) /api/last-result(1.5s) /api/ignored(5s) 与 POST /api/set-result 均为高频轮询
  const isPoll = (req.method === 'GET' && (p === '/api/command' || p === '/api/ai/status' || p === '/api/last-result' || p === '/api/ignored'))
    || (req.method === 'POST' && p === '/api/set-result');
  if (!isPoll) console.log(`[req] ${req.method} ${p}  ${new Date().toLocaleTimeString()}`);

  try {
    if (p === '/ping' && req.method === 'GET') {
      return send(res, 200, { ok: true, service: 'wps-proofreader', version: SERVICE_VERSION, uptime: Math.round(process.uptime()) });
    }

    // 静态资源（加载项网页、任务窗格、图标）。GET 且非 API 时尝试托管。
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      if (serveStatic(req, res, p)) return;
    }

    if (p === '/api/rules' && req.method === 'GET') {
      return send(res, 200, { ok: true, rules: rules.listRules() });
    }

    if (p === '/api/config' && req.method === 'GET') {
      return send(res, 200, {
        ok: true,
        config: {
          port: config.port,
          aiEnabled: !!(config.ai.enabled && (config.ai.apiKey || (Array.isArray(config.ai.apiKeys) && config.ai.apiKeys.length))),
          aiModel: FIXED_MODEL,
          aiKeyCount: [config.ai.apiKey, ...(Array.isArray(config.ai.apiKeys) ? config.ai.apiKeys : [])]
            .filter((k, i, arr) => typeof k === 'string' && k.trim() && arr.indexOf(k) === i).length,
        },
      });
    }

    // 忽略清单：任务窗格忽略的问题在此持久化，供后续校对过滤
    if (p === '/api/ignored' && req.method === 'GET') {
      const items = loadIgnored();
      return send(res, 200, { ok: true, count: items.length, items });
    }

    if (p === '/api/ignored' && req.method === 'POST') {
      const body = await readBody(req);
      const incoming = Array.isArray(body.items) ? body.items : (body.item ? [body.item] : []);
      const list = loadIgnored();
      const seen = new Set(list.map(x => x && x.fp).filter(Boolean));
      let added = 0;
      for (const it of incoming) {
        if (!it || typeof it !== 'object') continue;
        const fp = makeFingerprint(it);
        if (!fp || seen.has(fp)) continue;
        seen.add(fp);
        list.push({
          fp,
          code: String(it.code || it.type || ''),
          original: String(it.original || ''),
          context: String(it.context || ''),
          message: String(it.message || ''),
          at: Date.now(),
        });
        added++;
      }
      if (added) saveIgnored(list);
      return send(res, 200, { ok: true, added, count: list.length });
    }

    if (p === '/api/ignored' && req.method === 'DELETE') {
      saveIgnored([]);
      return send(res, 200, { ok: true, count: 0 });
    }

    // 最近一次校对结果（任务窗格兜底通道）
    if (p === '/api/last-result' && req.method === 'GET') {
      return send(res, 200, { ok: true, result: lastResult });
    }

    // 修正命令：任务窗格提交，主加载项轮询领取并执行
    if (p === '/api/command' && req.method === 'POST') {
      const body = await readBody(req);
      const action = String(body.action || '');
      let indices = [];
      if (Array.isArray(body.indices)) indices = body.indices.map(Number).filter(x => Number.isInteger(x) && x >= 0);
      else if (typeof body.index === 'number' && body.index >= 0) indices = [body.index];
      if (!indices.length) return send(res, 400, { ok: false, error: '缺少有效的 indices' });
      commandSeq += 1;
      const cmd = { id: commandSeq, action: action || 'fix', indices, at: Date.now() };
      commandQueue.push(cmd);
      return send(res, 200, { ok: true, id: cmd.id, queued: commandQueue.length });
    }

    if (p === '/api/command' && req.method === 'GET') {
      const commands = commandQueue.slice();
      commandQueue = [];
      return send(res, 200, { ok: true, commands });
    }

    // AI 校对进度（前端轮询展示）
    if (p === '/api/ai/status' && req.method === 'GET') {
      return send(res, 200, { ok: true, progress: { ...aiProgress } });
    }

    if (p === '/api/set-result' && req.method === 'POST') {
      const body = await readBody(req);
      lastResult = {
        payload: body.payload || null,
        seq: (lastResult && lastResult.seq ? lastResult.seq : 0) + 1,
        at: Date.now(),
      };
      return send(res, 200, { ok: true, seq: lastResult.seq });
    }

    if (p === '/api/check-text' && req.method === 'POST') {
      const body = await readBody(req);
      if (typeof body.text !== 'string') return send(res, 400, { ok: false, error: '缺少 text' });
      const parsed = textToParsed(body.text);
      const rawIssues = await handleCheck(parsed, { enabledCodes: body.enabledCodes });
      const issues = filterIgnored(rawIssues);
      return send(res, 200, { ok: true, count: issues.length, ignoredCount: rawIssues.length - issues.length, issues, length: body.text.length });
    }

    if (p === '/api/check-file' && req.method === 'POST') {
      const body = await readBody(req);
      let buf;
      if (body.base64) {
        buf = Buffer.from(body.base64, 'base64');
      } else if (body.path) {
        if (!fs.existsSync(body.path)) return send(res, 404, { ok: false, error: '文件不存在: ' + body.path });
        buf = fs.readFileSync(body.path);
      } else {
        return send(res, 400, { ok: false, error: '缺少 path 或 base64' });
      }
      const parsed = await parseDocx(buf);
      const rawIssues = await handleCheck(parsed, { enabledCodes: body.enabledCodes });
      const issues = filterIgnored(rawIssues);
      return send(res, 200, {
        ok: true,
        count: issues.length,
        ignoredCount: rawIssues.length - issues.length,
        issues,
        paragraphs: parsed.paragraphs.map(x => ({ index: x.index, start: x.start, end: x.end, text: x.text.slice(0, 60) })),
        length: parsed.fullText.length,
      });
    }

    if (p === '/api/ai' && req.method === 'POST') {
      const body = await readBody(req);
      const aiConfig = {
        apiKey: body.apiKey || config.ai.apiKey,
        apiKeys: body.apiKeys || config.ai.apiKeys,
        model: FIXED_MODEL,
        baseURL: body.baseURL || config.ai.baseURL,
        enableThinking: config.ai.enableThinking,
      };
      let parsed;
      if (body.text) parsed = textToParsed(body.text);
      else if (body.base64) parsed = await parseDocx(Buffer.from(body.base64, 'base64'));
      else if (body.path) parsed = await parseDocx(fs.readFileSync(body.path));
      else return send(res, 400, { ok: false, error: '缺少 text/path/base64' });

      const jobId = String(Date.now());
      aiProgress = { active: true, jobId, done: 0, total: 0, percent: 0, note: '任务已创建，正在准备…', at: Date.now() };
      console.log(`[ai] ── 开始 AI 校对任务 ${jobId}（模型 ${FIXED_MODEL}）──`);
      let result;
      let progressLineOpen = false;
      try {
        result = await checkAI(parsed, aiConfig, function (info) {
          aiProgress = {
            active: true,
            jobId,
            done: info.done || 0,
            total: info.total || 0,
            percent: typeof info.percent === 'number' ? info.percent : 0,
            note: info.note || '',
            at: Date.now(),
          };
          // 单行实时刷新后台 AI 状态（\r 原地更新，心跳每 2 秒一次）
          process.stdout.write(`\r[ai] 进度 ${String(aiProgress.percent).padStart(3)}%  ${aiProgress.note} `);
          progressLineOpen = true;
        });
      } finally {
        if (progressLineOpen) process.stdout.write('\n');
        aiProgress = {
          ...aiProgress,
          active: false,
          percent: 100,
          note: 'AI 校对已完成，正在写入结果…',
          at: Date.now(),
        };
        console.log(result
          ? `[ai] ── 任务 ${jobId} 完成，共 ${(result.suggestions || []).length} 条建议 ──`
          : `[ai] ── 任务 ${jobId} 异常结束 ──`);
      }
      const rawSuggestions = result.suggestions || [];
      const suggestions = filterIgnored(rawSuggestions);
      return send(res, 200, {
        ok: true,
        jobId,
        ...result,
        suggestions,
        ignoredCount: rawSuggestions.length - suggestions.length,
      });
    }

    return send(res, 404, { ok: false, error: '未知端点 ' + p });
  } catch (e) {
    console.error('[server] error:', e);
    return send(res, 500, { ok: false, error: e.message });
  }
});

// 空闲超时自动退出（默认 30 分钟），释放内存
if (config.idleTimeoutMinutes > 0) {
  const timer = setInterval(() => {
    const idleMs = Date.now() - lastActivity;
    if (idleMs > config.idleTimeoutMinutes * 60 * 1000) {
      console.log(`[server] 空闲超过 ${config.idleTimeoutMinutes} 分钟，自动退出（本窗口 5 秒后关闭）`);
      clearInterval(timer);
      server.close(() => {});
      // 延迟 5 秒退出，让控制台提示可读；不依赖 close 回调（keep-alive 连接可能拖延）
      setTimeout(() => process.exit(0), 5000);
    }
  }, 60 * 1000);
  timer.unref();
}

if (require.main === module) {
  server.listen(config.port, config.host, () => {
    console.log(`WPS 校验服务已启动: http://${config.host}:${config.port}`);
    const keyCount = [config.ai.apiKey, ...(Array.isArray(config.ai.apiKeys) ? config.ai.apiKeys : [])]
      .filter((k, i, arr) => typeof k === 'string' && k.trim() && arr.indexOf(k) === i).length;
    console.log(`AI 补位: ${config.ai.enabled && keyCount ? `已配置（${keyCount} 个 Key，模型 ${FIXED_MODEL}）` : '未启用'}`);
  });
}

module.exports = { server, config, handleCheck, textToParsed };
