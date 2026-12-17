# 文件管理

把 Atoll（原 FISH Dock）变成随手可用的本地工作台：支持 **目录浏览与多格式预览**、**左侧暂存中转站与子灵动岛**、**官方同款液态玻璃与壁纸构图外观**，以及 **本机端口可视化** 与 **多 Agent 会话产物 / JSON 清理 / 脚本汇总库**。

## 功能

### 目录浏览 + 预览

- **目录浏览**：从磁盘根目录、用户目录、桌面 / 文档 / 下载逐层进入；支持把文件 / 文件夹直接拖进面板。
- **预览**：Markdown 渲染、图片（PNG / JPEG / GIF / WebP / BMP / AVIF / ICO / SVG）、Office 文本抽取（docx 段落与标题、xlsx 多工作表、pptx 每页文字，原生解析 OOXML，不需要装 Office）、ZIP 压缩包内容树、代码高亮行号、纯文本与二进制兜底；支持灯箱预览与元信息栏。
- **灵活布局与现代 UI**：外层三栏（可折叠暂存栏 | 分隔条 | 浏览预览区），内层支持上下/左右双排布、多目录标签页、列表/网格视图、递归分类筛选与内联 SVG 图标。
- **框选与拖入暂存**：在列表里拖出选框可批量选中（Ctrl / Shift 点选切换），选中项直接拖到左侧暂存区即批量加入；拖到一半拖出列表会自动从「框选」切到「搬运」。
- **快速搜索与常用文件夹**：优先接入 Everything HTTP 秒搜（无则内置并发遍历）；记住打开过的目录并支持置顶固定。

### 外观与液态玻璃

- 与 Atoll 官方插件（`atoll.clash` / `atoll.magpie`）保持同一套外观配置体系：支持壁纸实时构图预览及分区域液态玻璃预设与精调（`main` / `overlay` / `control`）。

### 本机端口与多 Agent 产物

- **本机端口与 GitHub 桌面软件**：端口分类占比统计、进程分组/端口列表双视图、命令行与目录反查、安全结束进程；同页内置 **GitHub 桌面端软件管理**（自动扫描本机已装的 GitHub 桌面端软件、实时运行状态检测、免 API 限流的 Release 新版本检测、自选启动与目录打开）。
- **Agent 产物**：本地免锁直读 Antigravity / Claude Code / Codex / DSH 会话日志，支持按会话或文件反查产物、三档分级无用 JSON 清理（进回收站）与一键归档标准 `SKILL.md` 脚本汇总库。

### 选择文件夹

「打开文件夹」默认调用 **Windows 原生文件夹选择框**（`pick-folder.ps1` + IFileOpenDialog），选完直接进入该目录。

宿主原本会在系统对话框抢走焦点时自动收起设置面板。插件只在**弹出对话框的那一刻**调用 `bridge.js` 的 `hold(true)`，选完（或取消/报错）立刻在 `finally` 里 `hold(false)` 放开——平时浏览、拖放都不锁，点面板外面照常能关。

宿主没有 `fish:hold` 能力（官方发行版 ≤ v1.2.3）时，插件自动回落到**内置自绘选择器**（用后端 `preview.tree` 逐层浏览），功能完整，只是不锁面板：

| 宿主 | 「打开文件夹」 | 面板锁定 |
|---|---|---|
| 自行编译、带 `fish:hold` 的宿主 | Windows 原生对话框 | 仅对话框期间临时锁定 |
| 官方发行版（≤ v1.2.3） | 内置选择器 | 不锁定 |

宿主侧要支持这条路，需要三处改动（都已在 `FISH-Dock` 上游以补丁形式验证过）：

1. `sdk/browser/bridge.js` 暴露 `hold(on)` → `parent.postMessage({type:'fish:hold', ticket, on}, '*')`
2. `Wakuwaku/src/pet/extension-page.js` 收 `fish:hold` 写入 `record.hold`，并新增 `onHold(record, on)` 回调；`park()` / `enter()` / `retire()` 各自同步
3. `Wakuwaku/src/pet/settings.js` 维护 `pluginHold` 标志，`onBlur` 判定里加 `!pluginHold`

只改插件包、不重编译宿主时，插件自动走内置选择器，功能完整不缺。

### 文件暂存（中转站）

- 拖入文件或文件夹即加入暂存区，也可以右键 / 按钮添加。
- **分组**：暂存区支持多个分组标签，点击切换，标签可折叠；删除分组只走标签右侧的 ×。
- **拖出**：把暂存项直接拖到桌面、资源管理器、微信等外部程序。
- 复制路径、复制为文件、多选批量、去重、清空，偏好持久化。

## 说明

