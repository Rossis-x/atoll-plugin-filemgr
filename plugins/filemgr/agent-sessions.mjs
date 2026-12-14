// 多 Agent 会话产物扫描与无用 JSON 清理（Antigravity / Claude Code / Codex / DSH）。
// 只读解析本地日志 + 按 mtime 内存缓存；清理一律走 Windows 回收站并强制拦截受保护配置。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

const SCRIPT_EXTS = new Set(['py', 'pyw', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'bat', 'cmd'])
const JS_SCRIPT_EXTS = new Set(['mjs', 'cjs', 'js', 'ts'])
const CODE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'rs', 'go', 'c', 'cc', 'cpp', 'h', 'hpp',
  'java', 'kt', 'cs', 'php', 'rb', 'swift', 'css', 'scss', 'less', 'vue', 'svelte',
  'sql', 'lua', 'dart', 'zig', 'proto', 'graphql', 'html', 'htm',
])
const DOC_EXTS = new Set(['md', 'markdown', 'mdx', 'txt', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf', 'csv', 'tsv', 'log'])
const MEDIA_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'mp4', 'webm', 'mkv', 'mov', 'mp3', 'wav', 'flac', 'ogg'])
const DATA_EXTS = new Set(['json', 'jsonl', 'jsonc', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'properties', 'lock'])

export const PROTECTED_JSON_NAMES = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json',
  'tsconfig.json', 'jsconfig.json', 'plugin.json', 'manifest.json',
  'settings.json', 'installed-plugins.json', 'prefs.json', 'appearance.json',
  'script-library.json', 'composer.json', 'launch.json', 'tasks.json',
  'extensions.json', '.eslintrc.json', '.prettierrc.json', 'biome.json',
  'vercel.json', 'deno.json', 'turbo.json', 'nx.json', 'lerna.json',
  'nodemon.json', 'project.json', 'workspace.json', 'angular.json',
  'mcp_config.json', 'credentials.json', 'config.json',
])

const TEMP_JSON_NAME_RE = /^(tmp|temp|debug|dump|raw|output|result|results|test|check|sample|cache|scratch|diag|probe|report)[-_.\d]|(tmp|temp|debug|dump|scratch)\.json$/i

// 解析缓存：filepath -> { sig: "mtime:size", session }
const sessionCache = new Map()
// Git 跟踪文件缓存：repoRoot -> { ts, tracked: Set<lowercaseAbsPath> }
const gitTrackedCache = new Map()

function extOf(p) {
  const base = path.basename(String(p || ''))
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

export function unwrapPathArg(raw, baseDir = '') {
  if (raw === undefined || raw === null) return ''
  let s = String(raw).trim()
  if (!s) return ''
  // Antigravity transcript 中 args 字段有时是二次 JSON 编码字符串，如 "\"F:\\\\foo\""
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      const parsed = JSON.parse(s)
      if (typeof parsed === 'string') s = parsed.trim()
    } catch {
      s = s.slice(1, -1).trim()
    }
  }
  if (!s || s.includes('\n') || s.includes('\r') || s.length > 520) return ''
  if (/^[a-z]+:\/\//i.test(s)) return ''
  if (!path.isAbsolute(s)) {
    if (!baseDir) return ''
    s = path.resolve(baseDir, s)
  } else {
    s = path.normalize(s)
  }
  return s
}

export function classifyAgentFile(filePath, op = 'edit') {
  const ext = extOf(filePath)
  const lower = String(filePath || '').toLowerCase()
  const inScratch = /[\\/](scratch|tmp|temp)[\\/]/i.test(lower)
  if (SCRIPT_EXTS.has(ext)) return 'script'
  if (JS_SCRIPT_EXTS.has(ext) && (inScratch || op === 'artifact' || /[\\/](scripts|tools|bin)[\\/]/i.test(lower))) return 'script'
  if (ext === 'html' || ext === 'htm') {
    if (inScratch || /report|preview|demo|visual/i.test(path.basename(lower))) return 'doc'
    return 'code'
  }
  if (MEDIA_EXTS.has(ext)) return 'media'
  if (DATA_EXTS.has(ext)) return 'data'
  if (DOC_EXTS.has(ext)) return 'doc'
  if (CODE_EXTS.has(ext)) return 'code'
  return 'other'
}

