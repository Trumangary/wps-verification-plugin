# WPS 校对助手（wps-proofreader）

针对 **WPS 2019 专业增强版（11.8.6.11825，本机版本）** 的标点与错别字校验加载项。采用「本地规则引擎 + 可选云端 AI」双引擎架构，全系自建，不依赖 WPS 365 商业化 API。

## 一、架构

```
┌─────────────────────────┐         ┌───────────────────────────────┐
│  WPS 文字（jsapi 加载项） │  HTTP   │  本地服务 127.0.0.1:36666      │
│  ├─ Ribbon「校对助手」tab │ ──────► │  ├─ /ping        健康检查      │
│  ├─ main.js（仅高亮着色） │         │  ├─ /api/check-text 规则校验   │
│  └─ 任务窗格（3 标签页）   │ ◄────── │  ├─ /api/check-file 文件校验   │
└─────────────────────────┘  JSON   │  ├─ /api/ai        语义校对    │
                                    │  └─ 静态托管（加载项网页/图标）  │
                                    └──────────┬────────────────────┘
                                               │ 可选
                                    ┌──────────▼────────────┐
                                    │ 硅基流动 SiliconFlow   │
                                    │ Qwen2.5-7B-Instruct   │
                                    └───────────────────────┘
```

- **单例复用**：加载项启动先 `/ping`，端口占用即视为服务存活，直接复用；否则由宿主自动拉起。
- **加载项加载机制（实测结论）**：WPS 2019 的 jsapi 加载项只能通过 `oem.ini → [Server] JSPluginsServer` 指向的 **HTTP 地址**加载，加载项清单与 `ribbon.xml` 均由本地服务 36666 托管；`file:///` 本地目录两种节点写法均无效（已实测）。因此服务必须先于 Word 就绪、且常驻 —— 这是「选项卡消失」问题的唯一根因。
- **开机自启实现**（v1.5.4）：Startup 目录脚本 `wps-proofreader-host.vbs` 与 HKCU Run 键双路冗余，均以隐藏窗口方式启动宿主（无窗口、无闪窗）；脚本首行 `On Error Resume Next`，任何异常都静默，不在开机时弹窗。单实例改用**本地端口 36665 占位**判定，不再依赖 PID 文件——Windows 会复用 PID，残留锁曾使宿主启动后立即静默退出。
- **常驻后台**（v1.5.2，重要）：宿主 `local-service/host.js` 常驻无窗口，**始终保证本地服务在线**。原因：加载项清单（`jsplugins.xml` / `ribbon.xml`）由该服务托管，必须在 Word 创建文档窗口前就可访问；服务若随 Word 退出，下次打开 Word 会出现「选项卡时有时无」（v1.5.0/v1.5.1 的真实缺陷）。如需恢复「随 Word 关闭而退出」，把 `config.json` 的 `lifecycle.exitWithWord` 设为 `true`（此时失效 1 分钟强制结束）。
- **全程无窗口**（v1.5.1）：服务以 `CREATE_NO_WINDOW` 方式在后台静默运行，**不显示任何 CMD 窗口**；运行状态与 AI 进度写入 `local-service/service.log`，需要查看时双击 `查看后台状态.cmd`（只读窗口，关闭不影响服务）。
- **默认离线**：规则引擎默认开启、不联网；AI 校对需显式点击且配置密钥后才触发。

## 二、目录结构

