// 本机占用端口采集与进程安全管理（Windows 优先，零外部依赖）。
import { execFile, spawn } from 'node:child_process'
import path from 'node:path'

const KNOWN_PORTS = new Map([
  [47213, { cat: 'ai', label: 'Atoll 宿主 API' }],
  [3425, { cat: 'ai', label: 'Magpie 网关 (旧端口)' }],
  [3426, { cat: 'ai', label: 'Atoll Magpie 网关' }],
  [7890, { cat: 'ai', label: 'Clash 混合代理' }],
  [7895, { cat: 'ai', label: 'FISH Dock Clash 代理' }],
  [7896, { cat: 'ai', label: 'Atoll Clash 代理' }],
  [7897, { cat: 'ai', label: 'Clash Verge 代理' }],
  [9090, { cat: 'ai', label: 'Clash API 控制器' }],
  [9097, { cat: 'ai', label: 'Clash Verge 控制器' }],
  [9099, { cat: 'ai', label: 'Atoll Clash 控制器' }],
  [11434, { cat: 'ai', label: 'Ollama 本地模型' }],
  [1234, { cat: 'ai', label: 'LM Studio' }],
  [8188, { cat: 'ai', label: 'ComfyUI' }],
  [7860, { cat: 'ai', label: 'Gradio / WebUI' }],
  [3000, { cat: 'dev', label: 'Web Dev (3000)' }],
  [3001, { cat: 'dev', label: 'Web Dev (3001)' }],
  [4173, { cat: 'dev', label: 'Vite Preview' }],
  [4321, { cat: 'dev', label: 'Astro Dev' }],
  [5000, { cat: 'dev', label: 'Web / Flask' }],
  [5173, { cat: 'dev', label: 'Vite Dev' }],
  [5174, { cat: 'dev', label: 'Vite Dev (5174)' }],
  [8000, { cat: 'dev', label: 'HTTP / Python Dev' }],
  [8080, { cat: 'dev', label: 'HTTP Proxy / Dev' }],
  [8081, { cat: 'dev', label: 'HTTP Dev (8081)' }],
  [8888, { cat: 'dev', label: 'Jupyter / Dev' }],
  [9222, { cat: 'dev', label: 'Chrome DevTools' }],
  [3306, { cat: 'db', label: 'MySQL' }],
  [5432, { cat: 'db', label: 'PostgreSQL' }],
  [6333, { cat: 'db', label: 'Qdrant' }],
  [6379, { cat: 'db', label: 'Redis' }],
  [8123, { cat: 'db', label: 'ClickHouse' }],
  [9200, { cat: 'db', label: 'Elasticsearch' }],
  [27017, { cat: 'db', label: 'MongoDB' }],
  [135, { cat: 'system', label: 'Windows RPC' }],
  [139, { cat: 'system', label: 'NetBIOS' }],
  [445, { cat: 'system', label: 'SMB 文件共享' }],
  [3389, { cat: 'system', label: '远程桌面 RDP' }],
  [5040, { cat: 'system', label: 'Windows CDPSvc' }],
  [5353, { cat: 'system', label: 'mDNS' }],
  [5355, { cat: 'system', label: 'LLMNR' }],
  [7680, { cat: 'system', label: 'Windows 传递优化' }],
])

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

const AI_PROC_RE = /atoll|magpie|mihomo|clash|prismux|ollama|antigravity|claude|codex|dsh|mcp|vllm|lm-?studio/i
const DEV_PROC_RE = /^(node|bun|deno|python|python3|pythonw|py|go|cargo|rustc|java|javaw|ruby|php|dotnet|vite|esbuild|webpack|tsx|uvicorn|gunicorn|nginx|caddy|httpd|apache)(\.exe)?$/i
const DB_PROC_RE = /^(postgres|mysqld|mariadbd|redis-server|mongod|dockerd|com\.docker\.backend|wslrelay|qdrant|clickhouse|meilisearch)(\.exe)?$/i

function execFileAsync(file, args, timeout = 6000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 12 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout
        err.stderr = stderr
        reject(err)
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') })
      }
    })
  })
}

function parseAddress(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  if (s.startsWith('[')) {
    const close = s.indexOf(']')
    if (close < 0) return null
    const host = s.slice(1, close).replace(/%\d+$/, '')
    const port = Number(s.slice(close + 2))
    if (!Number.isInteger(port) || port <= 0) return null
    return { addr: host, port, family: 'IPv6' }
  }
  const idx = s.lastIndexOf(':')
  if (idx < 0) return null
  const host = s.slice(0, idx)
  const port = Number(s.slice(idx + 1))
  if (!Number.isInteger(port) || port <= 0) return null
  return { addr: host, port, family: 'IPv4' }
}

function exposureOf(addr) {
  const a = String(addr || '').toLowerCase()
  if (a === '127.0.0.1' || a === '::1' || a === 'localhost') return 'local'
  if (a === '0.0.0.0' || a === '::' || a === '*') return 'exposed'
  return 'lan'
}

