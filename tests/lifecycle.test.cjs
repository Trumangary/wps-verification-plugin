'use strict';
/** 生命周期绑定单元测试：wps.exe 检测解析 + 随 Word 启停退出逻辑（注入式，不依赖真实 tasklist）。 */
process.env.WPS_PROOFREADER_NOLOG = '1'; // 测试不写 service.log
const { isWpsRunningFromTasklist, startWpsLifecycle } = require('../local-service/server.js');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name); }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  // PASS 1: tasklist 输出解析
  ok('1a 命中 wps.exe → true', isWpsRunningFromTasklist('wps.exe                      20172 Console                    1    255,560 K') === true);
  ok('1b 无任务（英文）→ false', isWpsRunningFromTasklist('INFO: No tasks are running which match the specified criteria.') === false);
  ok('1c 无任务（中文乱码/空）→ false', isWpsRunningFromTasklist('') === false && isWpsRunningFromTasklist(null) === false);
  ok('1d 其他进程不误判', isWpsRunningFromTasklist('wpscloudsvr.exe    1234 Console') === false);

  // PASS 2: WPS 运行中不退出；关闭后（grace 内）触发 'WPS 已关闭'
  {
    const exits = [];
    let running = true;
    startWpsLifecycle({
      check: async () => running,
      onExit: (reason) => exits.push(reason),
      intervalMs: 30, goneGraceMs: 60, neverSeenExitMs: 60000,
    });
    await sleep(120); ok('2a WPS 运行期间不触发退出', exits.length === 0);
    running = false;
    await sleep(250);
    ok('2b WPS 关闭后触发自动退出', exits.length === 1 && exits[0] === 'WPS 已关闭');
    await sleep(120);
    ok('2c 退出只触发一次', exits.length === 1);
  }

  // PASS 3: 从未见过 WPS → 到时退出（误启动兜底）
  {
    const exits = [];
    startWpsLifecycle({
      check: async () => false,
      onExit: (reason) => exits.push(reason),
      intervalMs: 30, goneGraceMs: 30, neverSeenExitMs: 150,
    });
    await sleep(400);
    ok('3a 未检测到 WPS 超时自动退出', exits.length === 1 && /未检测到 WPS/.test(exits[0]));
  }

  // PASS 4: 短暂闪断（grace 内恢复）不退出
  {
    const exits = [];
    let running = true;
    startWpsLifecycle({
      check: async () => running,
      onExit: (reason) => exits.push(reason),
      intervalMs: 30, goneGraceMs: 200, neverSeenExitMs: 60000,
    });
    await sleep(80);
    running = false;
    await sleep(60);
    running = true; // 闪断恢复
    await sleep(250);
    ok('4a 闪断恢复不触发退出', exits.length === 0);
  }

  console.log(`\n${pass}/${pass + fail} 项断言通过。`);
  process.exit(fail ? 1 : 0);
})();
