'use strict';
/**
 * ai.js
 * 硅基流动（SiliconFlow）OpenAI 兼容 API 封装 —— 语义错别字/语病补位。
 * 默认关闭；仅在配置 apiKey 且前端显式触发时调用。
 * 特性：段落分块、并发限流、双 Key 轮换容灾、超时降级、严格 JSON 输出约束。
 * AI 功能固定调用 Qwen/Qwen2.5-7B-Instruct（用户指定），不受 config.model 覆盖。
 */

const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1';
const FIXED_MODEL = 'Qwen/Qwen2.5-7B-Instruct';
const DEFAULT_MODEL = FIXED_MODEL;
const TIMEOUT_MS = 60000;
const CONCURRENCY = 3;

const SYSTEM_PROMPT = `你是一名中文公文校对专家。请指出文本中确凿的错别字、漏字、语病和数字区间/负增长表述问题。

【输出硬性要求 —— 必须严格遵守】
1. 只输出一个 JSON 数组，不要输出任何解释文字，不要使用 markdown 代码块（不要写 \`\`\`）。
2. 数组每个对象必须且只能使用以下四个英文键名：original、suggestion、type、reason。
   - 禁止使用“错误内容/正确内容/错误类型/原文/建议”等中文字段名。
3. original：必须是原文中连续出现的片段，能与原文逐字精确匹配。
4. suggestion：修改后的文本；删除则设为空字符串 ""。
5. type：错别字/漏字/标点填 "typo"，语病/搭配/表述矛盾填 "grammar"。
6. reason：简短错误原因。
7. "增长-14.16%"这类负增长数值必须改为"下降14.16%"，不得只在末尾补标点。
8. 若无确凿错误，返回 []。

正确示例：
[{"original":"持落实","suggestion":"持续落实","type":"typo","reason":"漏字"},
 {"original":"增长-14.16%","suggestion":"下降14.16%","type":"grammar","reason":"负增长不能用增长表述"}]`;

function stripCodeFence(s) {
  return s.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
}

/**
 * 对单个文本块调用 AI
 * @returns {Promise<Array>} suggestions，失败返回 []（降级）
 */