export function parseNetstatOutput(text, includeUdp = true) {
  const rows = []
  const establishedByPidPort = new Map()
  const lines = String(text || '').split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    const proto = (parts[0] || '').toUpperCase()
    if (proto === 'TCP' && parts.length >= 5) {
      const local = parseAddress(parts[1])
      const state = parts[3].toUpperCase()
      const pid = Number(parts[4])
      if (!local || !Number.isInteger(pid) || pid < 0) continue
      if (state === 'LISTENING') {
        rows.push({ proto: 'TCP', addr: local.addr, port: local.port, family: local.family, state, pid })
      } else if (state === 'ESTABLISHED') {
        const key = `${pid}:${local.port}`
        establishedByPidPort.set(key, (establishedByPidPort.get(key) || 0) + 1)
      }
    } else if (includeUdp && proto === 'UDP' && parts.length >= 4) {
      const local = parseAddress(parts[1])
      const pid = Number(parts[3])
      if (!local || !Number.isInteger(pid) || pid < 0) continue
      rows.push({ proto: 'UDP', addr: local.addr, port: local.port, family: local.family, state: 'BOUND', pid })
    }
  }
  return { rows, establishedByPidPort }
}

async function queryProcessesWin32() {
  const map = new Map()
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$p = Get-CimInstance Win32_Process | Select-Object ProcessId, Name, ExecutablePath, CommandLine, WorkingSetSize;',
    'if ($null -eq $p) { "[]" } else { $p | ConvertTo-Json -Compress -Depth 2 }',
  ].join(' ')
  try {
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], 7000)
    const raw = stdout.trim()
    if (raw) {
      const parsed = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        if (!item || !Number.isInteger(Number(item.ProcessId))) continue
        const pid = Number(item.ProcessId)
        map.set(pid, {
          pid,
          name: String(item.Name || ''),
          exePath: String(item.ExecutablePath || ''),
          cmdLine: String(item.CommandLine || ''),
          memBytes: Number(item.WorkingSetSize) || 0,
        })
      }
      return map
    }
  } catch { /* 回退 tasklist */ }

  try {
    const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], 6000)
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const cols = line.match(/"([^"]*)"/g)
      if (!cols || cols.length < 2) continue
      const name = cols[0].slice(1, -1)
      const pid = Number(cols[1].slice(1, -1))
      const memStr = cols[4] ? cols[4].slice(1, -1).replace(/[^\d]/g, '') : ''
      if (Number.isInteger(pid)) {
        map.set(pid, { pid, name, exePath: '', cmdLine: '', memBytes: memStr ? Number(memStr) * 1024 : 0 })
      }
    }
  } catch { /* 留空回退 */ }
  return map
}

function inferWorkDir(exePath, cmdLine) {
  const cmd = String(cmdLine || '')
  // 优先从命令行里找脚本/入口文件所在的项目目录（如 node "F:\foo\bar\backend.mjs"）
  const matches = cmd.match(/(?:"([A-Za-z]:\\[^"]+)"|([A-Za-z]:\\[^\s"']+))/g) || []
  const exeLower = String(exePath || '').toLowerCase()
  for (const m of matches) {
    const clean = m.replace(/^"|"$/g, '')
    if (!clean || clean.toLowerCase() === exeLower) continue
    if (/\\(node|python|pwsh|powershell|cmd|conhost|bash)\.exe$/i.test(clean)) continue
    const ext = path.extname(clean)
    if (ext) return path.dirname(clean)
    return clean
  }
  if (exePath) return path.dirname(exePath)
  return ''
}

function classifyPort(port, proc) {
  const name = String(proc?.name || '')
  const cmd = String(proc?.cmdLine || '')
  const exe = String(proc?.exePath || '')
  const known = KNOWN_PORTS.get(port)

  // 命令行/进程命中 AI 或代理生态优先识别
  if (/atoll\.magpie/i.test(cmd)) return { cat: 'ai', label: 'Atoll Magpie 网关' }
  if (/atoll\.clash|mihomo/i.test(cmd) || /^mihomo\.exe$/i.test(name)) {
    return { cat: 'ai', label: known ? known.label : 'Clash 代理内核' }
  }
  if (/jassdingk\.filemgr/i.test(cmd)) return { cat: 'ai', label: 'Atoll 文件管理插件' }
  if (/prismux/i.test(name) || /prismux/i.test(exe)) return { cat: 'ai', label: 'Prismux 服务' }
  if (/atoll\.exe$/i.test(name)) return { cat: 'ai', label: known ? known.label : 'Atoll 宿主' }

  if (known) return known
  if (AI_PROC_RE.test(name) || AI_PROC_RE.test(cmd)) return { cat: 'ai', label: 'AI / 代理服务' }
  if (DB_PROC_RE.test(name)) return { cat: 'db', label: '数据库 / 容器' }
  if (SYSTEM_PROC_NAMES.has(name.toLowerCase()) || proc?.pid <= 4) return { cat: 'system', label: '系统服务' }
  if (DEV_PROC_RE.test(name)) return { cat: 'dev', label: '开发服务' }
  if (port >= 3000 && port <= 9999) return { cat: 'dev', label: '应用服务' }
  return { cat: 'other', label: '其他服务' }
}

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

