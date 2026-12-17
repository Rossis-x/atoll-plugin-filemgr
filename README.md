# 文件管理 · Atoll / FISH Dock 插件

把 Atoll（原 FISH Dock）变成随手可用的本地工作台：支持 **目录浏览与多格式预览**、**左侧暂存中转站与子灵动岛**、**官方同款液态玻璃与壁纸构图外观**，以及 1.4.0 新增的 **本机端口可视化** 与 **多 Agent 会话产物 / JSON 清理 / 脚本汇总库**。

插件 id `jassdingk.filemgr`，npm 包名 `atoll-plugin-filemgr`，宿主 API 1，**适配 Atoll 3.0+（兼容 FISH Dock ≥ 2.3.4）**（用到 `dock.rect / reserve / release`、`windows.update` 的 `duration / easing`、`hitTest` 等通用窗口与外观 Hook 能力）。1.2.0 起子灵动岛改由插件自管外部窗口，需要宿主支持通用窗口 Hook。

## 功能

### 目录浏览 + 预览

- **目录浏览**：磁盘根目录、用户目录、桌面 / 文档 / 下载逐层进入；支持把文件 / 文件夹直接拖进面板。
- **预览**：Markdown 渲染、图片（PNG / JPEG / GIF / WebP / BMP / AVIF / ICO / SVG）、Office 文本抽取（docx 段落与标题、xlsx 多工作表、pptx 每页文字，原生解析 OOXML，不需要装 Office）、ZIP 压缩包内容树、代码高亮行号、纯文本与二进制兜底；支持空格/灯箱大屏预览与顶部元信息栏。
- **灵活布局与现代 UI**：外层三栏（可折叠暂存栏 | 分隔条 | 浏览预览区），内层支持上下/左右双排布、多目录标签页、列表/网格视图、递归分类筛选（图片 / 文档 / 代码 / 压缩包等）与内联 SVG 图标；分隔条拖动高度与布局偏好自动记忆。
- **框选与拖入暂存**：在列表里拖出选框可批量选中（Ctrl / Shift 点选切换），选中项直接拖到左侧暂存区即批量加入；拖到一半拖出列表会自动从「框选」切到「搬运」。
- **快速搜索与常用文件夹**：优先接入本地 Everything HTTP 服务实现秒搜（未启动时自动后台拉起，无 Everything 时回落内置并发遍历）；记住打开过的目录，浮层里快速跳转并支持置顶固定。

### 文件暂存（中转站）

- 拖入文件或文件夹即加入暂存区，也可以右键 / 按钮添加。
- **子灵动岛（1.2.0 起）**：主岛胶囊左侧常驻一个小球（显示暂存数量），点球展开成等宽胶囊的长条，点 `–`、按 `Esc`、点窗口外或悬停主岛都会收回小球。小球与长条是**同一个外部窗口**的两种形态（只改几何、带 200ms 补间），切换不闪断、拖入订阅不失效。
- **主岛变化即收球**：主岛展开 / 收起 / 进设置 / 全屏避让时小球自动关闭消失，回到顶部紧凑胶囊再重新出现，不会留在原地。
- 长条展开时向主岛登记占位（`dock.reserve`），主岛布局会让出空间，长条不压主岛内容。
- **分组**：暂存区支持多个分组标签，点击切换，标签可折叠；删除分组只走标签右侧的 ×。分组之间完全隔离，切组不会串条目。
- **拖出**：把暂存项直接拖到桌面、资源管理器、微信等外部程序。
- 复制路径、复制为文件、多选批量、去重、清空，偏好持久化。

### 外观与液态玻璃（1.3.0 起）

- 与 Atoll 官方插件（`atoll.clash` / `atoll.magpie`）保持同一套外观配置体系：支持自定义背景壁纸与实时构图预览（`cover` / `contain`、缩放与位移微调），以及分区域液态玻璃预设与独立调节（`main` / `overlay` / `control` 区域的 `fill` 与 `blur`）。

### 本机端口与多 Agent 产物（1.4.0 起）