function cleanTitle(raw, fallback = '未命名会话') {
  let s = String(raw || '')
  // 区分大小写：优先匹配内层 <user_request>（外层 <USER_REQUEST> 包着 <prismux_instructions>）
  const reqMatch = s.match(/<user_request>\s*([\s\S]*?)(?:<\/user_request>|$)/)
  if (reqMatch && reqMatch[1]) {
    s = reqMatch[1]
  } else if (/<prismux_instructions>|##\s*Prismux interaction mode/i.test(s)) {
    return fallback
  }
  s = s
    .replace(/<prismux_instructions>[\s\S]*?<\/prismux_instructions>/gi, ' ')
    .replace(/<runtime_info>[\s\S]*?<\/runtime_info>/gi, ' ')
    .replace(/<task_progress>[\s\S]*?<\/task_progress>/gi, ' ')
    .replace(/<workspace_folders>[\s\S]*?<\/workspace_folders>/gi, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return fallback
  return s.length > 72 ? s.slice(0, 72) + '…' : s
}

function readFirstUserFromFullTranscript(fullPath) {
  try {
    if (!fs.existsSync(fullPath)) return { title: '', cwd: '' }
    const fd = fs.openSync(fullPath, 'r')
    try {
      const buf = Buffer.alloc(16384)
      const n = fs.readSync(fd, buf, 0, buf.length, 0)
      const chunk = buf.subarray(0, n).toString('utf8')
      const nl = chunk.indexOf('\n')
      const firstLine = nl > 0 ? chunk.slice(0, nl) : chunk
      const obj = JSON.parse(firstLine)
      const content = String(obj?.content || '')
      const title = cleanTitle(content, '')
      const wdMatch = content.match(/Your working directory:\s*([^\r\n]+)/i)
      return { title, cwd: wdMatch ? wdMatch[1].trim() : '' }
    } finally {
      fs.closeSync(fd)
    }
  } catch { return { title: '', cwd: '' } }
}

function addFileRecord(map, filePath, op, ts) {
  if (!filePath) return
  const norm = path.normalize(filePath)
  const key = process.platform === 'win32' ? norm.toLowerCase() : norm
  let cur = map.get(key)
  if (!cur) {
    cur = { path: norm, ops: new Set(), touches: 0, lastAt: 0 }
    map.set(key, cur)
  }
  cur.ops.add(op)
  cur.touches++
  if (ts && ts > cur.lastAt) cur.lastAt = ts
}

function walkFiles(dir, maxDepth, depth = 0, out = [], limit = 200) {
  if (depth > maxDepth || out.length >= limit) return out
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (out.length >= limit) break
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '.system_generated' || e.name === '.user_uploaded') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walkFiles(p, maxDepth, depth + 1, out, limit)
    else if (e.isFile()) out.push(p)
  }
  return out
}

// ── 1. Antigravity (~/.gemini/antigravity-cli/brain/<id>) ───────────────────
function parseAgySession(convDir, convId) {
  const logDir = path.join(convDir, '.system_generated', 'logs')
  const transcript = fs.existsSync(path.join(logDir, 'transcript.jsonl'))
    ? path.join(logDir, 'transcript.jsonl')
    : (fs.existsSync(path.join(logDir, 'transcript_full.jsonl')) ? path.join(logDir, 'transcript_full.jsonl') : null)

  let mtimeMs = 0
  let sig = ''
  try {
    const dirSt = fs.statSync(convDir)
    mtimeMs = dirSt.mtimeMs
    if (transcript) {
      const st = fs.statSync(transcript)
      mtimeMs = Math.max(mtimeMs, st.mtimeMs)
      sig = `agy:${st.mtimeMs}:${st.size}`
    } else {
      sig = `agy:dir:${dirSt.mtimeMs}`
    }
  } catch { return null }

  // 加上 scratch mtime 以反映新增临时脚本
  const scratchDir = path.join(convDir, 'scratch')
  try {
    if (fs.existsSync(scratchDir)) {
      const sst = fs.statSync(scratchDir)
      mtimeMs = Math.max(mtimeMs, sst.mtimeMs)
      sig += `:s${sst.mtimeMs}`
    }
  } catch { /* ignore */ }

  const cached = sessionCache.get(convDir)
  if (cached && cached.sig === sig) return cached.session

  const filesMap = new Map()
  let title = ''
  let cwd = ''
  let createdAt = mtimeMs

  if (transcript) {
    try {
      const txt = fs.readFileSync(transcript, 'utf8')
      const lines = txt.split(/\r?\n/)
      for (const line of lines) {
        if (!line) continue
        let obj
        try { obj = JSON.parse(line) } catch { continue }
        const ts = obj.created_at ? Date.parse(obj.created_at) : 0
        if (ts && (!createdAt || ts < createdAt)) createdAt = ts
        if (!title && obj.type === 'USER_INPUT' && obj.content) {
          title = cleanTitle(obj.content, '')
          const wdMatch = String(obj.content).match(/Your working directory:\s*([^\r\n]+)/i)
          if (wdMatch) cwd = wdMatch[1].trim()
          if (!title && obj.step_index === 0) {
            const fullInfo = readFirstUserFromFullTranscript(path.join(logDir, 'transcript_full.jsonl'))
            if (fullInfo.title) title = fullInfo.title
            if (!cwd && fullInfo.cwd) cwd = fullInfo.cwd
          }
        }
        if (obj.type === 'PLANNER_RESPONSE' && Array.isArray(obj.tool_calls)) {
          for (const tc of obj.tool_calls) {
            const name = String(tc?.name || '')
            if (!['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content'].includes(name)) continue
            const rawPath = tc.args?.Path ?? tc.args?.TargetFile ?? tc.args?.path ?? tc.args?.file_path
            const p = unwrapPathArg(rawPath, cwd)
            if (p) {
              const op = (name === 'write_file' || name === 'write_to_file') ? 'create' : 'edit'
              addFileRecord(filesMap, p, op, ts || mtimeMs)
            }
          }
        }
      }
    } catch { /* 坏日志容错 */ }
  }

  // 同时纳入该会话 brain 目录下的产物与 scratch 脚本
  for (const fp of walkFiles(convDir, 3, 0, [], 120)) {
    let fts = mtimeMs
    try { fts = fs.statSync(fp).mtimeMs } catch { /* ignore */ }
    addFileRecord(filesMap, fp, 'artifact', fts)
  }

  const session = {
    id: `agy:${convId}`,
    rawId: convId,
    agent: 'agy',
    agentLabel: 'Antigravity',
    title: title || `Antigravity 会话 ${convId.slice(0, 8)}`,
    cwd,
    sessionPath: convDir,
    updatedAt: mtimeMs,
    createdAt: createdAt || mtimeMs,
    files: [...filesMap.values()],
  }
  sessionCache.set(convDir, { sig, session })
  return session
}

