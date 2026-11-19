'use strict';
/**
 * ignored.test.cjs —— 忽略清单端到端测试。
 * 验证：写入指纹 → 后续 check-text 自动过滤 → 清空后重新检出。
 * 测试使用临时 IGNORED 文件：通过备份/还原真实 ignored.json 避免污染用户数据。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
process.env.WPS_PROOFREADER_NOLOG = '1'; // 测试不写 service.log
const { server } = require('../local-service/server');

const IGNORED_PATH = path.join(__dirname, '..', 'local-service', 'ignored.json');
const backup = fs.existsSync(IGNORED_PATH) ? fs.readFileSync(IGNORED_PATH, 'utf8') : null;

function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const b = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: server.address().port, path: p, method,
      headers: b ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) } : {},
    }, x => {
      let d = '';
      x.on('data', c => d += c);
      x.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error('bad json: ' + d.slice(0, 100))); } });
    });
    r.on('error', reject);
    if (b) r.write(b);
    r.end();
  });
}

async function run() {
  // 从干净状态开始
  await req('DELETE', '/api/ignored');

  const TEXT = '下一步要持落实好各项工作，截止11月底完成。';
  const first = await req('POST', '/api/check-text', { text: TEXT });
  assert.ok(first.ok && first.count > 0, '初次校对应检出问题');
  console.log('初次校对检出', first.count, '处');

  // 忽略第一条（带 context，模拟真实面板提交）
  const target = first.issues[0];
  const add = await req('POST', '/api/ignored', { items: [target] });
  assert.strictEqual(add.added, 1, '应新增 1 条忽略');
  assert.strictEqual(add.count, 1);
  console.log('PASS 1: 写入忽略指纹成功');

  // 重复写入同一问题不重复计数（幂等）
  const add2 = await req('POST', '/api/ignored', { items: [target] });
  assert.strictEqual(add2.added, 0, '重复忽略应幂等');
  assert.strictEqual(add2.count, 1);
  console.log('PASS 2: 重复忽略幂等');

  // 再次校对：该问题被过滤
  const second = await req('POST', '/api/check-text', { text: TEXT });
  assert.ok(second.ignoredCount >= 1, '应报告已过滤数量');
  assert.strictEqual(second.count, first.count - 1, '再次校对应少 1 处');
  console.log('PASS 3: 后续校对自动过滤，剩余', second.count, '处');

  // 指纹持久化到文件
  const saved = JSON.parse(fs.readFileSync(IGNORED_PATH, 'utf8'));
  assert.strictEqual(saved.length, 1, '忽略清单应落盘');
  assert.ok(saved[0].fp && saved[0].original, '指纹记录字段完整');
  console.log('PASS 4: 忽略清单已持久化');

  // 清空后恢复
  await req('DELETE', '/api/ignored');
  const third = await req('POST', '/api/check-text', { text: TEXT });
  assert.strictEqual(third.count, first.count, '清空后应恢复全部问题');
  console.log('PASS 5: 清空忽略清单后问题恢复');

  console.log('\n忽略清单端到端 5 项全部通过。');
}

server.listen(0, '127.0.0.1', () => {
  run().catch(e => { console.error('FAIL:', e.message); process.exitCode = 1; })
    .finally(() => {
      try {
        if (backup === null) { if (fs.existsSync(IGNORED_PATH)) fs.unlinkSync(IGNORED_PATH); }
        else fs.writeFileSync(IGNORED_PATH, backup, 'utf8');
      } catch (e) {}
      server.close();
    });
});
