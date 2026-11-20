# WPS 校对助手 · 部署手册

适用于把本插件部署到**其他 Windows 机器**。开发机上的 `静默启动.vbs`、`一键启动.cmd` 都可以忘掉，只需按本文操作。

---

## 一、前提条件

| 项 | 要求 |
|---|---|
| 操作系统 | Windows 10 / 11（x64）；Windows 7 未验证 |
| WPS | **WPS Office 2019 专业版/政府版（11.8.x）**。插件依赖 `oem.ini` 的 jsapi 加载机制，WPS 个人免费版与 365 版机制不同，不保证可用 |
| Node.js | **无需安装**——部署包已内置便携运行时 `runtime\node.exe` |
| 权限 | 安装需**管理员**（要写 WPS 安装目录下的 `cfgs\oem.ini`）；日常使用不需要 |
| 网络 | 规则校对纯本地、不联网；AI 语义校对需能访问 `api.siliconflow.cn` |

---

## 二、包内容

```
wps-proofreader-<版本>\
├─ 安装.cmd                 ← 部署入口（右键“以管理员身份运行”）
├─ 卸载.cmd                 ← 卸载入口（同上）
├─ 静默启动.vbs             ← 手动拉起后台（装好后一般用不到）
├─ 查看后台状态.cmd         ← 排查用：端口 / 宿主 / 自启 / 日志
├─ README-部署.md           ← 本文
├─ VERSION.txt              ← 版本与打包信息
├─ runtime\node.exe         ← 便携 Node（目标机无需安装）
├─ node_modules\            ← jszip / fast-xml-parser（离线依赖）
├─ local-service\           ← 本地 HTTP 服务（127.0.0.1:36666）与规则引擎
├─ addon\public\            ← 加载项前端（ribbon / taskpane / 图标）
└─ deploy\                  ← 安装与自启脚本
```

---

## 三、部署步骤（三步）

### 1. 解压

把 zip 拷到目标机，解压到**固定且不含中文与空格的路径**，例如：

```
D:\Apps\wps-proofreader\
```

> 不建议放在 `C:\Program Files`（后续更新需再次提权）、桌面或下载目录（易被清理）。
> 该目录就是程序本体，**不要解压到临时目录后删除**。

### 2. 以管理员身份运行 `安装.cmd`

右键 → **以管理员身份运行**。脚本会自动：

1. 校验 Node 运行时与 WPS 是否就位
2. 生成 `local-service\config.json`（若不存在）
3. 写入加载项注册 `%APPDATA%\kingsoft\wps\jsaddons\jsplugins.xml`
4. 写入 `oem.ini` 三项关键配置（`JsApiPlugin` / `JsApiShowWebDebugger` / `JSPluginsServer`），并先备份为 `oem.ini.bak-wps-proofreader`
5. 注册开机自启（Startup 脚本 + HKCU Run 键，双路冗余）
6. 启动后台宿主，等待本地服务就绪

看到 `安装完成` 即成功。

### 3. 重启 WPS

**彻底退出** WPS（含托盘图标右键退出），再打开任意 Word 文档。功能区应出现 **「校对助手」** 选项卡。

> 首次部署必须重启一次：WPS 只在创建文档窗口时读取加载项清单。

---

## 四、配置 AI（可选）

AI 语义校对需要 SiliconFlow 的 API Key。规则校对不依赖它。

两种配置方式：

**方式一：安装时传入**

```
安装.cmd --key=sk-你的密钥
```

**方式二：直接编辑**

打开 `local-service\config.json`，把 `ai.apiKey` 与 `ai.apiKeys[0]` 换成真实 Key，保存后重跑一次 `静默启动.vbs`（或重启 WPS 后点任意按钮，服务会重读配置）。

> `config.json` 含明文密钥，**不要把它拷给别人或提交到代码仓库**。
> 本部署包内只有 `config.example.json`（占位符），不含任何真实密钥。

---

## 五、验证部署是否成功

1. 双击 **`查看后台状态.cmd`**，应看到三行：

   ```
   本地服务：运行中（端口 36666）
   常驻宿主：运行中（PID xxxx）
   开机自启：已注册开机自启
   ```

2. 打开 Word，功能区有「校对助手」选项卡
3. 随便写一句含错误标点的文字，点「文字校对」，右侧面板应列出问题并在正文高亮

---

## 六、日常使用