function scanAgySessions(home, limit = 40) {
  const root = path.join(home, '.gemini', 'antigravity-cli', 'brain')
  if (!fs.existsSync(root)) return []
  let dirs = []
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => {
        const p = path.join(root, e.name)
        let t = 0
        try { t = fs.statSync(p).mtimeMs } catch { /* ignore */ }
        const tr = path.join(p, '.system_generated', 'logs', 'transcript.jsonl')
        try { if (fs.existsSync(tr)) t = Math.max(t, fs.statSync(tr).mtimeMs) } catch { /* ignore */ }
        return { name: e.name, path: p, t }
      })
      .sort((a, b) => b.t - a.t)
      .slice(0, limit)
  } catch { return [] }

  const out = []
  for (const d of dirs) {
    const s = parseAgySession(d.path, d.name)
    if (s && s.files.length > 0) out.push(s)
  }
  return out
}

// ── 2. Claude Code (~/.claude/projects/<proj>/*.jsonl) ──────────────────────
function parseClaudeSession(filePath) {
  let st
  try { st = fs.statSync(filePath) } catch { return null }
  if (st.size > 25 * 1024 * 1024) return null
  const sig = `claude:${st.mtimeMs}:${st.size}`
  const cached = sessionCache.get(filePath)
  if (cached && cached.sig === sig) return cached.session

  const filesMap = new Map()
  let title = ''
  let cwd = ''
  let sessionId = path.basename(filePath, '.jsonl')
  let createdAt = st.mtimeMs

  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      if (!line) continue
      let obj
      try { obj = JSON.parse(line) } catch { continue }
      if (obj.type === 'custom-title' && obj.customTitle) title = cleanTitle(obj.customTitle, title)
      if (obj.sessionId) sessionId = obj.sessionId
      if (!cwd && obj.cwd) cwd = obj.cwd
      const ts = obj.timestamp ? Date.parse(obj.timestamp) : 0
      if (ts && (!createdAt || ts < createdAt)) createdAt = ts
      if (!title && obj.type === 'user' && obj.message?.content) {
        const mc = obj.message.content
        const text = typeof mc === 'string'
          ? mc
          : (Array.isArray(mc) ? mc.filter(b => b.type === 'text').map(b => b.text).join(' ') : '')
        if (text) title = cleanTitle(text, '')
      }
      const content = obj.message?.content
      if (Array.isArray(content)) {
        for (const item of content) {
          if (item?.type !== 'tool_use') continue
          const name = String(item.name || '')
          if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write_file', 'edit_file'].includes(name)) continue
          const rawP = item.input?.file_path || item.input?.notebook_path || item.input?.path
          const p = unwrapPathArg(rawP, obj.cwd || cwd)
          if (p) {
            const op = name === 'Write' || name === 'write_file' ? 'create' : 'edit'
            addFileRecord(filesMap, p, op, ts || st.mtimeMs)
          }
        }
      }
    }
  } catch { /* ignore */ }

  const session = {
    id: `claude:${sessionId}`,
    rawId: sessionId,
    agent: 'claude',
    agentLabel: 'Claude Code',
    title: title || `Claude 会话 ${sessionId.slice(0, 8)}`,
    cwd,
    sessionPath: filePath,
    updatedAt: st.mtimeMs,
    createdAt: createdAt || st.mtimeMs,
    files: [...filesMap.values()],
  }
  sessionCache.set(filePath, { sig, session })
  return session
}

function scanClaudeSessions(home, limit = 30) {
  const root = path.join(home, '.claude', 'projects')
  if (!fs.existsSync(root)) return []
  const candidates = []
  try {
    for (const proj of fs.readdirSync(root, { withFileTypes: true })) {
      if (!proj.isDirectory()) continue
      if (/prismux-claude-title/i.test(proj.name)) continue
      const pd = path.join(root, proj.name)
      for (const e of fs.readdirSync(pd, { withFileTypes: true })) {
        if (!e.isFile() || !e.name.endsWith('.jsonl')) continue
        const p = path.join(pd, e.name)
        try {
          const st = fs.statSync(p)
          candidates.push({ path: p, t: st.mtimeMs })
        } catch { /* ignore */ }
      }
    }
  } catch { return [] }

  candidates.sort((a, b) => b.t - a.t)
  const out = []
  for (const c of candidates.slice(0, limit)) {
    const s = parseClaudeSession(c.path)
    if (s && s.files.length > 0) out.push(s)
  }
  return out
}

// ── 3. Codex (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl) ────────────────
function extractPatchFiles(patchText, cwd, filesMap, ts) {
  const lines = String(patchText || '').split(/\r?\n/)
  for (const line of lines) {
    const m = line.match(/^\*\*\*\s+(Add|Update|Delete)\s+File:\s+(.+)$/i)
    if (!m) continue
    const verb = m[1].toLowerCase()
    const p = unwrapPathArg(m[2].trim(), cwd)
    if (p) {
      const op = verb === 'add' ? 'create' : verb === 'delete' ? 'delete' : 'edit'
      addFileRecord(filesMap, p, op, ts)
    }
  }
}

