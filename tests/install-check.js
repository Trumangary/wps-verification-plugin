'use strict';
/** 验证 install.js 的幂等性与多插件共存 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const TARGET = path.join(APPDATA, 'kingsoft', 'wps', 'jsaddons', 'jsplugins.xml');
const INSTALL = path.join(__dirname, '..', 'deploy', 'install.js');

// 注入一个第三方节点，验证共存
let xml = fs.readFileSync(TARGET, 'utf8');
if (!xml.includes('OtherPlugin')) {
  xml = xml.replace('</jsplugins>', '  <jspluginonline name="OtherPlugin" type="wps" url="http://127.0.0.1:9999/" customDomain=""/>\n</jsplugins>');
  fs.writeFileSync(TARGET, xml, 'utf8');
}
// 连续安装两次
execFileSync(process.execPath, [INSTALL], { stdio: 'ignore' });
execFileSync(process.execPath, [INSTALL], { stdio: 'ignore' });
const after = fs.readFileSync(TARGET, 'utf8');
const mine = (after.match(/wps-proofreader/g) || []).length;
const other = (after.match(/OtherPlugin/g) || []).length;
console.log('本插件节点数:', mine, '(期望 1)');
console.log('第三方节点数:', other, '(期望 1)');
console.log('结果:', mine === 1 && other === 1 ? 'PASS 幂等且共存' : 'FAIL');
console.log('\n最终内容:\n' + after);
