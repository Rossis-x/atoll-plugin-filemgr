# 文件管理 · Atoll 插件

把 Atoll 变成随手可用的本地工作台：支持 **全盘索引搜索与多盘符浏览**、**文件夹单击预览与多格式即时预览**、**左侧暂存中转站与子灵动岛**、**官方同款液态玻璃与壁纸构图外观**，以及 **GitHub 抽屉（本机 GitHub 桌面端软件管理）** 与 **多 Agent 会话产物 / JSON 清理 / 脚本汇总库**。

插件 id `jassdingk.filemgr`，npm 包名 `atoll-plugin-filemgr`，宿主 API 1，**适配 Atoll 3.0+（兼容 FISH Dock ≥ 2.3.4）**。

## 功能

### 全盘浏览 + 即时预览

- **本机盘符栏**：工具栏左移对齐，下方直接列出本机全部磁盘盘符与容量条，支持显式横向滑动条与鼠标滚轮横滚切换磁盘。
- **单击预览 / 再点进入**：单击文件夹先在下方或右侧预览区展示其中所有文件，再次点击（或双击）才进入该目录；表头「名称」左侧提供向上箭头一键返回上一级。
- **浏览位置记忆**：自动记忆上次打开的盘符、文件与单击预览文件夹，Atoll 收起后再次进入无感续接。
- **全盘实时搜索索引**：内置列式全盘索引引擎（`arke-index-cli.exe`），支持 `ext:` / `type:` / `drive:` 语法过滤与实时文件系统变更监听，异常时自动回退本地 Everything HTTP 或内置并发扫描。
- **高刷丝滑框选与拖入暂存**：内容坐标系 + GPU 合成层框选，支持边缘平滑自动滚动、`Ctrl` 反选、`Shift` 区间连选、`Ctrl+A` 全选、`Esc` 取消、单击收拢多选，选中项可直接整批拖入左侧暂存栏分组。
- **多格式预览**：Markdown 渲染、图片（PNG / JPEG / GIF / WebP / BMP / AVIF / ICO / SVG，含灯箱缩放）、Office 文本抽取（原生解析 docx / xlsx / pptx，无需安装 Office）、ZIP 压缩包内容树、代码行号、纯文本与二进制兜底。
- **灵活排布**：外层三栏（可折叠暂存栏 | 分隔条 | 浏览预览区），内层支持上下/左右双排布、列表/缩略图网格视图、递归分类筛选（文件夹 / 图片 / 文档 / 代码 / 压缩包）与常用文件夹收藏置顶。

### 文件暂存（中转站）与子灵动岛

- 拖入文件或文件夹即加入暂存区，也支持按钮/右键批量加入。
- **子灵动岛（按需开启）**：遵循 Atoll 外部原生窗口 Hook 规范，首次安装默认关闭，可在暂存栏顶栏按需开启；开启后在主岛胶囊左侧显示暂存数量小球，点击展开等宽长条，主岛展开/收起/全屏时自动避让。
- **分组与拖出**：支持多分组折叠管理与隔离、直接拖出到桌面/资源管理器/聊天软件、复制路径、复制为文件、去重与清空。

### 外观与液态玻璃

- 与 Atoll 官方插件（`atoll.clash` / `atoll.magpie`）保持同一套外观配置体系：跟随宿主 `data-dock-theme` 与 `--dock-*` 变量，支持自定义壁纸与实时构图预览（`cover` / `contain`、缩放与位移微调）、分区域液态玻璃预设与精调（`main` / `overlay` / `control`），并提供 `prefers-reduced-transparency` / `prefers-reduced-motion` / `forced-colors` 降级。

### GitHub 抽屉与多 Agent 产物

- **顶栏三标签切换**：`文件浏览` | `GitHub 抽屉` | `Agent 产物`，共享外观皮肤与左侧暂存栏。
- **GitHub 抽屉**：自动发现本机从 GitHub 部署的桌面端软件，实时检测运行状态与本地 PE 版本号，采用免 API 限流的 Release 重定向 + Atom 源检查更新（支持仓库更名/迁移 301/302 自动跟随），支持独立启动、安全关闭客户端、定位目录与自定义增删编辑。
  - **简略 / 完整双视图联动**：左侧暂存栏展开时自动切换为简略视图（仅展示项目名、GitHub 仓库、启动与关闭），收起暂存栏后即时恢复完整管理视图。