function parseCodexSession(filePath) {
  let st
  try { st = fs.statSync(filePath) } catch { return null }
  if (st.size > 25 * 1024 * 1024) return null
  const sig = `codex:${st.mtimeMs}:${st.size}`
  const cached = sessionCache.get(filePath)
  if (cached && cached.sig === sig) return cached.session

  const filesMap = new Map()
  let title = ''
  let cwd = ''
  let sessionId = path.basename(filePath, '.jsonl')
  let createdAt = st.mtimeMs

  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      if (!line) continue
      let obj
      try { obj = JSON.parse(line) } catch { continue }
      const ts = obj.timestamp ? Date.parse(obj.timestamp) : 0
      if (ts && (!createdAt || ts < createdAt)) createdAt = ts
      if (obj.type === 'session_meta' && obj.payload) {
        if (obj.payload.id || obj.payload.session_id) sessionId = obj.payload.id || obj.payload.session_id
        if (obj.payload.cwd) cwd = obj.payload.cwd
      }
      if (obj.type === 'response_item' && obj.payload) {
        const pl = obj.payload
        if (!title && pl.type === 'message' && pl.role === 'user' && Array.isArray(pl.content)) {
          const text = pl.content.map(c => c.text || '').join(' ')
          if (text) title = cleanTitle(text, '')
        }
        if (pl.type === 'custom_tool_call' && pl.name === 'apply_patch') {
          extractPatchFiles(pl.input, cwd, filesMap, ts || st.mtimeMs)
        } else if (pl.type === 'function_call') {
          const fname = String(pl.name || '')
          if (fname === 'apply_patch') {
            try {
              const args = typeof pl.arguments === 'string' ? JSON.parse(pl.arguments) : pl.arguments
              extractPatchFiles(args?.input || args?.patch || pl.arguments, cwd, filesMap, ts || st.mtimeMs)
            } catch {
              extractPatchFiles(pl.arguments, cwd, filesMap, ts || st.mtimeMs)
            }
          } else if (/write|edit|create/i.test(fname)) {
            try {
              const args = typeof pl.arguments === 'string' ? JSON.parse(pl.arguments) : pl.arguments
              const p = unwrapPathArg(args?.path || args?.file_path || args?.target_file, cwd)
              if (p) addFileRecord(filesMap, p, /write|create/i.test(fname) ? 'create' : 'edit', ts || st.mtimeMs)
            } catch { /* ignore */ }
          }
        }
      }
    }
  } catch { /* ignore */ }

  const session = {
    id: `codex:${sessionId}`,
    rawId: sessionId,
    agent: 'codex',
    agentLabel: 'Codex',
    title: title || `Codex 会话 ${sessionId.slice(0, 8)}`,
    cwd,
    sessionPath: filePath,
    updatedAt: st.mtimeMs,
    createdAt: createdAt || st.mtimeMs,
    files: [...filesMap.values()],
  }
  sessionCache.set(filePath, { sig, session })
  return session
}

function scanCodexSessions(home, limit = 30) {
  const root = path.join(home, '.codex', 'sessions')
  if (!fs.existsSync(root)) return []
  const candidates = []
  function walk(d, depth = 0) {
    if (depth > 5) return
    let entries
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try { candidates.push({ path: p, t: fs.statSync(p).mtimeMs }) } catch { /* ignore */ }
      }
    }
  }
  walk(root)
  candidates.sort((a, b) => b.t - a.t)
  const out = []
  for (const c of candidates.slice(0, limit)) {
    const s = parseCodexSession(c.path)
    if (s && s.files.length > 0) out.push(s)
  }
  return out
}

