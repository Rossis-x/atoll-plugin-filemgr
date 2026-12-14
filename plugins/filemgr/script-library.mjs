// Agent 有用脚本汇总库：跨会话聚合脚本、提取用途/参数摘要、一键归档到主脚本库，
// 并生成标准 SKILL.md + INDEX.md + manifest.json，让 Prismux / Antigravity / Claude / Codex / DSH 直接读取复用。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const STORE_FILE = 'script-library.json'
const SKILL_NAME = 'local-script-library'
const MANAGED_MARKER = '<!-- managed-by: atoll-plugin-filemgr -->'

const LANG_BY_EXT = {
  py: 'python', pyw: 'python',
  ps1: 'powershell', psm1: 'powershell',
  mjs: 'node', cjs: 'node', js: 'node', ts: 'node',
  sh: 'shell', bash: 'shell', zsh: 'shell', bat: 'shell', cmd: 'shell',
}

const DRAFT_NAME_RE = /^(tmp|temp|test|debug|scratch|try|demo|check|quick|oneoff)[-_.\d]/i

export function defaultLibraryDir(home = os.homedir()) {
  if (process.platform === 'win32') {
    try {
      if (fs.existsSync('F:\\')) return 'F:\\AgentScripts'
    } catch { /* ignore */ }
  }
  return path.join(home, '.agents', 'skills', SKILL_NAME)
}

export function harnessTargets(home = os.homedir()) {
  const list = [
    { id: 'agents', label: '通用 (.agents/skills)', root: path.join(home, '.agents', 'skills') },
    { id: 'agy', label: 'Antigravity', root: path.join(home, '.gemini', 'config', 'skills') },
    { id: 'claude', label: 'Claude Code', root: path.join(home, '.claude', 'skills') },
    { id: 'codex', label: 'Codex', root: path.join(home, '.codex', 'skills') },
    { id: 'dsh', label: 'DSH', root: path.join(home, '.dsh', 'skills') },
  ]
  return list.map(t => {
    const skillDir = path.join(t.root, SKILL_NAME)
    const skillFile = path.join(skillDir, 'SKILL.md')
    let registered = false
    try {
      if (fs.existsSync(skillFile)) {
        const head = fs.readFileSync(skillFile, 'utf8').slice(0, 500)
        registered = head.includes(MANAGED_MARKER)
      }
    } catch { /* ignore */ }
    return {
      ...t,
      skillDir,
      skillFile,
      rootExists: fs.existsSync(t.root),
      registered,
    }
  })
}