- **多 Agent 会话产物管理**：本地免锁只读分析 **Antigravity / Claude Code / Codex / DSH** 会话日志，支持按会话或文件反查产物、三档分级 **无用 JSON 清理**（保护核心配置，清理一律进 Windows 回收站可还原），以及 **有用脚本汇总库**（一键归档生成 `SKILL.md` + `INDEX.md` + `manifest.json`）。

## 安装

### 方式一：直接下载安装包（推荐，不需要 Node）

去 [Releases](../../releases/latest) 下载 **`jassdingk.filemgr.atoll-plugin`**，然后在 Atoll 里：

**设置 → 插件 → 从文件安装** → 选中刚下载的文件 → 重启 Atoll。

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

两种产物都由 `tools/build.mjs` 一次生成。`sdk/` 里带的 `bridge.js` 与 `plugin.mjs` 来自宿主官方原版 SDK，打包时会分别拷到包根目录的 `bridge.js` 和 `plugins/filemgr/sdk.mjs`。

## 安全与边界说明

- **路径安全**：文件浏览与 GitHub 桌面软件配置均严格拒绝 UNC 网络路径，客户端启动仅允许本机 `.exe` / `.lnk`。
- **子进程范围**：按需启动随包全盘索引侧车（`arke-index-cli.exe`，随插件停用自动终止）、原生文件/文件夹选择框（`pick-folder.ps1` / `pick-files.ps1`）、剪贴板与回收站脚本（`clip.ps1` / `recycle.ps1`），以及用户明确确认后的桌面客户端启动/关闭（统一拦截 Windows 核心系统进程、Atoll 宿主、Magpie 与 Mihomo 网关）。
- **页面沙箱与网络边界**：页面运行在宿主沙箱（零外部 CDN、零 `innerHTML`、零 `prefers-color-scheme`）；`network` 能力仅用于本机 `127.0.0.1` Everything 探测与用户主动触发 GitHub 抽屉检查更新时只读访问 `github.com` / `api.github.com`（零令牌、绝不读取用户推送密钥）。
- **大文件保护**：单次文本预览上限 800 KB、目录条目上限 2000 条、Office 文件上限 200 MB，超限自动截断提示。

## 存储

- 插件配置与偏好（布局、上次浏览路径与预览目录、暂存条目与分组、固定目录、外观壁纸与液态玻璃、脚本库设置、GitHub 桌面软件列表）保存在 `.plugin.jassdingk.filemgr/config/`。
- 全盘索引二进制缓存独立隔离在 `.plugin.jassdingk.filemgr/tmp/arke-index/`。

## 目录结构

```
plugins/filemgr/
  backend.mjs          后端入口：命令路由、生命周期管理与帧体积兜底
  index-sidecar.mjs    全盘索引侧车通信桥（NDJSON + 缓存目录隔离）
  arke-index-cli.exe   列式全盘搜索索引侧车（Rust 单文件二进制）
  preview.mjs          目录树 / 分类筛选 / 文本 / 图片 / Office / ZIP 读取
  stash.mjs            暂存区数据与拖出服务
  appearance.mjs       液态玻璃预设与壁纸构图模型
  appearance-store.mjs 外观偏好读写与持久化
  github-apps.mjs      GitHub 桌面软件发现、301 重定向更新检查与启停管理
  ports.mjs            关键系统与宿主进程保护校验
  agent-sessions.mjs   多 Agent 会话产物扫描与无用 JSON 分级识别
  script-library.mjs   有用脚本汇总库归档与 SKILL.md / INDEX.md / manifest.json 生成
  page.html            单入口主页面结构（顶栏三标签 + 暂存栏 + 浏览预览区）
  boot.js              单入口双形态引导（自动识别外部子灵动岛窗口并切换 DOM）
  page.js              主页面逻辑（盘符栏、单击预览、框选、暂存、外观设置）
  ports-ui.js          GitHub 抽屉前端视图（简略 / 完整双视图联动）
  agent-ui.js          多 Agent 会话产物、JSON 清理与脚本库前端视图
  panel.js             子灵动岛逻辑（形态切换、计数、chips、拖入高亮）
  icons.js             内联 SVG 图标库（零外链、纯 DOM 创建）
  dock.css / page.css / stash.css / filemgr.css / extra-views.css / subisland.css
  pick-folder.ps1 / pick-files.ps1 / FolderPicker.ps1 / clip.ps1 / recycle.ps1
  README.md            打包进 .atoll-plugin 包根目录的插件说明页
sdk/
  browser/bridge.js    宿主注入页面的桥（官方原版 SDK）
  node/plugin.mjs      后端 SDK（官方原版 SDK）
tools/
  build.mjs            打 .atoll-plugin 发行包与开发目录
  build-npm.mjs        生成 dist/npm 发布目录
bin/
  fish-dock-filemgr.mjs  npm 全局命令：校验 + 安装 / 卸载插件
```