```
wps-proofreader/
├─ local-service/            # 本地服务
│  ├─ server.js              # HTTP 服务 + 静态托管（生命周期绑定 wps.exe）
│  ├─ host.js                # 常驻管家（无窗口，保持服务在线；可选随 Word 退出）
│  ├─ service.log            # 服务运行日志 + AI 进度（无窗口时的唯一状态出口）
│  ├─ docx-parser.js         # docx 解析与字符位置映射
│  ├─ rules.js               # GB/T 15834 规则引擎（13 类规则）
│  ├─ ai.js                  # 硅基流动 AI 补位
│  └─ config.json            # 运行配置（端口、AI 密钥）
├─ addon/public/             # WPS 加载项（发布根，由服务托管）
│  ├─ index.html             # 加载项入口
│  ├─ ribbon.xml             # 自定义功能区
│  ├─ js/main.js             # 前端逻辑（wps API 交互）
│  ├─ js/format-check.js     # 会议文件格式规范检查（读取段落/字体/行距等）
│  ├─ icons/                 # 5 个功能图标
│  ├─ taskpane/index.html    # 任务窗格（3 标签页）
│  └─ jsplugins.xml          # 加载项清单模板
├─ deploy/
│  ├─ install.js             # 注册/卸载加载项（含自动配置 oem.ini）
│  ├─ register-host.js       # 注册/注销宿主开机自启（--now 立即启动 / --remove 注销）
│  ├─ configure-oem.js       # 配置 oem.ini 启用 jsapi（关键！）
│  ├─ start-service.cmd      # 启动本地服务（单例，绝对路径定位 Node）
│  ├─ 诊断加载.cmd           # 双击即可闭环验证加载（Node 包装器）
│  ├─ spawn-detached.js      # 分离进程启动服务
│  ├─ verify-load.js         # 加载项加载闭环验证
│  └─ gen-icons.js           # 图标生成器（纯标准库）
├─ 静默启动.vbs              # ★ 日常入口：双击零窗口启动后台宿主
├─ 一键启动.cmd              # 备用入口：注册宿主并隐藏启动（成功即退出，无输出）
├─ 查看后台状态.cmd          # 按需查看服务与 AI 进度（只读窗口）
└─ tests/                    # 规则引擎/服务/前端 harness 测试
```

## 三、安装与启动（一次性配置已完成，日常只需启动）

### ⚠️ 重要：所有 `.js` 脚本必须用 Node 执行，禁止双击

双击 `.js` 会被 Windows Script Host 用 JScript 引擎打开，报 `800A03EA JavaScript 编译错误`（不认识 `const`/`require`）。**日常使用只双击 `.cmd` 文件**；`.js` 仅供命令行调用。

### 日常使用（推荐）

首次部署后，日常**直接打开 Word 即可**，无需任何操作：宿主随登录自动运行并保持服务在线，关闭 Word 后服务继续待命（无窗口、无托盘），下次打开 Word 选项卡立即出现。

若需手动启动（例如刚重启、宿主未随登录运行）：双击根目录 **`静默启动.vbs`**（零窗口）或 `一键启动.cmd`（成功时也是一闪即退，无输出）。

想确认后台是否在工作：双击 **`查看后台状态.cmd`**，窗口内实时滚动 `service.log`，显示端口状态与 `[ai] 进度 xx%` 行；关闭该窗口不影响服务。

### 一次性安装配置（本机已完成，仅供重装参考）

1. **一键注册**：命令行执行 `node deploy/install.js`
   - 写入 `%APPDATA%\kingsoft\wps\jsaddons\jsplugins.xml`，声明 `jspluginonline` 节点。
   - **自动配置 oem.ini**（关键）：追加 `[Support] JsApiPlugin=true`、`JsApiShowWebDebugger=true` 与 `[Server] JSPluginsServer=http://127.0.0.1:36666/jsplugins.xml`。
     > ⚠️ 这是加载项显示的前提。WPS 官方文档明确要求此开关，**缺少它功能区不会出现加载项选项卡**——本机初次未显示即为此因。修改前自动备份为 `oem.ini.bak-wps-proofreader`，且仅追加、不改动原有加密配置。
   - 幂等：重复执行不产生重复节点/配置段，保留第三方加载项。
2. **Node 路径**：本机 node **不在系统/用户持久 PATH**，仅在 WorkBuddy 会话中临时注入。因此所有 `.cmd` 均使用 `%USERPROFILE%\.workbuddy\binaries\node\versions\...\node.exe` 并带目录扫描兜底，双击即可用，无需配置环境变量。

> 卸载：命令行执行 `node deploy/install.js --remove`（同时回滚 oem.ini 配置）。

> 排错验证：双击 `deploy/诊断加载.cmd`（**不要双击 verify-load.js**）。它会在同一进程内启动服务→重启 WPS→打印服务收到的请求日志。若看到 `GET /jsplugins.xml`、`GET /ribbon.xml`、`GET /index.html`、`GET /js/main.js` 四条请求，即证明加载项已被 WPS 成功加载。把该日志发给技术支持可精确定位。

## 四、使用