- 只读取路径白名单内的文件，路径解析后必须落在允许的根目录之下；文件浏览与 GitHub 桌面软件配置均严格拒绝 UNC 网络路径，且桌面软件启动仅允许本机 `.exe` / `.lnk`。
- 按需启动子进程范围：原生文件/文件夹选择框（`pick-folder.ps1` / `pick-files.ps1`）、剪贴板与回收站操作（`clip.ps1` / `recycle.ps1`）、本机端口与进程采集（`netstat` / `powershell`）、以及用户明确点击确认后的进程结束或桌面客户端启动/关闭（统一拦截 Windows 核心系统进程、Atoll 宿主、Magpie 与 Mihomo 网关）。
- 页面运行在宿主沙箱里（`default-src 'none'`），零外部 CDN 依赖；PDF 与音视频不做内联播放，会提示用系统程序打开。
- 网络访问边界：文件搜索仅访问本机 `127.0.0.1` 的 Everything HTTP 服务；仅当用户在「GitHub 桌面软件」页面主动点击「检查更新」时，由后端只读访问 `github.com` / `api.github.com` 拉取公开 Release 标签（免令牌、不读取任何推送密钥）。

## 存储

偏好与数据（布局、最近打开、额外根目录、暂存分组、外观设置、脚本库设置、GitHub 桌面软件列表）保存在插件命名空间的 `config/` 目录下。

## 开发

```bash
npm run build
# 产物
#   dist/jassdingk.filemgr.atoll-plugin  ← 可直接用 Atoll「从文件安装」装上验证
#   dist/filemgr/                        ← 开发加载目录
```

## 参考项目与灵感来源

本插件在 UI 架构、灵动岛暂存托盘、即时预览、本机端口可视化与多 Agent 会话产物分析的设计中，参考了以下开源项目与工具的思路（除 `sdk/` 目录按 MIT 保留宿主原版 SDK 外，其余前后端均为独立实现）：

- **宿主与官方插件**：[Fish-under-sea/FISH-Dock](https://github.com/Fish-under-sea/FISH-Dock)（现 Atoll，原版 SDK 与窗口 Hook）、Atoll 官方插件 `atoll.clash` / `atoll.magpie`（液态玻璃与壁纸外观体系）、[voidtools Everything](https://www.voidtools.com/)（本地 HTTP 秒搜）
- **文件管理 UI 与浏览**：[files-community/Files](https://github.com/files-community/Files)、[spacedriveapp/spacedrive](https://github.com/spacedriveapp/spacedrive)、[aleksey-hoffman/sigma-file-manager](https://github.com/aleksey-hoffman/sigma-file-manager)、[kimlimjustin/xplorer](https://github.com/kimlimjustin/xplorer)、[B3llo/the-filebrowser](https://github.com/B3llo/the-filebrowser)、[mickael-kerjean/filestash](https://github.com/mickael-kerjean/filestash)、[sxyazi/yazi](https://github.com/sxyazi/yazi)、[yorukot/superfile](https://github.com/yorukot/superfile)
- **暂存托盘 / 灵动岛**：[TheBoredTeam/boring.notch](https://github.com/TheBoredTeam/boring.notch)、[kobaltgit/StashIt](https://github.com/kobaltgit/StashIt)、[iamzub/Holdem](https://github.com/iamzub/Holdem)、[Regncreative/Wedge](https://github.com/Regncreative/Wedge)、[hasnain7abbas/DigitalShelf](https://github.com/hasnain7abbas/DigitalShelf)
- **即时预览（Quick Look）**：[QL-Win/QuickLook](https://github.com/QL-Win/QuickLook)、[Koimsurai/Arke](https://github.com/Koimsurai/Arke)
- **本机端口可视化与 GitHub 软件启动管理**：[mosyahi/mydevice](https://github.com/mosyahi/mydevice)、[wisher567/Portpal](https://github.com/wisher567/Portpal)、[alya-os/port-scanner](https://github.com/alya-os/port-scanner)、[edisonaugusthy/PortKiller](https://github.com/edisonaugusthy/PortKiller)、[Mapika/portview](https://github.com/Mapika/portview)、[JadnK/CodeDeck](https://github.com/JadnK/CodeDeck)、[ImranR98/Obtainium](https://github.com/ImranR98/Obtainium)
- **Agent 会话产物分析**：[Yijia-Zhou/session-analyzer](https://github.com/Yijia-Zhou/session-analyzer)、[agsoft/claude-history-viewer](https://github.com/agsoft/claude-history-viewer)、[anaypaul/claude-session-visualizer](https://github.com/anaypaul/claude-session-visualizer)、[AkashAi7/What-Changed](https://github.com/AkashAi7/What-Changed)、[DamianEdwards/vsc-change-agent-watch](https://github.com/DamianEdwards/vsc-change-agent-watch)
