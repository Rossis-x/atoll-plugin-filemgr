# 文件管理

把 Atoll（3.0+）变成随手可用的本地工作台：支持 **全盘索引搜索与多盘符浏览**、**多格式即时预览**、**左侧暂存中转站与子灵动岛**、**官方同款液态玻璃与壁纸构图外观**，以及 **GitHub 抽屉（本机 GitHub 桌面端软件管理）** 与 **多 Agent 会话产物 / JSON 清理 / 脚本汇总库**。

## 功能

### 全盘浏览 + 即时预览

- **盘符直达与记忆恢复**：顶部盘符栏直接列出本机所有磁盘（带容量使用条与横向滚动），自动记忆上次浏览的目录、文件与预览文件夹，Atoll 收起后再次进入无感续接。
- **单击预览 / 再点进入**：单机文件夹先在下方或右侧预览区展示其中所有文件，再次点击（或双击）才进入该目录；表头「名称」左侧提供返回上一级向上箭头。
- **全盘实时检索**：内置自编 Rust 列式全盘索引侧车（`arke-index-cli.exe`，支持 `ext:` / `type:` / `drive:` 过滤与 `ReadDirectoryChangesW` 增量监听），索引缓存严格隔离在插件专属 `tmp/arke-index/` 目录，异常时自动回退 Everything 本地 HTTP 或内置并发扫描。
- **丝滑框选与拖入暂存**：基于内容坐标与 GPU 合成层的高刷框选（支持 `Ctrl` 反选、`Shift` 区间连选、`Ctrl+A` 全选、`Esc` 取消、边缘平滑自动滚动），选中项可直接拖入左侧暂存栏分组。
- **多格式预览**：Markdown 渲染、图片（含灯箱缩放）、Office 文本抽取（原生解析 docx / xlsx / pptx）、ZIP 压缩包内容树、代码行号与纯文本。

### 文件暂存（中转站）与子灵动岛

- 支持文件/文件夹拖入暂存、分组折叠管理、拖出到桌面/资源管理器/聊天软件、复制路径或复制为文件。
- 可按需开启子灵动岛外部浮窗（遵循 Atoll 外部原生窗口 Hook，页内提供开关并随插件停用自动清理）。

### GitHub 抽屉与多 Agent 产物

- **GitHub 抽屉**：自动发现本机安装的 GitHub 桌面端软件，支持运行状态检测、免 API 限流的 Release 新版本检查（支持仓库迁移 301/302 自动跟随）、独立进程启动与安全关闭；暂存栏展开时自动切换为简略视图（项目名、仓库、启动/关闭），收起后呈现完整管理视图。
- **Agent 产物**：本地只读分析 Antigravity / Claude Code / Codex / DSH 会话产物，提供分级无用 JSON 清理（进回收站）与标准 `SKILL.md` 脚本归档库。

### 外观与液态玻璃

- 对齐 Atoll 官方插件（`atoll.clash` / `atoll.magpie`）液态玻璃规范，跟随 `data-dock-theme` 与 `--dock-*` 变量，支持壁纸实时构图预览、分区域玻璃预设与 `prefers-reduced-transparency` / `prefers-reduced-motion` / `forced-colors` 无障碍降级。

## 安全与合规边界

- **存储隔离**：所有配置保存在插件命名空间 `.plugin.jassdingk.filemgr/config/`，全盘索引二进制缓存保存在 `.plugin.jassdingk.filemgr/tmp/arke-index/`，不读写其他插件或宿主凭据，不包含硬编码个人目录路径。
- **行为契约**：`behaviors.autostart` 显式声明为 `false`（无独立常驻网关自启），不依赖 `ATOLL_PLUGIN_AUTOSTART`。
- **子进程范围**：按需启动随包自编全盘索引侧车（`arke-index-cli.exe`，MIT，随插件停用自动终止）、原生文件/文件夹选择框（`pick-folder.ps1` / `pick-files.ps1`）、剪贴板与回收站脚本（`clip.ps1` / `recycle.ps1`）、以及用户明确点击后的桌面软件启停（统一拦截 Windows 核心系统进程、Atoll 宿主、Magpie 与 Mihomo 网关）。
- **页面沙箱与网络边界**：页面运行在宿主沙箱（零外链、零 `innerHTML`、零 `prefers-color-scheme`）；网络能力（`network`）仅用于本机 `127.0.0.1` Everything 探测以及用户主动触发 GitHub 抽屉检查更新时只读访问 `github.com` / `api.github.com`（零令牌、绝不读取用户推送密钥）。

## 开发与构建

```bash
npm run build
# 产物
#   dist/jassdingk.filemgr.atoll-plugin  ← 可直接用 Atoll「从文件安装」装上验证
#   dist/filemgr/                        ← 开发加载目录
```

## 参考项目与致谢

- **宿主与官方插件**：[Fish-under-sea/Atoll](https://github.com/Fish-under-sea/Atoll)（原版 Node SDK、浏览器桥与外部原生窗口 Hook）、[Fish-under-sea/Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)（官方液态玻璃规范与开发者指南）
- **文件浏览、索引与预览**：[Koimsurai/Arke](https://github.com/Koimsurai/Arke)、[voidtools Everything](https://www.voidtools.com/)、[files-community/Files](https://github.com/files-community/Files)、[QL-Win/QuickLook](https://github.com/QL-Win/QuickLook)
- **GitHub 桌面端管理**：[JadnK/CodeDeck](https://github.com/JadnK/CodeDeck)、[ImranR98/Obtainium](https://github.com/ImranR98/Obtainium)