> **按钮图标（v1.4.3 引入设计稿，v1.4.4 修复取图方式）**：每个功能按钮均有专属图标——全文校对（放大镜+勾）、AI语义校对（机器人）、格式规范检查（标尺）、清除校对标记（橡皮擦）、结果面板（分栏窗口）、关于（信息 i）。图标为设计稿（蓝色线性风格，32×32 RGBA PNG）：源图归档于 `deploy/icon-src/`，由 `deploy/import-icons.py` 导入（自动裁除透明边距并居中），输出至 `addon/public/icons/`；`deploy/gen-icons.js` 自 v1.4.3 起停用，请勿运行以免覆盖设计稿图标。图标通过 ribbon.xml 的 `getImage="GetImage"` 回调返回**相对路径**（如 `icons/check.png`，解析根为 jsplugins.xml 的 url）加载。**WPS 2019 jsapi 不识别 `<button image="...">` 属性**，必须用回调；且返回值**不能是绝对 URL / file URI / data URI**——WPS 会把它当相对路径拼接请求（实测产生 `GET /http://127.0.0.1:36666/icons/ai.png` 这种畸形地址），加载失败即显示「?」占位图（见排错表）。改过图标后须完全退出 WPS 再重启（WPS 会缓存 ribbon 与脚本，index.html 的 `?v=` 版本号用于破缓存）。

| 按钮 | 功能 |
|---|---|
| **全文校对** | 规则引擎扫描全文，问题字符按严重程度标红/标黄**高亮着色**（v1.4.0 起**不写批注**）；问题详情与建议完整同步到右侧任务窗格。 |
| **AI语义校对** | 固定调用 Qwen/Qwen2.5-7B-Instruct 校对语病与同音错别字；双 Key 轮换容灾；面板顶部实时显示进度。 |
| **格式规范检查** | 依据会议文件格式要求，检查标题/正文字体字号行距、层级标题、页边距、落款、附件等（页码问题已按需求忽略，不检查）。 |
| **清除校对标记** | 清除本文档全部校对标记（高亮着色），不改动文档中已有的任何批注（本插件自 v1.4.0 起不创建批注）。v1.4.2 起由「清除高亮」更名，功能不变。 |
| **结果面板** | 打开/关闭任务窗格。窗格含「全部问题 / 分类 / AI建议」三标签，支持按类型筛选；点击卡片定位到文档对应位置。 |
| **点选自动改正** | 面板每条问题带勾选框与「改正」按钮：单条改正、Shift 范围勾选、拖拽框选多条、**全选**后「改正所选」一键批量替换。文本类改正从后往前执行避免位置漂移，清除对应高亮并刷新列表。**格式类问题支持自动调整**（v1.4.7）：字体/字号/对齐/行距/首行缩进、页边距、标题后插空行；落款与成文时间内容需人工确定，不提供自动调整。 |
| **忽略问题** | 每条问题带「忽略」按钮，选中多项后点「忽略所选」：清除该项高亮（**不改原文**），并写入本地忽略清单。清单按「规则码＋原文＋上下文」生成指纹，后续全文校对/AI 校对自动过滤同类问题，不再提示。面板顶部显示已忽略数量，可「清空忽略清单」恢复全部提示。忽略清单存于 `local-service/ignored.json`（不入库）。 |
| **关于** | 查看版本与本地服务状态。 |

**规则引擎检查项（13 类）**：半角标点、半角括号/引号、重复标点、成对标点不匹配、汉字间多余空格、负值表述矛盾、双重否定、常见易错词（截止/截至、政财等）、数字区间连接号、重复词、全角数字字母、段末缺标点。

### 格式规范检查项（9 类）
读取 WPS 文档对象属性（段落字体/字号/对齐/行距、页边距、页脚），不依赖本地服务：

| 检查项 | 要求 |
|---|---|
| 标题字体/字号 | 2号方正小标宋（22磅） |
| 标题对齐/行距 | 居中；固定值32磅 |
| 标题与正文间距 | 空一行 |
| 正文字体/字号/行距 | 3号仿宋（16磅）；固定行距 28-32 磅（区间内均可，已取消“每页22行”检查） |
| 一级标题 | “一、二、三……” + 3号黑体 |
| 二级以下标题 | “（一）”“1、”“(1)” + 3号楷体 |
| 页边距 | 上 3.5cm、下 3cm、左右 2.5cm（±2pt 容差） |
| 页码 | （已忽略，不检查） |
| 落款/成文时间 | 行文机关全称或简称 + 右下角阿拉伯数字日期 |
| 附件 | 正文后注明顺序和名称；附件首页左上角“附件N”（3号楷体、顶格） |