async function checkChunk(client, chunk) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const payload = {
      model: client._model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `请校对以下文本：\n\n${chunk}` },
      ],
      temperature: 0,
      max_tokens: 1200,
      // Qwen3 系列默认开启思考，需显式关闭；Qwen2.5-Instruct 不接受该参数，不得传入
      ...(client._enableThinking === false && /Qwen3/i.test(client._model)
        ? { extra_body: { enable_thinking: false } } : {}),
    };
    // 双 Key 轮换容灾：网络失败退避重试，认证失败（401/403）立即弃用该 Key
    const keys = client._apiKeys;
    const badKeys = new Set();
    const delays = [500, 1000, 2000, 4000];
    const maxAttempts = Math.max(4, keys.length * 2);
    let resp, lastErr;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (controller.signal.aborted) break;
      const pool = keys.filter(k => !badKeys.has(k));
      const usable = pool.length ? pool : keys;
      const key = usable[attempt % usable.length];
      try {
        resp = await client.call(key, payload, controller.signal);
        break;
      } catch (e) {
        lastErr = e;
        if (/HTTP 401|HTTP 403|invalid.*(api.?key|token)/i.test(e.message || '')) {
          badKeys.add(key);
        }
        if (attempt === maxAttempts - 1) break;
        await new Promise(r => setTimeout(r, delays[Math.min(attempt, delays.length - 1)]));
      }
    }
    if (!resp) throw lastErr || new Error(controller.signal.aborted ? '请求超时' : '所有 API Key 均不可用');

    let content = resp.choices?.[0]?.message?.content || '';
    // Qwen3 思考模式下 <think>...</think> 需剥离
    content = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    content = stripCodeFence(content);
    const start = content.indexOf('[');
    const end = content.lastIndexOf(']');
    if (start === -1 || end === -1) return [];
    let arr;
    try { arr = JSON.parse(content.slice(start, end + 1)); }
    catch (e) {
      // 模型偶尔输出尾随逗号或单引号，做一次容错修复
      const fixed = content.slice(start, end + 1)
        .replace(/,\s*]/g, ']')
        .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":');
      try { arr = JSON.parse(fixed); } catch (e2) { return []; }
    }
    if (!Array.isArray(arr)) return [];

    // 兼容模型偶尔返回中文字段名
    const pick = (x, keys) => {
      for (const k of keys) {
        if (x[k] !== undefined && x[k] !== null) return String(x[k]);
      }
      return '';
    };
    return arr.map(x => {
      if (!x || typeof x !== 'object') return null;
      const original = pick(x, ['original', '错误内容', '原文', '错误片段']);
      if (!original) return null;
      const rawType = pick(x, ['type', '错误类型']);
      return {
        original,
        suggestion: pick(x, ['suggestion', '正确内容', '建议', '修改为']),
        type: rawType.indexOf('语病') >= 0 || rawType.indexOf('搭配') >= 0 || rawType === 'grammar'
          ? 'grammar' : 'typo',
        reason: pick(x, ['reason', '说明', '错误类型', '原因']),
      };
    }).filter(Boolean);
  } catch (e) {
    console.warn('[ai] chunk 校验失败，降级跳过:', e.message);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 创建 SiliconFlow 客户端（不依赖 openai SDK，用内置 fetch 实现 OpenAI 兼容协议，
 * 避免额外依赖，降低打包体积）
 */
/** 汇总所有可用 Key：主 apiKey 优先，apiKeys 数组去重补全 */
function collectApiKeys(config) {
  const keys = [];
  const push = (k) => {
    if (typeof k === 'string' && k.trim() && keys.indexOf(k.trim()) === -1) keys.push(k.trim());
  };
  if (Array.isArray(config.apiKeys)) config.apiKeys.forEach(push);
  if (typeof config.apiKey === 'string' && config.apiKey.trim()) {
    const k = config.apiKey.trim();
    const i = keys.indexOf(k);
    if (i > 0) keys.splice(i, 1);
    if (i !== 0) keys.unshift(k);
  }
  return keys;
}

function createClient(config) {
  const baseURL = config.baseURL || DEFAULT_BASE_URL;
  const apiKeys = collectApiKeys(config);
  if (!apiKeys.length) throw new Error('缺少 apiKey');

  const client = {
    // 模型在代码层固定，config.model 不再生效，确保 AI 功能只调用指定模型
    _model: FIXED_MODEL,
    _apiKeys: apiKeys,
    _enableThinking: config.enableThinking === false,
    call: async function (apiKey, body, signal) {
      const resp = await fetch(`${baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new Error(`SiliconFlow HTTP ${resp.status}: ${t.slice(0, 200)}`);
      }
      return await resp.json();
    },
  };
  // 兼容旧调用方式：默认使用第一个 Key
  client.chat = {
    completions: {
      create: (body, options = {}) => client.call(apiKeys[0], body, options.signal),
    },
  };
  return client;
}

/**
 * 将段落切分为适合 AI 的文本块（每块约 800 字，按段落边界切）
 */
function chunkText(paragraphs, maxLen = 800) {
  const chunks = [];
  let buf = '', startOffset = 0, curOffset = 0;
  for (const p of paragraphs) {
    const seg = p.text || '';
    if (!seg.trim()) { curOffset += (p.end - p.start); continue; }
    if (buf && (buf.length + seg.length > maxLen)) {
      chunks.push({ text: buf, offset: startOffset });
      buf = '';
      startOffset = curOffset;
    }
    if (!buf) startOffset = curOffset;
    buf += (buf ? '\n' : '') + seg;
    curOffset += (p.end - p.start);
  }
  if (buf.trim()) chunks.push({ text: buf, offset: startOffset });
  return chunks;
}

/**
 * 主入口：对全文执行 AI 校对
 * @param {object} parsed docx-parser 输出
 * @param {object} config { apiKey, model, baseURL }
 * @returns {Promise<Array>} AI 建议（带全文偏移）
 */
async function checkAI(parsed, config, onProgress) {
  if (!config || !collectApiKeys(config).length) {
    return { enabled: false, suggestions: [], note: '未配置 apiKey，AI 补位未启用' };
  }
  let client;
  try {
    client = createClient(config);
  } catch (e) {
    return { enabled: false, suggestions: [], note: e.message };
  }

  const chunks = chunkText(parsed.paragraphs);
  const results = new Array(chunks.length);
  let cursor = 0;
  let done = 0;
  const started = Date.now();
  const report = function (note, forcePercent) {
    if (!onProgress) return;
    const elapsed = (Date.now() - started) / 1000;
    const base = chunks.length ? Math.round(done * 100 / chunks.length) : 0;
    const estimate = Math.min(90, Math.round(elapsed / 40 * 90));
    const percent = forcePercent !== undefined ? forcePercent : Math.max(base, estimate);
    try { onProgress({ done, total: chunks.length, percent, note: note || `处理中… 已用时 ${Math.round(elapsed)} 秒` }); } catch (e) {}
  };
  report('已提交，等待模型响应…', 0);
  // 心跳进度：单个文本块可能耗时 20~40 秒，按时间缓动到 90%，证明任务未卡死
  const heartbeat = onProgress ? setInterval(function () { report(); }, 2000) : null;

  async function worker() {
    while (cursor < chunks.length) {
      const i = cursor++;
      results[i] = await checkChunk(client, chunks[i].text);
      done++;
      report(`已完成 ${done}/${chunks.length} 个文本块`);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }

  const suggestions = [];
  chunks.forEach((chunk, i) => {
    const list = results[i] || [];
    for (const s of list) {
      // 在块内定位 original，换算成全文偏移
      let from = 0, pos = -1;
      while ((pos = chunk.text.indexOf(s.original, from)) !== -1) {
        // 跳过跨段落的匹配歧义：优先取第一个
        break;
      }
      if (pos === -1) continue;
      const absStart = chunk.offset + pos;
      suggestions.push({
        type: s.type === 'grammar' ? 'grammar' : 'typo',
        severity: 'warning',
        code: 'AI_SUGGESTION',
        message: s.reason || 'AI 语义校对建议',
        suggestion: s.suggestion,
        original: s.original,
        start: absStart,
        end: absStart + s.original.length,
      });
    }
  });
  suggestions.sort((a, b) => a.start - b.start);
  return { enabled: true, suggestions, note: `已分析 ${chunks.length} 个文本块` };
}

module.exports = { checkAI, chunkText, createClient, collectApiKeys, FIXED_MODEL, DEFAULT_MODEL, DEFAULT_BASE_URL };