- **顶栏三标签切换**：`文件浏览` | `本机端口` | `Agent 产物`，共享外观皮肤、右侧内置预览区与左侧暂存栏。
- **本机端口可视化与 GitHub 桌面软件管理（1.5.0 扩展）**：端口子视图提供纯 SVG 分类占比条、进程分组/端口列表切换、暴露面标识与安全结束进程；同页新增 **GitHub 桌面软件** 子视图，自动发现本机从 GitHub 部署的桌面端软件（如 Atoll / Prismux / Argus / Rayburst / BatteryHub / Pinokio / UniGetUI 等），实时检测运行状态与本地 PE 版本号，采用免 API 限流的 Release 重定向 + Atom 源对比最新版本，并支持自选启动、安全关闭客户端、在文件页打开目录与自定义增删编辑。
- **多 Agent 会话产物管理**：本地免锁直读 **Antigravity / Claude Code / Codex / DSH** 四家会话日志，支持按会话查看、按分类与文件视角反查、三档分级 **无用 JSON 清理**（强制保护核心配置文件，清理一律进入 Windows 回收站可还原），以及 **有用脚本汇总库**（跨会话提取用途摘要与参数提示，一键归档生成 `SKILL.md` + `INDEX.md` + `manifest.json` 供各 Agent Harness 直接复用）。

## 选择文件夹

「打开文件夹」默认调用 **Windows 原生文件夹选择框**（`pick-folder.ps1` + IFileOpenDialog），选完直接进入该目录。

宿主原本会在系统对话框抢走焦点时自动收起设置面板。插件只在**弹出对话框的那一刻**调用 `bridge.js` 的 `hold(true)`，选完（或取消/报错）立刻在 `finally` 里 `hold(false)` 放开——平时浏览、拖放都不锁，点面板外面照常能关。

宿主没有 `fish:hold` 能力（官方发行版 ≤ v1.2.3）时，插件自动回落到**内置自绘选择器**（用后端 `preview.tree` 逐层浏览），功能完整，只是不锁面板：

| 宿主 | 「打开文件夹」 | 面板锁定 |
|---|---|---|
| 自行编译、带 `fish:hold` 的宿主 | Windows 原生对话框 | 仅对话框期间临时锁定 |
| 官方发行版（≤ v1.2.3） | 内置选择器 | 不锁定 |

宿主侧要支持这条路，需要三处改动：

1. `sdk/browser/bridge.js` 暴露 `hold(on)` → `parent.postMessage({type:'fish:hold', ticket, on}, '*')`
2. `Wakuwaku/src/pet/extension-page.js` 收 `fish:hold` 写入 `record.hold`，并新增 `onHold(record, on)` 回调；`park()` / `enter()` / `retire()` 各自同步
3. `Wakuwaku/src/pet/settings.js` 维护 `pluginHold` 标志，`onBlur` 判定里加 `!pluginHold`

只改插件包、不重编译宿主时，插件自动走内置选择器，功能完整不缺。

## 安装

### 方式一：直接下载安装包（最省事，不需要 Node）

去 [Releases](../../releases/latest) 下载 **`jassdingk.filemgr.atoll-plugin`**，然后在 Atoll 里：

**设置 → 扩展 → 从文件安装** → 选中刚下载的文件 → 重启 Atoll。

不需要装 Node，不需要命令行。

### 方式二：npm 命令行

```bash
npm i -g atoll-plugin-filemgr
atoll-filemgr                # 校验 + 拷到宿主 packages 目录 + 写注册表（也兼容 fish-dock-filemgr 命令）
```

装完重启 Atoll 即可。需要 Node.js ≥ 18。其它子命令：

```bash
atoll-filemgr --dry-run      # 只校验包完整性，不写磁盘
atoll-filemgr --path         # 只打印 .atoll-plugin 路径，自己拖进宿主「从文件安装」
atoll-filemgr --uninstall    # 从宿主注册表移除本插件
```

### 方式三：从源码自己构建

```bash
npm install
npm run build
# 产物 dist/jassdingk.filemgr.atoll-plugin，用 Atoll 插件页的「从文件安装」装上
```

### 方式四：开发加载

```bash
npm run build
# 产物 dist/filemgr 就是一个完整的开发目录（含 plugin.json），交给 Atoll 开发加载即可
```

两种产物都由 `tools/build.mjs` 一次生成。`sdk/` 里带的 `bridge.js` 与 `plugin.mjs` 来自宿主官方原版 SDK，打包时会分别拷到包根目录的 `bridge.js` 和 `plugins/filemgr/sdk.mjs`——与官方 `tools/stage-development.mjs` 的做法一致。

## 说明