// ── 4. DSH (~/.dsh/sessions/<proj>/<session>/session.v4.jsonl.zstd) ─────────
function parseDshSession(filePath, deadlineMs) {
  if (typeof zlib.zstdDecompressSync !== 'function') return null
  let st
  try { st = fs.statSync(filePath) } catch { return null }
  // 跳过超过 8MB 的超长历史会话，避免阻塞 UI 响应；普通会话均在几十 KB~几 MB 内
  if (st.size > 8 * 1024 * 1024) return null
  const sig = `dsh:${st.mtimeMs}:${st.size}`
  const cached = sessionCache.get(filePath)
  if (cached && cached.sig === sig) return cached.session
  if (Date.now() > deadlineMs) return null

  const filesMap = new Map()
  let title = ''
  let cwd = ''
  let sessionId = path.basename(path.dirname(filePath))
  let createdAt = st.mtimeMs

  try {
    const buf = fs.readFileSync(filePath)
    const offsets = []
    let idx = 0
    while ((idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
      offsets.push(idx)
      idx += 4
      if (offsets.length >= 4500) break
    }
    for (let i = 0; i < offsets.length; i++) {
      if ((i & 63) === 0 && Date.now() > deadlineMs) break
      const slice = buf.subarray(offsets[i], offsets[i + 1] ?? buf.length)
      let txt
      try { txt = zlib.zstdDecompressSync(slice).toString('utf8') } catch { continue }
      for (const line of txt.split(/\r?\n/)) {
        if (!line) continue
        let obj
        try { obj = JSON.parse(line) } catch { continue }
        const ts = Number(obj.time || obj.createdAt) || st.mtimeMs
        if (obj.type === 'session') {
          if (obj.id) sessionId = obj.id
          if (obj.cwd) cwd = obj.cwd
          if (obj.createdAt) createdAt = Number(obj.createdAt) || createdAt
        } else if (obj.type === 'session/title' && obj.data?.title) {
          title = cleanTitle(obj.data.title, title)
        } else if (!title && obj.type === 'user/message') {
          const content = obj.data?.content
          const text = Array.isArray(content)
            ? content.filter(c => c.type === 'text').map(c => c.text).join(' ')
            : String(content || '')
          if (text) title = cleanTitle(text, '')
        } else if (obj.type === 'assistant/attempt' || obj.type === 'tool/call' || /tool|assistant/i.test(String(obj.type || ''))) {
          const parts = obj.data?.message?.content || obj.data?.content || obj.data?.toolCalls || (obj.data?.name ? [obj.data] : [])
          if (Array.isArray(parts)) {
            for (const p of parts) {
              const name = String(p?.name || p?.toolName || '')
              if (!name) continue
              if (name === 'apply_patch' || /patch/i.test(name)) {
                const args = p.arguments || p.input || p.args || {}
                extractPatchFiles(typeof args === 'string' ? args : (args.patch || args.input || ''), cwd, filesMap, ts)
              } else if (/write|edit|create|replace/i.test(name)) {
                let args = p.arguments || p.input || p.args || {}
                if (typeof args === 'string') {
                  try { args = JSON.parse(args) } catch { args = {} }
                }
                const fp = unwrapPathArg(args?.file_path || args?.path || args?.Path || args?.target_file || args?.filePath, cwd)
                if (fp) addFileRecord(filesMap, fp, /write|create/i.test(name) ? 'create' : 'edit', ts)
              }
            }
          }
        }
      }
    }
  } catch { /* ignore */ }

  const session = {
    id: `dsh:${sessionId}`,
    rawId: sessionId,
    agent: 'dsh',
    agentLabel: 'DSH',
    title: title || `DSH 会话 ${sessionId.slice(0, 14)}`,
    cwd,
    sessionPath: path.dirname(filePath),
    updatedAt: st.mtimeMs,
    createdAt: createdAt || st.mtimeMs,
    files: [...filesMap.values()],
  }
  sessionCache.set(filePath, { sig, session })
  return session
}

function scanDshSessions(home, limit = 20) {
  const root = path.join(home, '.dsh', 'sessions')
  if (!fs.existsSync(root)) return []
  const candidates = []
  try {
    for (const proj of fs.readdirSync(root, { withFileTypes: true })) {
      if (!proj.isDirectory()) continue
      const pd = path.join(root, proj.name)
      for (const sess of fs.readdirSync(pd, { withFileTypes: true })) {
        if (!sess.isDirectory() || !sess.name.startsWith('session-')) continue
        const f = path.join(pd, sess.name, 'session.v4.jsonl.zstd')
        try {
          if (fs.existsSync(f)) {
            const st = fs.statSync(f)
            if (st.size > 200 && st.size <= 8 * 1024 * 1024) candidates.push({ path: f, t: st.mtimeMs })
          }
        } catch { /* ignore */ }
      }
    }
  } catch { return [] }

  candidates.sort((a, b) => b.t - a.t)
  const deadline = Date.now() + 1400
  const out = []
  for (const c of candidates.slice(0, limit)) {
    const s = parseDshSession(c.path, deadline)
    if (s && s.files.length > 0) out.push(s)
  }
  return out
}

// ── 汇总扫描入口 ────────────────────────────────────────────────────────────
export async function scanAgentOutputs(opts = {}) {
  const started = Date.now()
  const home = opts.home || os.homedir()
  const agy = scanAgySessions(home, 40)
  const claude = scanClaudeSessions(home, 30)
  const codex = scanCodexSessions(home, 30)
  const dsh = scanDshSessions(home, 20)

  const allSessions = [...agy, ...claude, ...codex, ...dsh]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 80)

  // 文件存在性与元信息缓存（同一路径只 stat 一次）
  const statCache = new Map()
  const statOf = p => {
    const k = process.platform === 'win32' ? p.toLowerCase() : p
    if (statCache.has(k)) return statCache.get(k)
    let info = { exists: false, size: 0, mtime: 0 }
    try {
      const st = fs.statSync(p)
      if (st.isFile()) info = { exists: true, size: st.size, mtime: st.mtimeMs }
    } catch { /* 不存在 */ }
    statCache.set(k, info)
    return info
  }

  const byCategory = { code: 0, script: 0, doc: 0, media: 0, data: 0, other: 0 }
  const byAgent = { agy: 0, claude: 0, codex: 0, dsh: 0 }
  const aggFiles = new Map()

  const sessions = allSessions.map(s => {
    byAgent[s.agent] = (byAgent[s.agent] || 0) + 1
    const sessCats = { code: 0, script: 0, doc: 0, media: 0, data: 0, other: 0 }
    const files = s.files
      .map(f => {
        const st = statOf(f.path)
        const ops = [...f.ops]
        const primaryOp = ops.includes('create') ? 'create' : ops.includes('artifact') ? 'artifact' : ops.includes('delete') ? 'delete' : 'edit'
        const category = classifyAgentFile(f.path, primaryOp)
        sessCats[category] = (sessCats[category] || 0) + 1

        const key = process.platform === 'win32' ? f.path.toLowerCase() : f.path
        let agg = aggFiles.get(key)
        if (!agg) {
          agg = {
            path: f.path,
            name: path.basename(f.path),
            dir: path.dirname(f.path),
            ext: extOf(f.path),
            category,
            exists: st.exists,
            size: st.size,
            mtime: st.mtime || f.lastAt,
            lastAt: f.lastAt || st.mtime,
            ops: new Set(),
            agents: new Set(),
            sessions: [],
            touches: 0,
          }
          aggFiles.set(key, agg)
        }
        for (const op of ops) agg.ops.add(op)
        agg.agents.add(s.agent)
        agg.touches += f.touches
        if ((f.lastAt || 0) > agg.lastAt) agg.lastAt = f.lastAt
        agg.sessions.push({ id: s.id, agent: s.agent, title: s.title, updatedAt: s.updatedAt, op: primaryOp })

        return {
          path: f.path,
          name: path.basename(f.path),
          dir: path.dirname(f.path),
          ext: extOf(f.path),
          category,
          op: primaryOp,
          ops,
          touches: f.touches,
          exists: st.exists,
          size: st.size,
          mtime: st.mtime || f.lastAt,
        }
      })
      .sort((a, b) => (Number(b.exists) - Number(a.exists)) || (b.mtime - a.mtime) || a.name.localeCompare(b.name))

    return {
      id: s.id,
      rawId: s.rawId,
      agent: s.agent,
      agentLabel: s.agentLabel,
      title: s.title,
      cwd: s.cwd,
      sessionPath: s.sessionPath,
      updatedAt: s.updatedAt,
      createdAt: s.createdAt,
      fileCount: files.length,
      existingCount: files.filter(x => x.exists).length,
      byCategory: sessCats,
      files: files.slice(0, 120),
    }
  })

  let existingFiles = 0
  let missingFiles = 0
  const files = [...aggFiles.values()]
    .map(f => {
      byCategory[f.category] = (byCategory[f.category] || 0) + 1
      if (f.exists) existingFiles++
      else missingFiles++
      return {
        path: f.path,
        name: f.name,
        dir: f.dir,
        ext: f.ext,
        category: f.category,
        exists: f.exists,
        size: f.size,
        mtime: f.mtime,
        lastAt: f.lastAt,
        ops: [...f.ops],
        agents: [...f.agents],
        touches: f.touches,
        sessionCount: f.sessions.length,
        sessions: f.sessions.slice(0, 12),
      }
    })
    .sort((a, b) => (b.lastAt - a.lastAt) || a.name.localeCompare(b.name))
    .slice(0, 600)

  return {
    scannedAt: Date.now(),
    elapsedMs: Date.now() - started,
    summary: {
      sessions: sessions.length,
      totalFiles: aggFiles.size,
      existingFiles,
      missingFiles,
      byCategory,
      byAgent,
    },
    sessions,
    files,
  }
}