> 属性无法读取时自动跳过该项，避免误报。格式问题在结果面板「格式」筛选中查看。

## 五、启用 AI 语义校对（可选）

编辑 `local-service/config.json`：

```json
{
  "ai": {
    "enabled": true,
    "apiKey": "sk-主密钥",
    "apiKeys": ["sk-主密钥", "sk-备用密钥"],
    "model": "Qwen/Qwen2.5-7B-Instruct",
    "baseURL": "https://api.siliconflow.cn/v1",
    "enableThinking": false
  }
}
```

- 密钥在 https://cloud.siliconflow.cn 注册获取。`apiKey` 为主 Key，`apiKeys` 为可选备用列表；主 Key 认证失败（401/403）或网络失败时自动切换备用 Key。当前已配置 2 个 Key。
- **模型在代码层固定**：AI 功能只调用 `Qwen/Qwen2.5-7B-Instruct`，`config.json` 的 `model` 字段不再生效（仅作展示）。如需更换模型，修改 `local-service/ai.js` 的 `FIXED_MODEL` 常量。
- 未配置或配置错误时，AI 模块自动降级跳过，不影响规则校对。
- 分块并发（每块约 800 字、并发 3），单块 **60 秒超时**，网络失败最多重试 4 次（退避 0.5s/1s/2s/4s）。Qwen2.5-7B 单次完整校对实测约 25 秒。
- **代理注意**：若系统设置了 HTTP/HTTPS 代理且该代理不通，宿主 `host.js` 拉起服务时会清空代理环境变量（`一键启动.cmd` 同样处理），确保直连 SiliconFlow。实测直连约 0.6 秒响应，经工作区代理则 10 秒超时。
- **实时进度**：服务端 `GET /api/ai/status` 暴露分块进度与心跳百分比；前端每 0.7 秒轮询并在任务窗格顶部显示进度条（0%→缓动至 90%，完成后 100%），证明任务未卡死。AI 结果会先写入面板，再执行高亮定位。服务控制台窗口同步以单行实时显示 AI 进度（`[ai] 进度 xx% …`），并在任务开始/结束打印摘要。
- **命令通道**：`POST /api/command` 由任务窗格提交请求，`GET /api/command` 由主加载项每 600ms 轮询领取（领取即清空队列）。`{action:'fix', indices:[...]}` 改正文本；`{action:'ignore', indices:[...]}` 忽略问题（清标记、不改原文）。因 WPS 2019 任务窗格 `postMessage` 不可达，改用本地服务做双向中转。
- **忽略清单接口**：`GET /api/ignored` 查询、`POST /api/ignored`（`{items:[问题对象]}`）批量写入、`DELETE /api/ignored` 清空。指纹 = 规则码 + 原文 + 上下文前后 10 字，落盘于 `local-service/ignored.json`（不入库）。`check-text`/`check-file`/`ai` 返回结果前自动按指纹过滤，响应含 `ignoredCount`。
- 提示词强制要求 `original`/`suggestion`/`type`/`reason` 四个英文键；解析器同时兼容模型偶尔返回的中文字段名（错误内容/正确内容等）与尾随逗号。

## 六、验证与测试

```bash
npm test                          # 串联全部测试
node tests/addon-harness.cjs      # 前端 jsapi 内存桩测试（12 项）
node tests/ignored.test.cjs       # 忽略清单端到端（5 项）
node tests/install-check.js       # 安装幂等性/共存验证
```

实测结果：
- 规则引擎单元测试 **10/10 通过**。
- 前端 harness **13/13 通过**（回调导出、6 按钮专属图标 getImage、选区联动、仅高亮着色、结果推送、清除校对标记、格式检查、批注功能移除校验、自动改正、忽略命令、格式自动调整）。
- 忽略清单端到端 **5/5 通过**（写入、幂等、过滤、持久化、清空）。
- 格式检查 **9/9 通过**（合规文档零告警、标题/正文（页码已忽略）、层级标题、附件、落款、正文固定行距28-32边界、页边距上3.5/下3/左右2.5cm、每页行数已取消、自动调整描述符完整性）。
- 用此前校对的经济运行汇报原文做真实回测，规则引擎检出 8 处错误，全部命中人工校对确认项（连接号 3、负增长 2、半角逗号 1、截止/截至 1、政财 1），**零误报**。
- 安装脚本幂等性与多插件共存验证通过。

