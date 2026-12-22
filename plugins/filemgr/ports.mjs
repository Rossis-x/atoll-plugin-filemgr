// 关键系统与宿主进程保护校验（供 GitHub 桌面端软件关闭操作复用，零外部依赖）。

const SYSTEM_PROC_NAMES = new Set([
  'system', 'idle', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe',
  'services.exe', 'lsass.exe', 'svchost.exe', 'winlogon.exe', 'spoolsv.exe',
  'explorer.exe', 'dwm.exe', 'fontdrvhost.exe', 'dashost.exe', 'sihost.exe',
  'searchhost.exe', 'taskhostw.exe', 'runtimebroker.exe', 'wmiprvse.exe',
  'msmpeng.exe', 'nissrv.exe', 'securityhealthservice.exe', 'memory compression',
])

const PROTECTED_APP_NAMES = new Map([
  ['atoll.exe', 'Atoll 宿主进程（请使用 Atoll 退出功能）'],
  ['prismux.exe', 'Prismux 宿主进程'],
  ['mihomo.exe', 'Clash 代理内核进程'],
  ['clash-verge.exe', 'Clash Verge 代理进程'],
  ['clash-verge-service.exe', 'Clash Verge 系统服务'],
  ['everything.exe', 'Everything 索引服务'],
])

export function checkProtection(pid, proc, opts = {}) {
  if (pid <= 4) return { protected: true, protectReason: 'Windows 内核关键进程' }
  if (pid === process.pid) return { protected: true, protectReason: '当前文件管理插件自身进程' }
  if (pid === process.ppid) return { protected: true, protectReason: '父宿主进程（Atoll）' }
  const lower = String(proc?.name || '').toLowerCase()
  if (SYSTEM_PROC_NAMES.has(lower)) return { protected: true, protectReason: `Windows 系统进程 (${proc.name})` }
  if (lower === 'atoll.exe' || lower === 'dsh-fish.exe') return { protected: true, protectReason: 'Atoll 宿主进程（请使用主岛/托盘退出功能）' }
  if (lower === 'mihomo.exe') return { protected: true, protectReason: 'Clash 代理内核进程' }
  if (lower === 'everything.exe') return { protected: true, protectReason: 'Everything 索引服务' }
  if (!opts.allowUserDesktopApps && PROTECTED_APP_NAMES.has(lower)) {
    return { protected: true, protectReason: PROTECTED_APP_NAMES.get(lower) }
  }
  if (/^magpie(?:[-._]|$)/i.test(lower)) return { protected: true, protectReason: 'Magpie 模型网关进程（防误断模型链）' }
  const cmd = String(proc?.cmdLine || '')
  if (/atoll\.magpie/i.test(cmd)) return { protected: true, protectReason: 'Atoll Magpie 模型网关（防误断模型链）' }
  if (/atoll\.clash/i.test(cmd)) return { protected: true, protectReason: 'Atoll Clash 代理插件' }
  if (/jassdingk\.filemgr/i.test(cmd)) return { protected: true, protectReason: '当前文件管理插件进程' }
  return { protected: false, protectReason: '' }
}