export async function scanPorts(opts = {}) {
  const started = Date.now()
  const includeUdp = opts.includeUdp !== false
  if (process.platform !== 'win32') {
    return {
      scannedAt: Date.now(),
      elapsedMs: Date.now() - started,
      summary: { total: 0, listeningTcp: 0, boundUdp: 0, exposed: 0, byCategory: { ai: 0, dev: 0, db: 0, system: 0, other: 0 } },
      ports: [],
      byProcess: [],
      note: '当前系统暂不支持 Windows netstat 端口扫描',
    }
  }

  const [nsRes, procMap] = await Promise.all([
    execFileAsync('netstat', ['-ano'], 6000),
    queryProcessesWin32(),
  ])

  const { rows, establishedByPidPort } = parseNetstatOutput(nsRes.stdout, includeUdp)

  // 去重同 proto + port + pid + addr
  const seen = new Set()
  const ports = []
  const byCategory = { ai: 0, dev: 0, db: 0, system: 0, other: 0 }
  let listeningTcp = 0
  let boundUdp = 0
  let exposed = 0

  for (const r of rows) {
    const dedupKey = `${r.proto}|${r.port}|${r.pid}|${r.addr}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)

    const proc = procMap.get(r.pid) || { pid: r.pid, name: r.pid === 0 ? 'System Idle' : r.pid === 4 ? 'System' : `PID ${r.pid}`, exePath: '', cmdLine: '', memBytes: 0 }
    const { cat, label } = classifyPort(r.port, proc)
    const exp = exposureOf(r.addr)
    const prot = checkProtection(r.pid, proc)
    const workDir = inferWorkDir(proc.exePath, proc.cmdLine)
    const activeConns = establishedByPidPort.get(`${r.pid}:${r.port}`) || 0

    if (r.proto === 'TCP') listeningTcp++
    else boundUdp++
    if (exp === 'exposed') exposed++
    byCategory[cat] = (byCategory[cat] || 0) + 1

    ports.push({
      id: dedupKey,
      proto: r.proto,
      port: r.port,
      addr: r.addr,
      family: r.family,
      state: r.state,
      exposure: exp,
      pid: r.pid,
      process: proc.name || `PID ${r.pid}`,
      exePath: proc.exePath || '',
      workDir,
      cmdLine: proc.cmdLine || '',
      memBytes: proc.memBytes || 0,
      activeConns,
      category: cat,
      label,
      protected: prot.protected,
      protectReason: prot.protectReason,
    })
  }

  // 排序：AI / Dev / DB 优先，其次端口号升序
  const catRank = { ai: 0, dev: 1, db: 2, other: 3, system: 4 }
  ports.sort((a, b) => (catRank[a.category] - catRank[b.category]) || (a.port - b.port) || a.proto.localeCompare(b.proto))

  // 按进程分组视图
  const procGroups = new Map()
  for (const item of ports) {
    let g = procGroups.get(item.pid)
    if (!g) {
      g = {
        pid: item.pid,
        process: item.process,
        exePath: item.exePath,
        workDir: item.workDir,
        cmdLine: item.cmdLine,
        memBytes: item.memBytes,
        category: item.category,
        protected: item.protected,
        protectReason: item.protectReason,
        exposed: false,
        ports: [],
      }
      procGroups.set(item.pid, g)
    }
    if (catRank[item.category] < catRank[g.category]) g.category = item.category
    if (item.exposure === 'exposed') g.exposed = true
    g.ports.push(item)
  }
  const byProcess = [...procGroups.values()].sort(
    (a, b) => (catRank[a.category] - catRank[b.category]) || (b.ports.length - a.ports.length) || a.process.localeCompare(b.process)
  )

  return {
    scannedAt: Date.now(),
    elapsedMs: Date.now() - started,
    summary: { total: ports.length, listeningTcp, boundUdp, exposed, byCategory },
    ports,
    byProcess,
  }
}

export async function killPortProcess(pidRaw) {
  const pid = Number(pidRaw)
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('无效或受系统保护的 PID')
  if (process.platform !== 'win32') throw new Error('仅支持在 Windows 上结束进程')

  const procMap = await queryProcessesWin32()
  const proc = procMap.get(pid)
  if (!proc) throw new Error(`进程 PID ${pid} 已不存在`)

  const prot = checkProtection(pid, proc)
  if (prot.protected) {
    throw new Error(`已拦截：${prot.protectReason}`)
  }

  try {
    await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], 6000)
  } catch (e) {
    const msg = String(e?.stderr || e?.stdout || e?.message || '').trim()
    throw new Error(`结束进程失败：${msg || '权限不足或进程已退出'}`)
  }
  return { killed: true, pid, process: proc.name }
}

export function openPortUrl(portRaw) {
  const port = Number(portRaw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('无效端口号')
  const url = `http://127.0.0.1:${port}`
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  }
  return { opened: true, url }
}