## 七、排错

| 现象 | 原因与处理 |
|---|---|
| **按钮图标显示为「?」占位符**（本机已遇） | WPS 2019 的 `getImage` 返回值会被当作**相对加载项根 URL 的路径**拼接请求，不支持绝对 URL / file URI / base64 data URI：实测绝对 URL `http://127.0.0.1:36666/icons/ai.png` 产生畸形请求 `GET /http://127.0.0.1:36666/icons/ai.png`（404 → 占位图），base64 则完全不请求。修复：`GetImage` 只返回纯相对路径（`icons/check.png`），且不带查询串。服务日志（`[req] GET ...`）可直接判定 WPS 实际请求了什么。 |
| **点按钮弹 `Error: arguments error at <anonymous>:1:79`**（本机已遇） | WPS 2019 ribbon `onAction` 有三条硬约束：① 必须接收 `control` 参数；② 必须同步 `return true`（官方社区明确：不返回 true 就报错）；③ 调用栈内不得出现 async/Promise/fetch。已全部满足：同步壳接 `control` 并返回 true → `setTimeout` 派发 → 内部仅用 `XMLHttpRequest`。静态资源加 `Cache-Control: no-store`，入口脚本/taskpane URL 加版本号参数（当前 `?v=1.5.4`）强制破缓存。若仍弹窗，说明 WPS 未完全退出或加载了缓存脚本，请彻底杀掉 wps.exe 后重新双击 `一键启动.cmd`。 |
| **全文校对提示检出 N 处但结果面板仍为 0**（本机已遇） | 任务窗格 `postMessage` 在 WPS 2019 中可能不可达。已增加服务端兜底通道：`/api/set-result` + `/api/last-result`，窗格每 1.5 秒轮询；同时窗格就绪后主动回呼补发。 |
| **高亮提示“因位置漂移未标记”**（本机已遇） | `Content.Text` 下标与 `Range` 位置口径不一致。已改为按「原文 + 前后文锚点」在文档中分段扫描定位，不再只依赖 ±2 位偏移。 |
| **改了代码但点击按钮仍是旧行为** | 服务缓存了旧代码。关闭 Word（服务随之自动退出）后重新打开，宿主自动拉起新代码；或结束占用 36666 的 node 进程，宿主 1 秒内重新拉起。 |
| **开机弹出「Windows Script Host：未结束的字符串常量」**（v1.5.4 已修复） | 自启 VBS 生成时多写了一个引号（四个应为三个），VB 字符串未闭合。修复：重新运行 `一键启动.cmd` 或 `静默启动.vbs`，会重写 Startup 脚本与项目内脚本；新版另加 `On Error Resume Next`，即便再出错也只静默失败、不弹窗。若弹窗仍在，删除 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\wps-proofreader-host.vbs` 后重新启动一次。 |
| **打开 Word 看不到「校对助手」选项卡**（本机反复遇到，已定论） | 两个必要条件缺一不可：**① 本地服务必须先于 Word 运行**——实测 WPS 2019 只认 `http(s)` 加载项，`file:///` 目录写法（`jspluginonline` 与 `jsplugin` 两种节点均试过）一律不加载，因此「把插件放进 Word 启动目录」这条路不通，只能靠服务常驻；**② 注册文件不能被改坏**——WPS 每次启动会把拉到的清单回写到 `%APPDATA%\kingsoft\wps\jsaddons\jsplugins.xml` 并优先读它，该文件缺条目或指向 `file://` 时选项卡永久消失（本机曾因实验被覆盖，v1.5.3 起宿主启动即自愈该文件）。排查顺序：双击 `查看后台状态.cmd` 看「本地服务/常驻宿主/开机自启」三行 → 未运行则双击 `静默启动.vbs` → **重开 Word**。首次部署后必须重启一次 WPS。 |
| **想确认后台服务/AI 是否在跑（v1.5.1 起不再有 CMD 窗口）** | 服务已改为全程静默后台运行，**不显示任何控制台窗口**，属正常。查看状态：双击 `查看后台状态.cmd`，实时显示端口监听状态与 `service.log` 尾部（含 `[ai] 进度 xx%` 行）。若端口未监听：打开 Word 会自动拉起；仍不行则双击 `静默启动.vbs` 手动拉起宿主。 |
| **双击 `.cmd` 中文乱码 / 窗口一闪而过**（本机已遇） | UTF-8+LF 写的批处理须用 **GBK+CRLF**（`chcp 936`），且标签须在顶层、不用括号块+延迟展开。已修复。 |
| **双击 `.js` 报 `800A03EA JavaScript 编译错误`**（本机已遇） | `.js` 被 Windows Script Host 用 JScript 打开所致。一律**双击 `.cmd`**（`一键启动.cmd` / `诊断加载.cmd`），不要双击 `.js`。`.js` 只能在命令行用 node 执行。 |
| **服务起不来 / 选项卡始终不显示**（本机已遇） | 本机 node **不在持久 PATH**，旧启动脚本用裸 `node` 命令失败。已修复为绝对路径定位。请用根目录 `一键启动.cmd`，内部已内置 node 绝对路径 + 目录扫描兜底。 |
| **WPS 无「校对助手」选项卡** | 三要素缺一不可：① `oem.ini` 有 `[Support] JsApiPlugin=true`（`node deploy/configure-oem.js`，已配置）；② 本地服务先启动；③ **完全退出 WPS 所有进程**后重启。双击 `deploy/诊断加载.cmd` 看服务日志是否收到 4 条资源请求即可定位。 |
| 点校对提示"本地服务未启动" | 打开 Word 时宿主会自动拉起服务。若未拉起：双击根目录 `一键启动.cmd` 注册宿主；若端口被占用，改 `config.json` 的 port 并同步改 jsplugins.xml 的 url 端口。 |
| **点“清除校对标记”后高亮仍在**（本机已遇） | 超长 Range 一次性清零可能失效、且 `alert` 会阻塞面板刷新。已处理：整段 + 500 字分块双重清高亮 + 先刷面板再弹提示。v1.4.0 起本插件不再创建批注，清除操作只针对高亮，不触碰文档中已有的任何批注。 |
| **AI 校对没有任何建议** | 三类根因均已处理：① 接口适配——原 20 秒超时短于模型响应（21~46 秒），已改 60 秒 + 重试；② 返回中文字段名被过滤，已兼容；③ 环境代理不通导致 `fetch failed`——`一键启动.cmd` 已让服务进程绕过代理直连。当前固定 Qwen2.5-7B-Instruct + 双 Key 容灾，端到端实测出建议。 |
| 部分位置未标色 | 文档与服务端文本存在字符差异时，代码会按原文+前后文锚点扫描定位；仍失败可先看任务窗格列表。 |
| AI 校对无反应 | 检查 config.json 的 apiKey 与 enabled；网络不可达时 AI 自动降级。 |