部署完成后**无需任何操作**：

- 开机 → 自启宿主 → 宿主拉起本地服务 → 服务常驻待命（无窗口、无托盘、无闪窗）
- 打开 Word → 选项卡直接出现
- 关闭 Word → 服务继续在线（这是刻意的：服务不在线时 WPS 会拉不到插件清单，导致选项卡时有时无）

如需让服务"随 Word 关闭而退出"，编辑 `local-service\config.json` 增加：

```json
"lifecycle": { "exitWithWord": true }
```

---

## 七、常见问题

| 现象 | 原因与处理 |
|---|---|
| 双击 `安装.cmd` 后窗口一闪而过 | 正常：成功时脚本会 `pause`，若确实闪退说明被安全软件拦截。改用命令行执行 `安装.cmd` 查看输出 |
| 提示「未找到 WPS（oem.ini）」 | WPS 可能装在非标准位置。设环境变量 `WPS_OEM_INI` 指向 `...\office6\cfgs\oem.ini` 后重跑安装 |
| 安装完成但 Word 无选项卡 | ① 确认 `查看后台状态.cmd` 显示服务运行中；② 彻底退出 WPS 重开；③ 看 `%APPDATA%\kingsoft\wps\jsaddons\jsplugins.xml` 是否有 `wps-proofreader` 节点且 url 为 `http://127.0.0.1:36666/` |
| oem.ini 写不进去 | 未以管理员运行，或 WPS 安装在受保护目录且被安全软件拦截。以管理员重跑；仍失败则按 README 手动添加 `[Support] JsApiPlugin=true` 与 `[Server] JSPluginsServer=...` |
| AI 校对报「未配置」 | `config.json` 里还是占位 Key，见第四节 |
| AI 校对超时 | 目标机无法访问 `api.siliconflow.cn`，或系统代理不通。插件走系统代理；可在 `config.json` 改 `ai.baseURL` 为可达网关 |
| 端口 36666 被占用 | 编辑 `config.json` 的 `port`，同时改 `deploy\configure-oem.js` 中 `JSPluginsServer` 的端口并重跑安装（两处必须一致） |
| 开机弹「Windows Script Host」错误 | 旧版本缺陷，v1.5.4 起已修复。删除 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\wps-proofreader-host.vbs` 后重跑安装 |

---

## 八、批量部署（多台机器）

安装器全部参数可由命令行驱动，适合脚本或组策略下发：

```
安装.cmd --key=sk-xxx           安装并写 Key
安装.cmd --skip-oem             只注册加载项，不改 oem.ini（无管理员时）
安装.cmd --no-autostart         不注册开机自启
安装.cmd --dry-run              只体检不改动（用于预检）
卸载.cmd                        卸载，保留配置
卸载.cmd --purge                卸载并删除配置与日志
```

典型批量流程：

1. 在一台机器上解压并配置好 `config.json`（含 Key）
2. 把该 `config.json` 与整个目录打包，分发到各机同一路径
3. 各机以管理员身份执行 `安装.cmd --skip-oem`（若 oem.ini 已集中配置过）
4. 统一重启 WPS

---

## 九、更新与卸载

**更新**：解压新版本覆盖原目录（保留 `local-service\config.json` 与 `ignored.json`），再以管理员重跑 `安装.cmd`，然后重启 WPS。

**卸载**：右键 `卸载.cmd` → 以管理员身份运行。它会停进程、移除 `jsplugins.xml` 节点、注销自启、回滚 `oem.ini`（恢复备份内容）；加 `--purge` 同时删除配置与日志。完成后整个目录可直接删除。

---

## 十、已知限制（如实说明）

1. **仅验证 WPS 2019 专业版 11.8.x**：加载项依赖 `oem.ini` 的 jsapi 机制，WPS 2019 个人版/新版 365 是否生效未测试。
2. **加载项只能走 HTTP**：实测 `file:///` 本地目录写法 WPS 不加载，因此必须由本地服务托管清单，服务必须先于 Word 运行。这是"常驻后台"设计的原因。
3. **oem.ini 会被 WPS 升级覆盖**：WPS 大版本升级后需重跑 `安装.cmd`。
4. **单用户**：注册写入当前用户（`%APPDATA%` 与 HKCU）。多用户共用一台机器时，每个用户需各自安装一次（oem.ini 部分只需一次）。