- 只读取路径白名单内的文件，路径解析后必须落在允许的根目录之下；文件浏览与 GitHub 桌面软件配置均严格拒绝 UNC 网络路径，且客户端启动仅允许本机 `.exe` / `.lnk`。
- 按需启动子进程范围：原生文件/文件夹选择框（`pick-folder.ps1` / `pick-files.ps1`）、剪贴板与回收站（`clip.ps1` / `recycle.ps1`）、本机端口与进程采集（`netstat` / `powershell`），以及用户明确确认后的结束进程与桌面客户端启动/关闭（统一拦截 Windows 系统进程、Atoll 宿主、Magpie 与 Mihomo 网关）。
- 页面运行在宿主沙箱里（`default-src 'none'`），零外部 CDN 依赖；PDF 与音视频不做内联播放，会提示用系统程序打开。
- 网络访问边界：本地搜索仅访问 `127.0.0.1` 的 Everything HTTP 服务；仅当用户在「GitHub 桌面软件」页主动触发「检查更新」时，由后端只读访问 `github.com` / `api.github.com` 获取公开 Release 信息（零令牌、绝不读取推送密钥）。
- 大文件保护：单次文本预览上限 800 KB、目录条目上限 2000 条、Office 文件上限 200 MB，超限会截断并给出提示，不会把插件进程撑死。

## 存储

偏好（布局、最近打开、额外根目录、暂存条目与分组、固定目录、外观壁纸与液态玻璃配置、脚本库设置、GitHub 桌面软件列表）保存在插件命名空间的 `config/` 目录下。

## 目录结构

```
plugins/filemgr/
  backend.mjs          后端入口：命令路由 + 帧体积兜底
  preview.mjs          目录树 / 分类筛选 / 文本 / 图片 / Office / ZIP 读取
  stash.mjs            暂存区数据与拖出服务
  appearance.mjs       液态玻璃预设与壁纸构图模型
  appearance-store.mjs 外观偏好读写与持久化
  ports.mjs            本机占用端口采集与安全进程管理
  agent-sessions.mjs   多 Agent 会话产物扫描与无用 JSON 分级识别
  script-library.mjs   有用脚本汇总库归档与 SKILL.md / INDEX.md / manifest.json 生成
  page.html            主页面结构（顶栏三标签 + 暂存栏 + 浏览预览区）
  page.js              主页面逻辑（浏览、预览、框选、暂存、外观设置、目录选择器）
  ports-ui.js          本机端口可视化前端视图
  agent-ui.js          多 Agent 会话产物、JSON 清理与脚本库前端视图
  icons.js             内联 SVG 图标库（零外链、纯 DOM 创建）
  page.css             布局与主题基础样式
  filemgr.css          浏览区、网格/列表视图与外观构图样式
  extra-views.css      三标签切换、端口可视化与 Agent 产物视图样式
  stash.css            暂存区与分组标签样式
  dock.css             与宿主共享的配色变量
  panel.html           子灵动岛页面（球 / 长条同一窗口的两种形态）
  panel.js             子灵动岛逻辑（形态切换、计数、chips、拖入高亮）
  pick-folder.ps1      原生文件夹对话框（内联 C#）
  pick-files.ps1       原生多文件对话框
  FolderPicker.ps1     原生对话框 C# 互操作辅助
  clip.ps1             复制到剪贴板
  recycle.ps1          安全移入 Windows 回收站
  README.md            打包进 .atoll-plugin 包根目录的插件说明页
sdk/
  browser/bridge.js    宿主注入页面的桥（官方原版 SDK）
  node/plugin.mjs      后端 SDK（官方原版 SDK）
tools/
  build.mjs            打发行包 / 开发目录
bin/
  fish-dock-filemgr.mjs  npm 全局命令：校验 + 安装 / 卸载插件
```

## 更新记录

### 1.4.0（开发中）

- 顶栏新增三标签切换：`文件浏览` | `本机端口` | `Agent 产物`，与右侧预览区、左侧暂存栏无缝联动。
- 新增 **本机端口可视化**（`ports.mjs` / `ports-ui.js`）：分类占比统计、进程分组/端口列表双视图、命令行反查、监听暴露面标记与关键进程防误杀锁。
- 新增 **多 Agent 会话产物视图**（`agent-sessions.mjs` / `agent-ui.js` / `script-library.mjs`）：覆盖 Antigravity / Claude Code / Codex / DSH，内置三档无用 JSON 清理（进回收站）与标准 `SKILL.md` 规范的脚本汇总库。

