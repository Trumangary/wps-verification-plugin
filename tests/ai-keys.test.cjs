'use strict';
/**
 * AI 双 Key 容灾与模型固定测试（不联网）
 */
const assert = require('assert');
const { checkAI, collectApiKeys, createClient, FIXED_MODEL } = require('../local-service/ai');

const KEY1 = 'sk-primary-0001';
const KEY2 = 'sk-secondary-0002';

// 1. Key 收集：主 Key 优先、去重
assert.deepStrictEqual(
  collectApiKeys({ apiKey: KEY1, apiKeys: [KEY2, KEY1] }),
  [KEY1, KEY2]
);
console.log('PASS 1: 双 Key 收集，主 Key 优先且去重');

// 2. 模型固定，忽略外部 config.model
const c = createClient({ apiKey: KEY1, apiKeys: [KEY2], model: 'gpt-4o', baseURL: 'https://example.com/v1' });
assert.strictEqual(FIXED_MODEL, 'Qwen/Qwen2.5-7B-Instruct');
assert.strictEqual(c._model, FIXED_MODEL);
console.log('PASS 2: 模型固定为 Qwen/Qwen2.5-7B-Instruct');

// 3. 主 Key 认证失败自动切换备用 Key
const calls = [];
global.fetch = async (url, opts) => {
  const auth = opts.headers.Authorization || '';
  const body = JSON.parse(opts.body);
  calls.push({ auth, model: body.model, extraBody: body.extra_body });
  if (auth.indexOf(KEY1) >= 0) {
    return { ok: false, status: 401, text: async () => 'invalid api key' };
  }
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: '[{"original":"持落实","suggestion":"持续落实","type":"typo","reason":"漏字"}]' } }],
    }),
  };
};

(async () => {
  const text = '下一步要持落实好各项工作。';
  const r = await checkAI(
    { fullText: text, paragraphs: [{ index: 0, text, start: 0, end: text.length }] },
    { apiKey: KEY1, apiKeys: [KEY2], enabled: true }
  );
  assert.strictEqual(r.enabled, true);
  assert.strictEqual(r.suggestions.length, 1);
  assert.strictEqual(r.suggestions[0].suggestion, '持续落实');
  assert.ok(calls.length >= 2, '应至少调用两次');
  assert.ok(calls[0].auth.includes(KEY1), '首次使用主 Key');
  assert.ok(calls[calls.length - 1].auth.includes(KEY2), '最终使用备用 Key');
  assert.ok(calls.every(x => x.model === FIXED_MODEL), '所有请求模型固定');
  assert.ok(calls.every(x => !x.extraBody), 'Qwen2.5 不传 enable_thinking');
  console.log('PASS 3: 主 Key 401 自动切备用 Key，模型与请求参数正确');
  console.log('\n全部 3 项断言通过。');
})().catch(e => { console.error(e); process.exitCode = 1; });
