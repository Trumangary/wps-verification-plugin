'use strict';
/**
 * install.js —— 将校对助手注册到本机 WPS（jsplugins.xml 模式）
 *
 * 原理：wpsjs 框架在 WPS 启动时读取
 *   %APPDATA%\kingsoft\wps\jsaddons\jsplugins.xml
 * 其中 <jspluginonline> 节点声明在线加载项，url 指向本地服务的静态托管地址。
 *
 * 行为：
 *  - 若 jsplugins.xml 不存在则新建；存在则保留其他节点，仅更新本插件节点（幂等）。
 *  - 写操作前自动备份原文件为 .bak。
 *  - node install.js         安装（含自动配置 oem.ini 启用 jsapi）
 *  - node install.js --remove 卸载（移出本插件节点及 oem.ini 配置）
 *
 * 重要：官方文档要求 oem.ini 必须有 [Support] JsApiPlugin=true 才会加载加载项。
 * 本脚本会调用 configure-oem.js 自动完成该项配置。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const JSPLUGINS_DIR = path.join(APPDATA, 'kingsoft', 'wps', 'jsaddons');
const TARGET = path.join(JSPLUGINS_DIR, 'jsplugins.xml');
const PLUGIN_NAME = 'wps-proofreader';
const PLUGIN_URL = 'http://127.0.0.1:36666/';

function buildNode(attrs) {
  return `  <jspluginonline name="${attrs.name}" type="${attrs.type}" url="${attrs.url}"${attrs.debug ? ` debug="${attrs.debug}"` : ''} customDomain=""/>`;
}

function removePlugin(xml) {
  // 移除 name 为本插件的 jspluginonline 节点（单行）
  return xml.replace(/^\s*<jspluginonline\s+[^>]*name=["']wps-proofreader["'][^>]*\/?>\s*\r?\n?/gmi, '');
}

function install() {
  fs.mkdirSync(JSPLUGINS_DIR, { recursive: true });
  let xml = '';
  if (fs.existsSync(TARGET)) {
    xml = fs.readFileSync(TARGET, 'utf8');
    // 备份
    const bak = TARGET + '.bak';
    fs.writeFileSync(bak, xml);
    console.log('已备份原配置 →', bak);
  } else {
    xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<jsplugins>\n</jsplugins>\n';
  }

  // 幂等：先移除同名节点，再加入
  xml = removePlugin(xml);
  const node = buildNode({ name: PLUGIN_NAME, type: 'wps', url: PLUGIN_URL, debug: 'code' });
  if (/<\/jsplugins>/i.test(xml)) {
    xml = xml.replace(/<\/jsplugins>/i, node + '\n</jsplugins>');
  } else {
    xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<jsplugins>\n' + node + '\n</jsplugins>\n';
  }

  fs.writeFileSync(TARGET, xml, 'utf8');
  console.log('jsplugins.xml 已更新 →', TARGET);
  console.log('\n写入内容：\n' + xml);

  // 关键：配置 oem.ini 启用 jsapi 加载项（官方文档要求，否则功能区不显示）
  try {
    const { execFileSync } = require('child_process');
    execFileSync(process.execPath, [path.join(__dirname, 'configure-oem.js')], { stdio: 'inherit' });
  } catch (e) {
    console.warn('oem.ini 自动配置失败，请手动运行 node deploy/configure-oem.js（可能需要管理员权限）');
  }
  console.log('\n安装完成。请启动本地服务（start-service.cmd）后重启 WPS 使配置生效。');
}

function uninstall() {
  if (!fs.existsSync(TARGET)) { console.log('未找到 jsplugins.xml，无需卸载'); return; }
  let xml = fs.readFileSync(TARGET, 'utf8');
  const bak = TARGET + '.bak.uninstall';
  fs.writeFileSync(bak, xml);
  xml = removePlugin(xml);
  fs.writeFileSync(TARGET, xml, 'utf8');
  console.log('已卸载本插件节点 →', TARGET);
  console.log('备份 →', bak);
  try {
    const { execFileSync } = require('child_process');
    execFileSync(process.execPath, [path.join(__dirname, 'configure-oem.js'), '--remove'], { stdio: 'inherit' });
  } catch (e) { console.warn('oem.ini 回滚失败:', e.message); }
}

if (process.argv.includes('--remove')) uninstall();
else install();
