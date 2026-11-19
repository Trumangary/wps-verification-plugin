'use strict';
/** 以完全分离的子进程启动本地服务，脱离当前 shell 生命周期。 */
const { spawn } = require('child_process');
const path = require('path');

const proj = path.resolve(__dirname, '..');
const server = path.join(proj, 'local-service', 'server.js');
const log = path.join(__dirname, '..', '..', '_proof', 'server-running.log');
const fs = require('fs');
const out = fs.openSync(log, 'a');
const err = fs.openSync(log + '.err', 'a');

const child = spawn(process.execPath, [server], {
  cwd: proj,
  detached: true,
  stdio: ['ignore', out, err],
  env: { ...process.env },
});
child.unref();
console.log('服务已分离启动，PID:', child.pid);