// ── 无用 JSON 扫描与回收站清理 ──────────────────────────────────────────────
export function isProtectedJsonPath(filePath) {
  const norm = path.normalize(String(filePath || ''))
  const lower = norm.toLowerCase()
  const base = path.basename(lower)
  if (PROTECTED_JSON_NAMES.has(base)) return `核心配置文件 (${base})`
  if (/[\\/](?:\.vscode|\.github|\.git|node_modules)[\\/]/i.test(lower)) return '工程/版本控制目录受保护'
  if (/[\\/]atoll[\\/]data[\\/]host[\\/]/i.test(lower)) return 'Atoll 宿主配置受保护'
  return ''
}

function findGitRoot(filePath) {
  let cur = path.dirname(path.resolve(filePath))
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cur, '.git'))) return cur
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return ''
}

function getGitTrackedSet(repoRoot) {
  const key = repoRoot.toLowerCase()
  const cached = gitTrackedCache.get(key)
  if (cached && Date.now() - cached.ts < 30_000) return Promise.resolve(cached.tracked)
  return new Promise(resolve => {
    execFile('git', ['-C', repoRoot, 'ls-files', '-z'], { windowsHide: true, timeout: 3000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const tracked = new Set()
      if (!err && stdout) {
        for (const rel of String(stdout).split('\0')) {
          if (!rel) continue
          tracked.add(path.resolve(repoRoot, rel).toLowerCase())
        }
      }
      gitTrackedCache.set(key, { ts: Date.now(), tracked })
      resolve(tracked)
    })
  })
}

function isEmptyJsonContent(filePath, size) {
  if (size === 0) return true
  if (size > 64) return false
  try {
    const s = fs.readFileSync(filePath, 'utf8').trim()
    return s === '' || s === '{}' || s === '[]' || s === 'null'
  } catch { return false }
}