## 八、兼容性说明

- 已确认本机 WPS 2019 专业增强版具备 jsapi 运行时（jsapihttpserver.dll、kjsapipage.dll 等）。
- 官方说明：jsplugins.xml 模式支持 WPS 2019 分支，12.1.0.16910 起受限；本机 11.8.6.11825 不受影响。
- 宏功能仅 WPS 专业增强版支持，个人版不含开发环境——本机版本满足要求。

## 九、仓库托管与版本同步

- 仓库：`git@gitee.com:trumangary/wps-verification-plugin.git`（SSH 方式，需本机 Gitee 账户已配置公钥）。
- 脱敏策略：真实密钥 `local-service/config.json`、本机私有配置 `deploy/doc-path.txt`、临时日志 `_proof/` 均通过 `.gitignore` 排除；仓库只保留 `local-service/config.example.json` 占位模板。批处理使用 `%USERPROFILE%` 而非硬编码用户名；部署脚本自动探测 WPS 安装路径。
- 首次部署：复制 `local-service/config.example.json` 为 `local-service/config.json`，填入真实密钥；如需自动打开指定文档，将完整路径写入 `deploy/doc-path.txt`。
- **版本更新同步**：每次改完代码、升级 `server.js` 的 `SERVICE_VERSION` 后，双击根目录 **`一键同步.cmd`**。脚本会先执行脱敏扫描（检出密钥/本机路径即中止），再自动提交；提交后由 git hook 自动推送到 Gitee。
- 仅检查脱敏不提交：`node deploy/sync-repo.js --check`。推送日志见 `.git/auto-push.log`。