### 1.3.0

- 迁移包名与仓库至 `atoll-plugin-filemgr`，全面适配 Atoll 3.0 宿主与 `.atoll-plugin` 打包格式。
- 完成 UI 与视觉架构升级：引入内联 SVG 图标库（`icons.js`）、多目录标签页、列表/网格切换、上下/左右双排布与递归分类筛选。
- 新增与 Atoll 官方插件同款的液态玻璃外观系统与壁纸实时构图预览（`appearance.mjs` / `appearance-store.mjs`）。
- 修复点击预览后滚动位置保持与启动路径恢复问题。

### 1.2.1

- 子灵动岛**唤醒明显加快**：主岛状态改为**事件驱动**（宿主 `dock` 的 `state` 事件，已在宿主侧去重），不再靠 250ms 轮询等状态；轮询降级为 1 秒兜底。收起仍然即时，唤醒从约 1.6 秒降到约 0.5 秒。
- **唤醒位置不再错位**：宿主在 stow 恢复后可能暂时不上报胶囊矩形，此时改用上次算好的屏幕绝对坐标（`anchor:'screen'`）一次摆准，不再落到主岛窗口左缘；冷启动会持续跟随胶囊滑入位置约 1.6 秒，最终稳定贴合。
- 开球方向加 80ms 去抖，避开收起/展开动画途中的瞬时 `compact`，不会再「闪一下又消失」。

### 1.2.0

- 子灵动岛改用**插件自管的单个外部窗口**（`windows.open` + `windows.update` + `fileDrop.subscribe`），球与长条是同窗两形态，切换只改几何并带 200ms `ease-out-cubic` 补间，不再关窗重开。
- 主岛状态变化（展开 / 收起 / 进设置 / 全屏避让）时小球自动关闭，回紧凑胶囊再重开；不随主岛长度变化实时移动。
- 长条展开时用 `dock.reserve` 向主岛登记占位，主岛布局让出空间。
- 命中测试 `hitTest` 只在长条展开时启用（球态不登记规则），避免宿主指针线程常驻 40ms 轮询。
- 框选改为**累积**语义：滚轮把行滚出视口后，之前框到的仍保留。
- 内置 SDK 更新到 FISH Dock v2.3.4 原版；`capabilities` 去掉已不需要的 `events`。
- **破坏性**：不再兼容 2.3.4 以下宿主。

## 参考项目与灵感来源

本插件在 UI 视觉架构、交互动线、灵动岛暂存托盘、即时预览、本机端口可视化以及多 Agent 会话产物分析等模块的设计与演进过程中，参考并借鉴了以下优秀开源项目与工具的思路（除 `sdk/` 目录按 MIT 保留宿主原版 SDK 副本外，本插件前后端均为零外部前端框架独立实现）：

### 宿主生态与底层能力