function extOf(p) {
  const base = path.basename(String(p || ''))
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

function normKey(p) {
  const n = path.normalize(String(p || ''))
  return process.platform === 'win32' ? n.toLowerCase() : n
}

const STANDALONE_SCRIPT_EXTS = new Set(['py', 'pyw', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'bat', 'cmd'])

export function isScriptPath(p) {
  return STANDALONE_SCRIPT_EXTS.has(extOf(p))
}

function runCmdFor(lang, filePath) {
  const quoted = `"${filePath}"`
  const ext = extOf(filePath)
  if (lang === 'python') return `python ${quoted}`
  if (lang === 'powershell') return `powershell -NoProfile -ExecutionPolicy Bypass -File ${quoted}`
  if (lang === 'node') return ext === 'ts' ? `npx tsx ${quoted}` : `node ${quoted}`
  if (ext === 'bat' || ext === 'cmd') return quoted
  return `bash ${quoted}`
}

export function analyzeScriptFile(filePath) {
  const ext = extOf(filePath)
  const lang = LANG_BY_EXT[ext] || 'other'
  let head = ''
  let size = 0
  let mtime = 0
  try {
    const st = fs.statSync(filePath)
    size = st.size
    mtime = st.mtimeMs
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(Math.min(st.size, 8192))
      const n = fs.readSync(fd, buf, 0, buf.length, 0)
      head = buf.subarray(0, n).toString('utf8').replace(/^\uFEFF/, '')
    } finally {
      fs.closeSync(fd)
    }
  } catch { /* ignore */ }

  const lines = head.split(/\r?\n/).slice(0, 80)
  let summary = ''

  // 1) PowerShell .SYNOPSIS
  const synIdx = lines.findIndex(l => /^\s*\.SYNOPSIS\b/i.test(l))
  if (synIdx >= 0) {
    for (let i = synIdx + 1; i < Math.min(lines.length, synIdx + 6); i++) {
      const t = lines[i].replace(/^\s*#*\s*/, '').trim()
      if (t && !t.startsWith('.')) { summary = t; break }
    }
  }

  // 2) Python 三引号 docstring
  if (!summary && lang === 'python') {
    const m = head.match(/^(?:\s*#[^\n]*\n)*\s*(?:r|u|f)?(?:"{3}|'{3})([\s\S]*?)(?:"{3}|'{3})/)
    if (m && m[1]) {
      const firstLine = m[1].split(/\r?\n/).map(s => s.trim()).find(Boolean)
      if (firstLine) summary = firstLine
    }
  }

  // 3) 头部注释（//, #, /* */），允许跳过 PowerShell 顶部的 param(...) 声明块
  if (!summary) {
    let psParamDepth = 0
    for (const raw of lines.slice(0, 32)) {
      const line = raw.trim()
      if (!line) continue
      if (line.startsWith('#!') || /coding[:=]\s*utf-?8/i.test(line) || line === "'use strict'" || line === '"use strict"') continue
      if (lang === 'powershell') {
        if (psParamDepth === 0 && /^param\s*\(/i.test(line)) {
          psParamDepth += (line.match(/\(/g) || []).length - (line.match(/\)/g) || []).length
          continue
        }
        if (psParamDepth > 0) {
          psParamDepth += (line.match(/\(/g) || []).length - (line.match(/\)/g) || []).length
          continue
        }
      }
      if (/^(\/\/|#|\/\*|\*|REM\b|::)/i.test(line)) {
        const cleaned = line
          .replace(/^(\/\/+|#+|\/\*+|\*+|REM\b|::)\s*/i, '')
          .replace(/\*\/$/, '')
          .trim()
        if (cleaned && cleaned.length >= 4 && !/^[-=_*#]{4,}$/.test(cleaned)) {
          summary = cleaned
          break
        }
      } else if (!/^(import|from|const|let|var|using|set|@echo)/i.test(line)) {
        break
      }
    }
  }

  // 提取参数提示
  const argSet = new Set()
  if (lang === 'python') {
    for (const m of head.matchAll(/add_argument\(\s*['"](--?[a-zA-Z0-9_-]+)['"]/g)) argSet.add(m[1])
  } else if (lang === 'powershell') {
    const pm = head.match(/param\s*\(([\s\S]{0,1200}?)\)/i)
    if (pm) {
      for (const m of pm[1].matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) argSet.add('-' + m[1])
    }
  } else if (lang === 'node') {
    for (const m of head.matchAll(/['"](--[a-zA-Z0-9_-]{2,24})['"]/g)) argSet.add(m[1])
  }
  const argsHint = [...argSet].slice(0, 6)

  const hasStructure = /(?:^|\n)\s*(?:def |function |async function |class |export |param\s*\()/i.test(head)
  const base = path.basename(filePath)
  const isDraft = DRAFT_NAME_RE.test(base) || (size < 240 && !hasStructure)

  return {
    lang,
    ext,
    size,
    mtime,
    summary: summary ? (summary.length > 100 ? summary.slice(0, 100) + '…' : summary) : '',
    argsHint,
    runCmd: runCmdFor(lang, filePath),
    quality: isDraft ? 'draft' : 'useful',
  }
}

export async function readLibraryConfig(storage, home = os.homedir()) {
  let raw = null
  try { raw = await storage.readJson(STORE_FILE) } catch { /* ignore */ }
  const cfg = raw && typeof raw === 'object' ? raw : {}
  const libraryDir = typeof cfg.libraryDir === 'string' && cfg.libraryDir.trim()
    ? path.normalize(cfg.libraryDir.trim())
    : defaultLibraryDir(home)
  const stars = cfg.stars && typeof cfg.stars === 'object' ? cfg.stars : {}
  const harnesses = Array.isArray(cfg.harnesses) ? cfg.harnesses.filter(x => typeof x === 'string') : ['agents', 'agy', 'claude', 'codex', 'dsh']
  return { libraryDir, stars, harnesses }
}

async function writeLibraryConfig(storage, cfg) {
  await storage.writeJson(STORE_FILE, {
    schema: 1,
    libraryDir: cfg.libraryDir,
    stars: cfg.stars || {},
    harnesses: cfg.harnesses || [],
  })
}

export function readLibraryManifest(libraryDir) {
  const mf = path.join(libraryDir, 'manifest.json')
  try {
    if (fs.existsSync(mf)) {
      const parsed = JSON.parse(fs.readFileSync(mf, 'utf8'))
      if (parsed && Array.isArray(parsed.scripts)) return parsed
    }
  } catch { /* ignore */ }
  return { schema: 1, libraryDir, updatedAt: '', scripts: [] }
}

export async function listScriptsView(storage, scanResult, opts = {}) {
  const home = opts.home || os.homedir()
  const cfg = await readLibraryConfig(storage, home)
  const manifest = readLibraryManifest(cfg.libraryDir)
  const archivedBySource = new Map()
  const archivedByRel = new Map()
  for (const s of manifest.scripts) {
    if (s.sourcePath) archivedBySource.set(normKey(s.sourcePath), s)
    if (s.archivedPath) archivedByRel.set(normKey(s.archivedPath), s)
  }

  const items = []
  const seen = new Set()

  // 1) 来自四家 Agent 会话产物中的脚本
  for (const f of (scanResult?.files || [])) {
    if (!f.exists) continue
    if (f.category !== 'script' && !isScriptPath(f.path)) continue
    const k = normKey(f.path)
    if (seen.has(k) || archivedByRel.has(k)) continue
    seen.add(k)

    const meta = analyzeScriptFile(f.path)
    const star = cfg.stars[k] || null
    const archived = archivedBySource.get(k) || null
    items.push({
      path: f.path,
      name: f.name,
      dir: f.dir,
      lang: meta.lang,
      ext: meta.ext,
      size: meta.size || f.size,
      mtime: meta.mtime || f.mtime,
      summary: (star && star.note) || meta.summary,
      autoSummary: meta.summary,
      argsHint: meta.argsHint,
      runCmd: meta.runCmd,
      quality: (star?.starred || archived) ? 'useful' : meta.quality,
      starred: !!(star && star.starred),
      tags: Array.isArray(star?.tags) ? star.tags : [],
      agents: f.agents || [],
      sessionTitle: f.sessions?.[0]?.title || '',
      archived: !!archived,
      archivedPath: archived?.archivedPath || '',
      archivedId: archived?.id || '',
    })
  }

  // 2) 已经归档到主脚本库但原会话已清理的脚本，也一并展示
  for (const s of manifest.scripts) {
    if (!s.archivedPath || !fs.existsSync(s.archivedPath)) continue
    const sk = s.sourcePath ? normKey(s.sourcePath) : ''
    if (sk && seen.has(sk)) continue
    const ak = normKey(s.archivedPath)
    if (seen.has(ak)) continue
    seen.add(ak)
    const meta = analyzeScriptFile(s.archivedPath)
    items.push({
      path: s.archivedPath,
      name: s.name || path.basename(s.archivedPath),
      dir: path.dirname(s.archivedPath),
      lang: s.lang || meta.lang,
      ext: extOf(s.archivedPath),
      size: meta.size,
      mtime: meta.mtime,
      summary: s.summary || meta.summary,
      autoSummary: meta.summary,
      argsHint: s.argsHint || meta.argsHint,
      runCmd: s.runCmd || meta.runCmd,
      quality: 'useful',
      starred: true,
      tags: s.tags || [],
      agents: s.sourceAgent ? [s.sourceAgent] : [],
      sessionTitle: s.sourceSession || '已归档脚本库',
      archived: true,
      archivedPath: s.archivedPath,
      archivedId: s.id,
    })
  }

  // 排序：已星标 / 已归档 / 有用脚本优先，再按修改时间倒序
  items.sort((a, b) =>
    (Number(b.starred) - Number(a.starred)) ||
    (Number(b.archived) - Number(a.archived)) ||
    (Number(b.quality === 'useful') - Number(a.quality === 'useful')) ||
    (b.mtime - a.mtime)
  )

  const byLang = { python: 0, powershell: 0, node: 0, shell: 0, other: 0 }
  for (const it of items) byLang[it.lang] = (byLang[it.lang] || 0) + 1

  const targets = harnessTargets(home)
  return {
    libraryDir: cfg.libraryDir,
    libraryExists: fs.existsSync(cfg.libraryDir),
    archivedCount: manifest.scripts.filter(s => s.archivedPath && fs.existsSync(s.archivedPath)).length,
    harnesses: targets,
    selectedHarnesses: cfg.harnesses,
    summary: {
      total: items.length,
      useful: items.filter(x => x.quality === 'useful').length,
      draft: items.filter(x => x.quality !== 'useful').length,
      starred: items.filter(x => x.starred).length,
      byLang,
    },
    items: items.slice(0, 300),
    agentPromptSnippet: buildAgentPromptSnippet(cfg.libraryDir),
  }
}

export async function updateScriptMeta(storage, params = {}, home = os.homedir()) {
  const cfg = await readLibraryConfig(storage, home)
  if (typeof params.libraryDir === 'string' && params.libraryDir.trim()) {
    cfg.libraryDir = path.normalize(params.libraryDir.trim())
  }
  if (Array.isArray(params.harnesses)) {
    cfg.harnesses = params.harnesses.filter(x => typeof x === 'string')
  }
  if (params.path) {
    const k = normKey(params.path)
    const cur = cfg.stars[k] || { starred: false, note: '', tags: [] }
    if (typeof params.starred === 'boolean') cur.starred = params.starred
    if (typeof params.note === 'string') cur.note = params.note.trim().slice(0, 160)
    if (Array.isArray(params.tags)) {
      cur.tags = params.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 8)
    }
    if (!cur.starred && !cur.note && cur.tags.length === 0) delete cfg.stars[k]
    else cfg.stars[k] = cur
  }
  await writeLibraryConfig(storage, cfg)
  return { ok: true, libraryDir: cfg.libraryDir, harnesses: cfg.harnesses }
}

function safeFileName(name) {
  return String(name || 'script').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'script'
}

function ensureBomIfPs1(filePath, buf) {
  if (extOf(filePath) !== 'ps1') return buf
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), buf])
}

function buildIndexMarkdown(manifest) {
  const lines = [
    '# 本地 Agent 脚本汇总库 (INDEX)',
    '',
    `- 主目录：\`${manifest.libraryDir}\``,
    `- 更新时间：${manifest.updatedAt}`,
    `- 已归档脚本数：${manifest.scripts.length}`,
    `- 机器索引：\`${path.join(manifest.libraryDir, 'manifest.json')}\``,
    '',
  ]
  const groups = new Map()
  for (const s of manifest.scripts) {
    const k = s.lang || 'other'
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(s)
  }
  const langNames = { python: 'Python 脚本', powershell: 'PowerShell 脚本', node: 'Node.js / TS 脚本', shell: 'Shell / Bat 脚本', other: '其他脚本' }
  for (const [lang, list] of groups) {
    lines.push(`## ${langNames[lang] || lang} (${list.length})`, '')
    lines.push('| 脚本 | 用途摘要 | 参数提示 | 运行命令 | 来源 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const s of list) {
      const sum = (s.summary || '（暂无说明）').replace(/\|/g, '\\|')
      const args = (s.argsHint && s.argsHint.length) ? `\`${s.argsHint.join(' ')}\`` : '-'
      const cmd = `\`${s.runCmd.replace(/`/g, '')}\``
      const src = [s.sourceAgent, s.sourceSession].filter(Boolean).join(' · ').replace(/\|/g, '\\|') || '-'
      lines.push(`| \`${s.relPath}\` | ${sum} | ${args} | ${cmd} | ${src} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function buildSkillMarkdown(manifest) {
  const lines = [
    '---',
    `name: ${SKILL_NAME}`,
    `description: Local reusable utility scripts curated from past Agent sessions (${manifest.scripts.length} scripts in ${manifest.libraryDir}). Check this skill before writing repetitive automation, validation, build, or diagnostic scripts from scratch.`,
    '---',
    '',
    MANAGED_MARKER,
    '',
    '# Local Agent Script Library',
    '',
    `This library is maintained at \`${manifest.libraryDir}\` (machine-readable catalog: \`${path.join(manifest.libraryDir, 'manifest.json')}\`).`,
    '',
    '## How to Use',
    '1. Match the user task against the catalog below (or read `manifest.json` for full tags and paths).',
    '2. Inspect the script source first if arguments or side effects are unclear, then run it directly instead of rewriting from scratch.',
    '3. Keep scripts read-only inside the library unless the user asks to upgrade a library script.',
    '',
    `## Script Catalog (${manifest.scripts.length})`,
    '',
  ]
  if (manifest.scripts.length === 0) {
    lines.push('_No scripts archived yet._', '')
  } else {
    for (const s of manifest.scripts) {
      const tags = (s.tags && s.tags.length) ? ` [${s.tags.join(', ')}]` : ''
      const args = (s.argsHint && s.argsHint.length) ? ` | Args: \`${s.argsHint.join(', ')}\`` : ''
      lines.push(`- **${s.name}** (\`${s.lang}\`)${tags}: ${s.summary || 'Utility script'}`)
      lines.push(`  - Path: \`${s.archivedPath}\``)
      lines.push(`  - Run: \`${s.runCmd}\`${args}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

export function buildAgentPromptSnippet(libraryDir) {
  return [
    `本机常用工具脚本库位于 \`${libraryDir}\`（索引：\`${path.join(libraryDir, 'manifest.json')}\` 与 \`${path.join(libraryDir, 'SKILL.md')}\`）。`,
    '当需要编写重复性自动化/校验/排查脚本时，请先查阅脚本库目录，有现成可用脚本直接复用。',
  ].join('\n')
}

export async function syncHarnessSkills(libraryDir, manifest, selectedHarnesses, home = os.homedir()) {
  const skillContent = buildSkillMarkdown(manifest)
  const wanted = new Set(Array.isArray(selectedHarnesses) ? selectedHarnesses : [])
  const targets = harnessTargets(home)
  const synced = []
  const removed = []

  for (const t of targets) {
    if (wanted.has(t.id)) {
      await fsp.mkdir(t.skillDir, { recursive: true })
      await fsp.writeFile(t.skillFile, skillContent, 'utf8')
      synced.push({ id: t.id, label: t.label, path: t.skillFile })
    } else if (t.registered) {
      // 只清理带有本插件 MANAGED_MARKER 的目录，绝不动其他技能
      try {
        await fsp.rm(t.skillDir, { recursive: true, force: true })
        removed.push(t.id)
      } catch { /* ignore */ }
    }
  }
  return { synced, removed }
}

export async function archiveScripts(storage, params = {}, home = os.homedir()) {
  const cfg = await readLibraryConfig(storage, home)
  const libraryDir = (typeof params.libraryDir === 'string' && params.libraryDir.trim())
    ? path.normalize(params.libraryDir.trim())
    : cfg.libraryDir
  const harnesses = Array.isArray(params.harnesses) ? params.harnesses : cfg.harnesses
  const entries = Array.isArray(params.entries) ? params.entries : []

  if (entries.length === 0 && !params.syncOnly) {
    throw new Error('请先勾选至少一个要归档的脚本')
  }

  await fsp.mkdir(libraryDir, { recursive: true })
  const manifest = readLibraryManifest(libraryDir)
  manifest.libraryDir = libraryDir
  const existingById = new Map(manifest.scripts.map(s => [s.id, s]))

  const archived = []
  for (const entry of entries) {
    const src = path.normalize(String(entry.path || '').trim())
    if (!src || !path.isAbsolute(src) || !fs.existsSync(src)) continue
    const meta = analyzeScriptFile(src)
    const lang = meta.lang === 'other' ? 'other' : meta.lang
    const subDir = path.join(libraryDir, 'scripts', lang)
    await fsp.mkdir(subDir, { recursive: true })

    const baseName = safeFileName(entry.name || path.basename(src))
    const dest = path.join(subDir, baseName)
    let rawBytes = await fsp.readFile(src)
    rawBytes = ensureBomIfPs1(dest, rawBytes)
    if (normKey(src) !== normKey(dest)) {
      await fsp.writeFile(dest, rawBytes)
    }

    const sha256 = crypto.createHash('sha256').update(rawBytes).digest('hex')
    const relPath = `scripts/${lang}/${baseName}`
    const id = `${lang}/${baseName}`
    const k = normKey(src)
    const star = cfg.stars[k] || {}

    const record = {
      id,
      name: baseName,
      lang,
      relPath,
      archivedPath: dest,
      sourcePath: src,
      summary: (typeof entry.summary === 'string' && entry.summary.trim()) || star.note || meta.summary || '',
      tags: Array.isArray(entry.tags) && entry.tags.length ? entry.tags : (star.tags || []),
      argsHint: meta.argsHint,
      runCmd: runCmdFor(lang, dest),
      sourceAgent: entry.sourceAgent || '',
      sourceSession: entry.sourceSession || '',
      size: rawBytes.length,
      sha256,
      archivedAt: new Date().toISOString(),
    }
    existingById.set(id, record)
    archived.push(record)
  }

  manifest.scripts = [...existingById.values()]
    .filter(s => s.archivedPath && fs.existsSync(s.archivedPath))
    .sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
  manifest.updatedAt = new Date().toISOString()

  await fsp.writeFile(path.join(libraryDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  await fsp.writeFile(path.join(libraryDir, 'INDEX.md'), buildIndexMarkdown(manifest), 'utf8')
  await fsp.writeFile(path.join(libraryDir, 'SKILL.md'), buildSkillMarkdown(manifest), 'utf8')

  const syncRes = await syncHarnessSkills(libraryDir, manifest, harnesses, home)

  cfg.libraryDir = libraryDir
  cfg.harnesses = harnesses
  await writeLibraryConfig(storage, cfg)

  return {
    libraryDir,
    archivedCount: archived.length,
    totalArchived: manifest.scripts.length,
    synced: syncRes.synced,
    removedHarnesses: syncRes.removed,
    indexPath: path.join(libraryDir, 'INDEX.md'),
    skillPath: path.join(libraryDir, 'SKILL.md'),
    manifestPath: path.join(libraryDir, 'manifest.json'),
    agentPromptSnippet: buildAgentPromptSnippet(libraryDir),
  }
}

export async function removeArchivedScript(storage, id, home = os.homedir()) {
  const cfg = await readLibraryConfig(storage, home)
  const manifest = readLibraryManifest(cfg.libraryDir)
  const target = manifest.scripts.find(s => s.id === id)
  if (!target) throw new Error('未找到该已归档脚本')
  manifest.scripts = manifest.scripts.filter(s => s.id !== id)
  manifest.updatedAt = new Date().toISOString()
  // 仅从归档库移除（不删除原工程目录里的源文件）
  if (target.archivedPath && normKey(target.archivedPath).startsWith(normKey(cfg.libraryDir))) {
    await fsp.unlink(target.archivedPath).catch(() => {})
  }
  await fsp.writeFile(path.join(cfg.libraryDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  await fsp.writeFile(path.join(cfg.libraryDir, 'INDEX.md'), buildIndexMarkdown(manifest), 'utf8')
  await fsp.writeFile(path.join(cfg.libraryDir, 'SKILL.md'), buildSkillMarkdown(manifest), 'utf8')
  await syncHarnessSkills(cfg.libraryDir, manifest, cfg.harnesses, home)
  return { removed: id, totalArchived: manifest.scripts.length }
}