export async function scanJsonCleanup(opts = {}) {
  const started = Date.now()
  const home = opts.home || os.homedir()
  const archiveDays = Math.max(1, Math.min(365, Number(opts.archiveDays) || 7))
  const cutoffMs = Date.now() - archiveDays * 86400 * 1000
  const activeGuardMs = Date.now() - 24 * 3600 * 1000

  const scan = opts.scanResult || await scanAgentOutputs({ home })
  const items = []
  const seen = new Set()
  const addItem = item => {
    const k = process.platform === 'win32' ? item.path.toLowerCase() : item.path
    if (seen.has(k)) return
    seen.add(k)
    items.push(item)
  }

  // 1) 临时 JSON：来自 Agent 会话触达过的 .json 文件 + brain/*/scratch/**/*.json
  const jsonCandidates = []
  for (const f of scan.files) {
    if (!f.exists) continue
    if (f.ext !== 'json') continue
    jsonCandidates.push({ path: f.path, size: f.size, mtime: f.mtime, source: f.agents[0] || 'agent', sessionTitle: f.sessions[0]?.title || '' })
  }
  // 补扫 brain/*/scratch 下的所有 .json
  const agyRoot = path.join(home, '.gemini', 'antigravity-cli', 'brain')
  if (fs.existsSync(agyRoot)) {
    try {
      for (const conv of fs.readdirSync(agyRoot, { withFileTypes: true })) {
        if (!conv.isDirectory()) continue
        const sdir = path.join(agyRoot, conv.name, 'scratch')
        if (!fs.existsSync(sdir)) continue
        for (const fp of walkFiles(sdir, 4, 0, [], 80)) {
          if (extOf(fp) !== 'json') continue
          try {
            const st = fs.statSync(fp)
            jsonCandidates.push({ path: fp, size: st.size, mtime: st.mtimeMs, source: 'agy', sessionTitle: `brain/${conv.name.slice(0, 8)}` })
          } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }

  for (const cand of jsonCandidates) {
    const protReason = isProtectedJsonPath(cand.path)
    if (protReason) {
      addItem({
        path: cand.path,
        name: path.basename(cand.path),
        dir: path.dirname(cand.path),
        size: cand.size,
        mtime: cand.mtime,
        bucket: 'protected',
        reason: protReason,
        agent: cand.source,
        protected: true,
        recommended: false,
      })
      continue
    }

    const repoRoot = findGitRoot(cand.path)
    let isTracked = false
    if (repoRoot) {
      const tracked = await getGitTrackedSet(repoRoot)
      isTracked = tracked.has(cand.path.toLowerCase())
    }
    if (isTracked) {
      addItem({
        path: cand.path,
        name: path.basename(cand.path),
        dir: path.dirname(cand.path),
        size: cand.size,
        mtime: cand.mtime,
        bucket: 'protected',
        reason: 'Git 仓库已跟踪文件',
        agent: cand.source,
        protected: true,
        recommended: false,
      })
      continue
    }

    const base = path.basename(cand.path)
    const inScratch = /[\\/](scratch|tmp|temp)[\\/]/i.test(cand.path)
    const isEmpty = isEmptyJsonContent(cand.path, cand.size)
    const isTempName = TEMP_JSON_NAME_RE.test(base)
    if (inScratch || isEmpty || isTempName) {
      const reason = isEmpty ? '空壳 JSON ({} / [] / 0B)' : inScratch ? '位于临时/scratch 目录' : '临时命名中间 JSON（未受 Git 跟踪）'
      addItem({
        path: cand.path,
        name: base,
        dir: path.dirname(cand.path),
        size: cand.size,
        mtime: cand.mtime,
        bucket: 'temp',
        reason,
        agent: cand.source,
        protected: false,
        recommended: true,
      })
    }
  }

  // 2) 已归档会话缓存（严格跳过最近 24h 活跃会话与每家最新 1 个会话）
  if (fs.existsSync(agyRoot)) {
    try {
      const convs = fs.readdirSync(agyRoot, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .map(e => {
          const p = path.join(agyRoot, e.name)
          let t = 0
          try { t = fs.statSync(p).mtimeMs } catch { /* ignore */ }
          const tr = path.join(p, '.system_generated', 'logs', 'transcript.jsonl')
          try { if (fs.existsSync(tr)) t = Math.max(t, fs.statSync(tr).mtimeMs) } catch { /* ignore */ }
          return { name: e.name, path: p, t }
        })
        .sort((a, b) => b.t - a.t)

      // 跳过最新 1 个会话，以及未超过 archiveDays 阈值的会话
      for (const conv of convs.slice(1)) {
        if (conv.t > cutoffMs || conv.t > activeGuardMs) continue
        const sysDir = path.join(conv.path, '.system_generated')
        if (!fs.existsSync(sysDir)) continue
        const cacheTargets = []
        const msgDir = path.join(sysDir, 'messages')
        if (fs.existsSync(msgDir)) {
          try {
            for (const f of fs.readdirSync(msgDir, { withFileTypes: true })) {
              if (f.isFile() && f.name.endsWith('.json')) cacheTargets.push({ p: path.join(msgDir, f.name), why: `已归档会话消息缓存 (> ${archiveDays}天)` })
            }
          } catch { /* ignore */ }
        }
        const subDir = path.join(sysDir, 'subagents')
        if (fs.existsSync(subDir)) {
          try {
            for (const f of fs.readdirSync(subDir, { withFileTypes: true })) {
              if (f.isFile() && f.name.endsWith('.json')) cacheTargets.push({ p: path.join(subDir, f.name), why: `已归档子代理状态缓存 (> ${archiveDays}天)` })
            }
          } catch { /* ignore */ }
        }
        const rehyd = path.join(sysDir, 'logs', 'rehydrate_state.json')
        if (fs.existsSync(rehyd)) cacheTargets.push({ p: rehyd, why: `已归档会话恢复状态 (> ${archiveDays}天)` })
        const fullLog = path.join(sysDir, 'logs', 'transcript_full.jsonl')
        const compactLog = path.join(sysDir, 'logs', 'transcript.jsonl')
        if (fs.existsSync(fullLog) && fs.existsSync(compactLog)) {
          cacheTargets.push({ p: fullLog, why: `已归档完整冗余日志（保留精简版，> ${archiveDays}天）` })
        }
        for (const ct of cacheTargets) {
          try {
            const st = fs.statSync(ct.p)
            addItem({
              path: ct.p,
              name: path.basename(ct.p),
              dir: path.dirname(ct.p),
              size: st.size,
              mtime: st.mtimeMs,
              bucket: 'archived',
              reason: ct.why,
              agent: 'agy',
              sessionHint: conv.name.slice(0, 8),
              protected: false,
              recommended: false,
            })
          } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }

  // Claude / Codex 超过 archiveDays 的旧 .jsonl（跳过每家最新 1 个）
  const scanOldJsonl = (rootDir, agent, maxDepth) => {
    if (!fs.existsSync(rootDir)) return
    const list = []
    function walk(d, dep = 0) {
      if (dep > maxDepth) return
      let entries
      try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p, dep + 1)
        else if (e.isFile() && e.name.endsWith('.jsonl')) {
          try { const st = fs.statSync(p); list.push({ p, size: st.size, mtime: st.mtimeMs }) } catch { /* ignore */ }
        }
      }
    }
    walk(rootDir)
    list.sort((a, b) => b.mtime - a.mtime)
    for (const f of list.slice(1)) {
      if (f.mtime > cutoffMs || f.mtime > activeGuardMs) continue
      addItem({
        path: f.p,
        name: path.basename(f.p),
        dir: path.dirname(f.p),
        size: f.size,
        mtime: f.mtime,
        bucket: 'archived',
        reason: `已归档 ${agent === 'claude' ? 'Claude' : 'Codex'} 会话日志 (> ${archiveDays}天)`,
        agent,
        protected: false,
        recommended: false,
      })
    }
  }
  scanOldJsonl(path.join(home, '.claude', 'projects'), 'claude', 3)
  scanOldJsonl(path.join(home, '.codex', 'sessions'), 'codex', 5)

  items.sort((a, b) => {
    const rank = { temp: 0, archived: 1, protected: 2 }
    return (rank[a.bucket] - rank[b.bucket]) || (b.size - a.size)
  })

  const tempItems = items.filter(i => i.bucket === 'temp')
  const archivedItems = items.filter(i => i.bucket === 'archived')
  const protectedItems = items.filter(i => i.bucket === 'protected')

  return {
    scannedAt: Date.now(),
    elapsedMs: Date.now() - started,
    archiveDays,
    summary: {
      tempCount: tempItems.length,
      tempBytes: tempItems.reduce((s, x) => s + x.size, 0),
      archivedCount: archivedItems.length,
      archivedBytes: archivedItems.reduce((s, x) => s + x.size, 0),
      protectedCount: protectedItems.length,
    },
    items: items.slice(0, 500),
  }
}

export async function recycleJsonFiles(paths) {
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('请选择要清理的文件')
  const safePaths = []
  const skipped = []

  for (const raw of paths) {
    const p = path.normalize(String(raw || '').trim())
    if (!p || !path.isAbsolute(p)) { skipped.push({ path: raw, reason: '非法路径' }); continue }
    const ext = extOf(p)
    if (ext !== 'json' && ext !== 'jsonl') { skipped.push({ path: p, reason: '仅允许清理 JSON/JSONL 文件' }); continue }
    const prot = isProtectedJsonPath(p)
    if (prot) { skipped.push({ path: p, reason: prot }); continue }
    try {
      const st = fs.statSync(p)
      if (!st.isFile()) { skipped.push({ path: p, reason: '不是文件' }); continue }
      safePaths.push({ path: p, size: st.size })
    } catch {
      skipped.push({ path: p, reason: '文件已不存在' })
    }
  }

  if (safePaths.length === 0) {
    return { recycled: 0, freedBytes: 0, skipped }
  }

  if (process.platform !== 'win32') {
    throw new Error('当前系统不支持 Windows 回收站清理')
  }

  const tmpFile = path.join(os.tmpdir(), `atoll-filemgr-recycle-${process.pid}-${Date.now()}.json`)
  const script = path.join(HERE, 'recycle.ps1')
  await fsp.writeFile(tmpFile, JSON.stringify(safePaths.map(x => x.path)), 'utf8')
  try {
    const res = await new Promise((resolve, reject) => {
      execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ListFile', tmpFile], {
        windowsHide: true,
        timeout: 12000,
        maxBuffer: 4 * 1024 * 1024,
      }, (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || stdout || err.message).trim()))
        else resolve(String(stdout || '').trim())
      })
    })
    let parsed = { ok: [], failed: [] }
    try { parsed = JSON.parse(res) } catch { /* ignore */ }
    const okSet = new Set((parsed.ok || []).map(p => String(p).toLowerCase()))
    const freedBytes = safePaths.filter(x => okSet.has(x.path.toLowerCase())).reduce((s, x) => s + x.size, 0)
    for (const f of (parsed.failed || [])) skipped.push(f)
    // 清理缓存避免旧统计残留
    sessionCache.clear()
    return {
      recycled: (parsed.ok || []).length,
      freedBytes,
      skipped,
    }
  } finally {
    await fsp.unlink(tmpFile).catch(() => {})
  }
}