| 项目 | 参考模块 / 用途 |
| --- | --- |
| [Fish-under-sea/FISH-Dock](https://github.com/Fish-under-sea/FISH-Dock)（现 Atoll） | 宿主插件协议、`sdk/browser/bridge.js` 与 `sdk/node/plugin.mjs` 官方原版 SDK、子灵动岛窗口与占位 Hook |
| Atoll 官方插件（`atoll.clash` / `atoll.magpie`） | 同款外观菜单结构、分区域液态玻璃模型（`main` / `overlay` / `control` 区域的 `fill` / `blur` 预设）与壁纸构图交互 |
| [voidtools Everything](https://www.voidtools.com/) | 本地 HTTP 秒搜协议集成与后台静默拉起（`-startup`） |

### 现代文件管理 UI 与浏览体验

| 项目 | 参考模块 / 借鉴点 |
| --- | --- |
| [files-community/Files](https://github.com/files-community/Files) | 多目录标签页（Tabs）、列表 / 缩略图网格视图切换、图标化工具栏与右侧预览/详情区布局 |
| [spacedriveapp/spacedrive](https://github.com/spacedriveapp/spacedrive) | 暗色与毛玻璃视觉层次、克制的卡片边框与元数据信息条排版 |
| [aleksey-hoffman/sigma-file-manager](https://github.com/aleksey-hoffman/sigma-file-manager) / [kimlimjustin/xplorer](https://github.com/kimlimjustin/xplorer) | Web 前端原生桌面质感、常用目录快捷导航与多格式内联预览交互 |
| [B3llo/the-filebrowser](https://github.com/B3llo/the-filebrowser) / [mickael-kerjean/filestash](https://github.com/mickael-kerjean/filestash) | 轻量无重框架前端、高信息密度文件列表与免下载多格式内联预览思路 |
| [sxyazi/yazi](https://github.com/sxyazi/yazi) / [yorukot/superfile](https://github.com/yorukot/superfile) | 键盘流零延迟切换预览、清晰的多栏层级动线与批量选中状态条反馈 |

### 文件暂存区 / 灵动岛拖放托盘

| 项目 | 参考模块 / 借鉴点 |
| --- | --- |
| [TheBoredTeam/boring.notch](https://github.com/TheBoredTeam/boring.notch) | 灵动岛拖入暂存、文件卡片类型徽章与胶囊平滑展开/收起交互 |
| [kobaltgit/StashIt](https://github.com/kobaltgit/StashIt) | 多分组暂存架标签页管理、批量操作与失效条目处理思路 |
| [iamzub/Holdem](https://github.com/iamzub/Holdem) / [Regncreative/Wedge](https://github.com/Regncreative/Wedge) | 轻量「即拖即走」交互、清晰空状态引导与卡片悬浮快捷操作 |
| [hasnain7abbas/DigitalShelf](https://github.com/hasnain7abbas/DigitalShelf) | 桌面可视化文件中转站交互设计 |

### 即时文件预览（Quick Look）

| 项目 | 参考模块 / 借鉴点 |
| --- | --- |
| [QL-Win/QuickLook](https://github.com/QL-Win/QuickLook) / [Koimsurai/Arke](https://github.com/Koimsurai/Arke) | 空格大屏/灯箱预览、统一顶部元信息栏（大小 / 时间 / 外部打开 / 定位目录）、ZIP 压缩包内容树与代码结构化查看 |

### 本机占用端口可视化与 GitHub 桌面软件管理

| 项目 | 参考模块 / 借鉴点 |
| --- | --- |
| [mosyahi/mydevice](https://github.com/mosyahi/mydevice) | 常用开发端口自动识别高亮、按应用分组与一键结束占用进程 |
| [wisher567/Portpal](https://github.com/wisher567/Portpal) | 实时端口列表与可视化服务归属展示 |
| [alya-os/port-scanner](https://github.com/alya-os/port-scanner) | 反查进程完整命令行与所属项目目录，区分同名 `node.exe` / `python.exe` |
| [edisonaugusthy/PortKiller](https://github.com/edisonaugusthy/PortKiller) | 按进程/项目聚合视图，高亮区分 `127.0.0.1` 本地监听与 `0.0.0.0` 对外暴露 |
| [Mapika/portview](https://github.com/Mapika/portview) | 高可读性端口筛选视图与二次确认安全结束进程 |
| [JadnK/CodeDeck](https://github.com/JadnK/CodeDeck) | 桌面端项目卡片排版（收藏置顶、路径元数据、快捷操作）与 Windows 独立进程拉起模式 |
| [ImranR98/Obtainium](https://github.com/ImranR98/Obtainium) | GitHub Release 版本追踪、预发布版过滤、SemVer 对比与免 API 限流回退机制 |

### 多 Agent 会话产物与文件追踪

| 项目 | 参考模块 / 借鉴点 |
| --- | --- |
| [Yijia-Zhou/session-analyzer](https://github.com/Yijia-Zhou/session-analyzer) | 本地免上传解析多 Agent（Codex / Claude Code / DSH 等）会话日志并按会话归类产出 |
| [agsoft/claude-history-viewer](https://github.com/agsoft/claude-history-viewer) | File Timeline 文件视角反查（点击任意文件查看修改过它的历史会话） |
| [anaypaul/claude-session-visualizer](https://github.com/anaypaul/claude-session-visualizer) | 本地 JSONL 会话日志解析、分类统计与汇总视图 |
| [AkashAi7/What-Changed](https://github.com/AkashAi7/What-Changed) / [DamianEdwards/vsc-change-agent-watch](https://github.com/DamianEdwards/vsc-change-agent-watch) | 将 AI 编程 Agent 新建/修改文件与对应会话意图、时间线联动展示 |

## 许可

MIT。`sdk/` 下的两个文件来自 [Fish-under-sea/FISH-Dock](https://github.com/Fish-under-sea/FISH-Dock)（MIT），保留原作者版权。