## 更新记录

### 1.5.1

- **新增**：内置列式全盘实时索引引擎（`arke-index-cli.exe`）、本机全盘符栏（含横向滑动条与滚轮横滚）、文件夹单击预览 / 再点进入、表头「名称」左侧返回上级向上箭头、浏览位置与预览文件夹记忆恢复、高刷 GPU 框选（支持 `Ctrl`/`Shift`/`Ctrl+A`/`Esc`/边缘自动滚动/单击收拢）、GitHub 抽屉简略/完整双视图联动与仓库迁移 301/302 自动跟随、子灵动岛默认按需开启。
- **移除**：移除「本机端口」页面、顶部「打开文件夹」按钮与多目录标签页、盘符栏「全部磁盘」按钮、搜索框多余原生清除按钮以及废弃的 `panel.html`。

### 1.5.0

- 新增 GitHub 桌面端软件管理与单入口双形态子灵动岛收敛。

### 1.4.0

- 顶栏新增多标签切换，新增多 Agent 会话产物视图（覆盖 Antigravity / Claude Code / Codex / DSH）、三档无用 JSON 清理与 `SKILL.md` 脚本汇总库。

### 1.3.0

- 迁移包名与仓库至 `atoll-plugin-filemgr`，适配 Atoll 3.0 宿主与 `.atoll-plugin` 打包格式；引入内联 SVG 图标库、列表/网格切换、上下/左右双排布与官方同款液态玻璃外观系统。

### 1.2.0 / 1.2.1

- 子灵动岛改为插件自管外部窗口（事件驱动唤醒、同窗双形态补间动画与主岛占位避让）。

## 参考项目与灵感来源

本插件在全盘索引、文件浏览 UI、灵动岛暂存托盘、即时预览、GitHub 软件管理与多 Agent 会话产物分析的设计中，参考了以下开源项目与工具的思路（除 `sdk/` 目录按 MIT 保留宿主原版 SDK 外，其余前后端均为独立实现）：

- **宿主生态**：[Fish-under-sea/Atoll](https://github.com/Fish-under-sea/Atoll)（原 FISH-Dock，官方 SDK 与窗口 Hook）、[Fish-under-sea/Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)（官方液态玻璃规范与开发者指南）、[voidtools Everything](https://www.voidtools.com/)
- **全盘索引与现代文件管理**：[Koimsurai/Arke](https://github.com/Koimsurai/Arke)、[files-community/Files](https://github.com/files-community/Files)、[spacedriveapp/spacedrive](https://github.com/spacedriveapp/spacedrive)、[sxyazi/yazi](https://github.com/sxyazi/yazi)、[QL-Win/QuickLook](https://github.com/QL-Win/QuickLook)
- **灵动岛暂存托盘**：[TheBoredTeam/boring.notch](https://github.com/TheBoredTeam/boring.notch)、[kobaltgit/StashIt](https://github.com/kobaltgit/StashIt)、[hasnain7abbas/DigitalShelf](https://github.com/hasnain7abbas/DigitalShelf)
- **GitHub 桌面软件管理**：[JadnK/CodeDeck](https://github.com/JadnK/CodeDeck)、[ImranR98/Obtainium](https://github.com/ImranR98/Obtainium)
- **Agent 会话产物分析**：[Yijia-Zhou/session-analyzer](https://github.com/Yijia-Zhou/session-analyzer)、[agsoft/claude-history-viewer](https://github.com/agsoft/claude-history-viewer)、[anaypaul/claude-session-visualizer](https://github.com/anaypaul/claude-session-visualizer)

## 许可

MIT。`sdk/` 下的两个文件来自 [Fish-under-sea/Atoll](https://github.com/Fish-under-sea/Atoll)（MIT），保留原作者版权。
