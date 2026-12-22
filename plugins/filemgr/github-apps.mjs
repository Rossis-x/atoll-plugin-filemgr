// GitHub 桌面端软件管理模块（版本检测 + 运行状态 + 自选启动 + 目录打开，零外部依赖）。
// 参考设计：
//   - JadnK/CodeDeck（项目卡片元数据、Windows 独立进程启动、本地目录自动发现）
//   - ImranR98/Obtainium（GitHub Release 无速率限制回退、预发布过滤、语义版本对比）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { execFile, spawn } from 'node:child_process'
import { checkProtection } from './ports.mjs'

const CONFIG_DIR = 'config'
const CONFIG_FILE = 'github-apps.json'
const UA = 'atoll-plugin-filemgr/1.5.1 (+https://github.com/Rossis-x/atoll-plugin-filemgr)'
const REQ_TIMEOUT_MS = 6500

// 常见从 GitHub Releases 发布的 Windows 桌面端软件目录（仅作自动发现匹配，不含任何本机写死路径）
export const KNOWN_GITHUB_APPS = [
  { id: 'atoll', name: 'Atoll', repo: 'Fish-under-sea/Atoll', exeNames: ['atoll.exe', 'dsh-fish.exe'] },
  { id: 'prismux', name: 'Prismux', repo: 'Fish-under-sea/Prismux', exeNames: ['prismux.exe'] },
  { id: 'argus', name: 'Argus', repo: 'Ray-lea/Argus', exeNames: ['argus.exe'] },
  { id: 'rayburst', name: 'Rayburst', repo: 'AnInsomniacy/rayburst', exeNames: ['rayburst.exe'] },
  { id: 'batteryhub', name: 'BatteryHub', repo: 'krisgfx9/Wireless-Device-Battery-Monitor', exeNames: ['batteryhub.exe'] },
  { id: 'pinokio', name: 'Pinokio', repo: 'pinokiocomputer/pinokio', exeNames: ['pinokio.exe'] },
  { id: 'unigetui', name: 'UniGetUI', repo: 'Devolutions/UniGetUI', exeNames: ['unigetui.exe', 'wingetui.exe'] },
  { id: 'cc-switch', name: 'CC Switch', repo: 'farion1231/cc-switch', exeNames: ['cc-switch.exe'] },
  { id: 'zeqi', name: 'ZeQi', repo: 'banbanzhige/zeqi', exeNames: ['zeqi.exe'] },
  { id: 'timbre', name: 'Timbre', repo: 'tonewright/overtone-releases', exeNames: ['timbre.exe'], tagPrefix: 'timbre-' },
  { id: 'clash-verge', name: 'Clash Verge Rev', repo: 'clash-verge-rev/clash-verge-rev', exeNames: ['clash-verge.exe'] },
  { id: 'mihomo-party', name: 'Mihomo Party', repo: 'mihomo-party-org/mihomo-party', exeNames: ['mihomo party.exe'] },
  { id: 'flclash', name: 'FlClash', repo: 'concord-net/FlClash', exeNames: ['flclash.exe'] },
  { id: 'cherry-studio', name: 'Cherry Studio', repo: 'CherryHQ/cherry-studio', exeNames: ['cherry studio.exe'] },
  { id: 'localsend', name: 'LocalSend', repo: 'localsend/localsend', exeNames: ['localsend_app.exe'] },
  { id: 'flow-launcher', name: 'Flow Launcher', repo: 'Flow-Launcher/Flow.Launcher', exeNames: ['flow.launcher.exe'] },
  { id: 'quicklook', name: 'QuickLook', repo: 'QL-Win/QuickLook', exeNames: ['quicklook.exe'] },
  { id: 'pot', name: 'Pot', repo: 'pot-app/pot-desktop', exeNames: ['pot.exe'] },
  { id: 'motrix', name: 'Motrix', repo: 'agalwood/Motrix', exeNames: ['motrix.exe'] },
  { id: 'codedeck', name: 'CodeDeck', repo: 'JadnK/CodeDeck', exeNames: ['codedeck.exe'] },
  { id: 'obsidian', name: 'Obsidian', repo: 'obsidianmd/obsidian-releases', exeNames: ['obsidian.exe'] },
  { id: 'bruno', name: 'Bruno', repo: 'usebruno/bruno', exeNames: ['bruno.exe'] },
  { id: 'rustdesk', name: 'RustDesk', repo: 'rustdesk/rustdesk', exeNames: ['rustdesk.exe'] },
  { id: 'windterm', name: 'WindTerm', repo: 'kingToolbox/WindTerm', exeNames: ['windterm.exe'] },
]

const KNOWN_BY_EXE = new Map()
for (const item of KNOWN_GITHUB_APPS) {
  for (const exe of item.exeNames) KNOWN_BY_EXE.set(exe.toLowerCase(), item)
}

function execFileAsync(file, args, timeout = 8000) {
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

// ---------------------------------------------------------------- 纯工具函数（便于单测）

export function normalizeRepo(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  // 支持 https://github.com/owner/repo(/releases...) 或 git@github.com:owner/repo.git 或 owner/repo
  const urlMatch = s.match(/(?:github\.com[:/])([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i)
  if (urlMatch) {
    const owner = urlMatch[1]
    const repo = urlMatch[2].replace(/\.git$/i, '')
    return `${owner}/${repo}`
  }
  const slugMatch = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/)
  if (slugMatch) {
    return `${slugMatch[1]}/${slugMatch[2].replace(/\.git$/i, '')}`
  }
  return ''
}

export function normalizeVersion(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  // 去掉仓库名或常见前缀（例如 "Prismux v1.0.2" / "release-v3.0.2" / "v1.2.3"）
  const m = s.match(/v?(\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/i)
  if (m) s = m[1]
  else s = s.replace(/^[vV](?=\d)/, '')
  // 去掉构建元数据 +...
  s = s.replace(/\+.*$/, '')
  return s.trim()
}

function parseVersionParts(raw) {
  const norm = normalizeVersion(raw)
  if (!norm) return null
  const dashIdx = norm.indexOf('-')
  const coreStr = dashIdx >= 0 ? norm.slice(0, dashIdx) : norm
  const preStr = dashIdx >= 0 ? norm.slice(dashIdx + 1) : ''
  const nums = coreStr.split('.').map(n => Number.parseInt(n, 10))
  if (!nums.length || nums.some(n => !Number.isFinite(n))) return null
  // Windows PE 版本常见 4 段尾随 0（如 8.4.1.0 / 2027.1.0.0），标准化去掉多余尾随 0（至少保留 3 段或实际段数）
  while (nums.length > 3 && nums[nums.length - 1] === 0) nums.pop()
  const pre = preStr
    ? preStr.split('.').map(part => (/^\d+$/.test(part) ? Number.parseInt(part, 10) : part.toLowerCase()))
    : []
  return { raw: norm, nums, pre }
}

// 返回 <0 表示 local < remote（有更新）；0 表示相等；>0 表示 local > remote；null 表示无法比较
export function compareVersions(localRaw, remoteRaw) {
  const a = parseVersionParts(localRaw)
  const b = parseVersionParts(remoteRaw)
  if (!a || !b) return null
  const len = Math.max(a.nums.length, b.nums.length)
  for (let i = 0; i < len; i++) {
    const av = a.nums[i] || 0
    const bv = b.nums[i] || 0
    if (av !== bv) return av - bv
  }
  // 核心版本相等时：正式版 > 预发布版（SemVer 规范）
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const plen = Math.max(a.pre.length, b.pre.length)
  for (let i = 0; i < plen; i++) {
    if (i >= a.pre.length) return -1
    if (i >= b.pre.length) return 1
    const av = a.pre[i]
    const bv = b.pre[i]
    if (av === bv) continue
    if (typeof av === 'number' && typeof bv === 'number') return av - bv
    if (typeof av === 'number') return -1
    if (typeof bv === 'number') return 1
    return String(av).localeCompare(String(bv))
  }
  return 0
}

export function isPrereleaseTag(tag, title = '') {
  const s = `${tag || ''} ${title || ''}`
  return /(?:^|[-._\s])(alpha|beta|rc|pre|preview|dev|nightly|canary|snapshot)(?:[-._\s\d]|$)/i.test(s)
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

export function parseReleasesAtom(xml) {
  const entries = []
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
  let m
  while ((m = re.exec(String(xml || ''))) !== null) {
    const block = m[1]
    const linkM = block.match(/<link\b[^>]*\bhref="([^"]+)"/i)
    const titleM = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
    const updM = block.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i)
    const idM = block.match(/<id\b[^>]*>([\s\S]*?)<\/id>/i)
    const href = linkM ? decodeXmlEntities(linkM[1]) : ''
    let tag = ''
    const tagFromHref = href.match(/\/releases\/tag\/([^/?#]+)/i)
    if (tagFromHref) {
      try { tag = decodeURIComponent(tagFromHref[1]) } catch { tag = tagFromHref[1] }
    } else if (idM) {
      const parts = idM[1].trim().split('/')
      tag = parts[parts.length - 1] || ''
    }
    const title = titleM ? decodeXmlEntities(titleM[1]).trim() : tag
    const publishedAt = updM ? updM[1].trim() : ''
    if (!tag) continue
    entries.push({
      tag,
      version: normalizeVersion(tag) || normalizeVersion(title) || tag,
      title,
      releaseUrl: href,
      publishedAt,
      prerelease: isPrereleaseTag(tag, title),
    })
  }
  return entries
}

function splitArgs(argStr) {
  const s = String(argStr || '').trim()
  if (!s) return []
  const out = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = '' }
    } else {
      cur += ch
    }
  }
  if (cur) out.push(cur)
  return out
}

function pickBestPeVersion(fileVer, prodVer) {
  const fv = normalizeVersion(fileVer)
  const pv = normalizeVersion(prodVer)
  if (!fv && !pv) return ''
  if (fv && !pv) return fv
  if (!fv && pv) return pv
  // 如果其中一个带预发布后缀（如 Prismux: FileVersion=0.5.4-rc.3, ProductVersion=0.5.4.0），优先保留更精确的那个
  if (fv.includes('-') && !pv.includes('-')) return fv
  if (pv.includes('-') && !fv.includes('-')) return pv
  // 去掉 4 段尾随 .0 后优先展示较简洁的版本（如 2027.1.0 优于 2027.1.0.0）
  const fvClean = fv.replace(/^(\d+\.\d+\.\d+)\.0$/, '$1')
  const pvClean = pv.replace(/^(\d+\.\d+\.\d+)\.0$/, '$1')
  return pvClean.length <= fvClean.length ? pvClean : fvClean
}

function readPackageVersionFallback(dirPath) {
  if (!dirPath) return ''
  const cands = [
    path.join(dirPath, 'package.json'),
    path.join(dirPath, 'resources', 'app', 'package.json'),
  ]
  for (const p of cands) {
    try {
      if (!fs.existsSync(p)) continue
      const pkg = JSON.parse(fs.readFileSync(p, 'utf8'))
      if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
        return normalizeVersion(pkg.version)
      }
    } catch { /* ignore */ }
  }
  return ''
}

// ---------------------------------------------------------------- Windows 系统代理感知 HTTPS 请求

let proxyCache = { checkedAt: 0, url: '' }

async function resolveProxyUrl() {
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || ''
  if (envProxy) return envProxy.trim()
  if (process.platform !== 'win32') return ''
  if (Date.now() - proxyCache.checkedAt < 60_000) return proxyCache.url
  let found = ''
  try {
    const ps = "$p = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction SilentlyContinue; if ($p -and $p.ProxyEnable -eq 1 -and $p.ProxyServer) { $p.ProxyServer }"
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], 3000)
    const raw = stdout.trim()
    if (raw) {
      // 处理 "http=127.0.0.1:7896;https=127.0.0.1:7896" 或 "127.0.0.1:7896"
      let hostPort = raw
      if (raw.includes('=')) {
        const httpsPair = raw.split(';').find(x => /^https=/i.test(x.trim()))
        const httpPair = raw.split(';').find(x => /^http=/i.test(x.trim()))
        const picked = httpsPair || httpPair || raw.split(';')[0]
        hostPort = picked.split('=').slice(1).join('=').trim()
      }
      if (hostPort) found = /^https?:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`
    }
  } catch { /* 无代理时忽略 */ }
  proxyCache = { checkedAt: Date.now(), url: found }
  return found
}

function httpsRequestOnce(urlStr, opts = {}) {
  const { method = 'GET', headers = {}, proxyUrl = '', timeout = REQ_TIMEOUT_MS } = opts
  const target = new URL(urlStr)
  const port = Number(target.port) || 443
  const reqHeaders = {
    'User-Agent': UA,
    'Accept': '*/*',
    ...headers,
  }

  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (err, val) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(val)
    }
    const timer = setTimeout(() => finish(new Error(`请求超时 (${timeout}ms)`)), timeout)

    const sendHttps = socket => {
      const reqOpts = {
        host: target.hostname,
        port,
        path: target.pathname + target.search,
        method,
        headers: reqHeaders,
        servername: target.hostname,
      }
      if (socket) {
        reqOpts.createConnection = () => tls.connect({ socket, servername: target.hostname })
      }
      const req = https.request(reqOpts, res => {
        const chunks = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => {
          finish(null, {
            status: res.statusCode || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
        res.on('error', err => finish(err))
      })
      req.on('error', err => finish(err))
      req.end()
    }

    if (proxyUrl) {
      try {
        const pUrl = new URL(proxyUrl)
        const connectReq = http.request({
          host: pUrl.hostname,
          port: Number(pUrl.port) || 80,
          method: 'CONNECT',
          path: `${target.hostname}:${port}`,
          headers: { Host: `${target.hostname}:${port}` },
        })
        connectReq.on('connect', (res, socket) => {
          if (res.statusCode === 200) {
            sendHttps(socket)
          } else {
            socket.destroy()
            // 代理隧道失败时回退直连
            sendHttps(null)
          }
        })
        connectReq.on('error', () => {
          // 代理未开启或连接失败时自动回退直连
          sendHttps(null)
        })
        connectReq.end()
        return
      } catch { /* 解析代理失败则直连 */ }
    }
    sendHttps(null)
  })
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

async function httpsRequestFollow(urlStr, opts = {}) {
  const { maxRedirects = 5, stopOnLocation = null, ...reqOpts } = opts
  let current = urlStr
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await httpsRequestOnce(current, reqOpts)
    const loc = String(res.headers?.location || '').trim()
    if (!REDIRECT_STATUSES.has(res.status) || !loc) {
      return { ...res, finalUrl: current }
    }
    let nextUrl = ''
    try { nextUrl = new URL(loc, current).toString() } catch { return { ...res, finalUrl: current } }
    if (typeof stopOnLocation === 'function' && stopOnLocation(nextUrl, res)) {
      return { ...res, headers: { ...res.headers, location: nextUrl }, finalUrl: nextUrl }
    }
    const nextHost = new URL(nextUrl).hostname.toLowerCase()
    if (nextHost !== 'github.com' && nextHost !== 'api.github.com') {
      return { ...res, finalUrl: current }
    }
    current = nextUrl
  }
  throw new Error('GitHub 重定向次数过多')
}

async function fetchLatestFromGitHub(repo, includePrerelease = false, tagPrefix = '') {
  const slug = normalizeRepo(repo)
  if (!slug) throw new Error('无效的 GitHub 仓库地址（格式应为 owner/repo）')
  const prefix = String(tagPrefix || '').trim().toLowerCase()
  const matchTag = tag => (!prefix || String(tag || '').toLowerCase().startsWith(prefix))
  const proxyUrl = await resolveProxyUrl()
  const baseUrl = `https://github.com/${slug}`
  let lastErr = null

  // 路径 1：稳定版且未指定 tag 前缀时，优先走 /releases/latest 重定向跳转（完全不消耗 GitHub API 额度！）
  // 自动跟随仓库更名/迁移产生的 301/302 跳转，直到命中 /releases/tag/<tag>
  let redirectTag = ''
  let redirectUrl = ''
  if (!includePrerelease && !prefix) {
    try {
      const r = await httpsRequestFollow(`${baseUrl}/releases/latest`, {
        method: 'HEAD',
        proxyUrl,
        stopOnLocation: nextUrl => /\/releases\/tag\/([^/?#]+)/i.test(nextUrl),
      })
      const loc = String(r.headers?.location || '')
      const m = loc.match(/\/releases\/tag\/([^/?#]+)/i)
      if (m) {
        try { redirectTag = decodeURIComponent(m[1]) } catch { redirectTag = m[1] }
        redirectUrl = loc.startsWith('http') ? loc : `https://github.com${loc}`
      }
    } catch (e) {
      lastErr = e
    }
  }

  // 路径 2：拉取 releases.atom（无 API 限流，自动跟随仓库更名 301/302，拿到精确发布时间、预发布过滤与多组件 tagPrefix 过滤）
  try {
    const atomRes = await httpsRequestFollow(`${baseUrl}/releases.atom`, {
      method: 'GET',
      headers: { Accept: 'application/atom+xml,application/xml,text/xml' },
      proxyUrl,
    })
    if (atomRes.status === 200 && atomRes.body) {
      const entries = parseReleasesAtom(atomRes.body).filter(e => matchTag(e.tag))
      if (redirectTag && matchTag(redirectTag)) {
        const matched = entries.find(e => e.tag === redirectTag)
        return {
          tag: redirectTag,
          latestVersion: normalizeVersion(redirectTag) || matched?.version || redirectTag,
          releaseName: matched?.title || redirectTag,
          releaseUrl: redirectUrl || matched?.releaseUrl || `${baseUrl}/releases/tag/${encodeURIComponent(redirectTag)}`,
          publishedAt: matched?.publishedAt || '',
          prerelease: false,
          source: 'redirect+atom',
          checkedAt: Date.now(),
          error: '',
        }
      }
      const picked = includePrerelease ? entries[0] : (entries.find(e => !e.prerelease) || entries[0])
      if (picked) {
        return {
          tag: picked.tag,
          latestVersion: picked.version,
          releaseName: picked.title || picked.tag,
          releaseUrl: picked.releaseUrl || `${baseUrl}/releases/tag/${encodeURIComponent(picked.tag)}`,
          publishedAt: picked.publishedAt || '',
          prerelease: !!picked.prerelease,
          source: 'atom',
          checkedAt: Date.now(),
          error: '',
        }
      }
    } else if (atomRes.status === 404) {
      throw new Error(`仓库不存在或为私有仓库 (${slug})`)
    }
  } catch (e) {
    lastErr = e
  }

  // 如果 Step 1 已成功拿到重定向标签，即使 atom 失败也直接返回成功结果
  if (redirectTag && matchTag(redirectTag)) {
    return {
      tag: redirectTag,
      latestVersion: normalizeVersion(redirectTag) || redirectTag,
      releaseName: redirectTag,
      releaseUrl: redirectUrl || `${baseUrl}/releases/tag/${encodeURIComponent(redirectTag)}`,
      publishedAt: '',
      prerelease: false,
      source: 'redirect',
      checkedAt: Date.now(),
      error: '',
    }
  }

  // 路径 3：回退公开 GitHub REST API（零令牌只读，绝不读取用户推送令牌）
  try {
    const apiHeaders = { Accept: 'application/vnd.github+json' }
    const apiPath = (includePrerelease || prefix)
      ? `https://api.github.com/repos/${slug}/releases?per_page=20`
      : `https://api.github.com/repos/${slug}/releases/latest`
    const apiRes = await httpsRequestFollow(apiPath, { method: 'GET', headers: apiHeaders, proxyUrl })
    if (apiRes.status === 200) {
      const parsed = JSON.parse(apiRes.body)
      const rel = Array.isArray(parsed)
        ? parsed.find(x => x && !x.draft && (includePrerelease || !x.prerelease) && matchTag(x.tag_name))
        : (parsed && matchTag(parsed.tag_name) ? parsed : null)
      if (rel && rel.tag_name) {
        return {
          tag: String(rel.tag_name),
          latestVersion: normalizeVersion(rel.tag_name) || normalizeVersion(rel.name) || String(rel.tag_name),
          releaseName: String(rel.name || rel.tag_name),
          releaseUrl: String(rel.html_url || `${baseUrl}/releases/tag/${encodeURIComponent(rel.tag_name)}`),
          publishedAt: String(rel.published_at || rel.created_at || ''),
          prerelease: !!rel.prerelease,
          source: 'api',
          checkedAt: Date.now(),
          error: '',
        }
      }
    }
    if (apiRes.status === 403 && String(apiRes.headers?.['x-ratelimit-remaining'] || '') === '0') {
      throw new Error('GitHub API 匿名限流 (HTTP 403)')
    }
    throw new Error(`GitHub 返回 HTTP ${apiRes.status}`)
  } catch (e) {
    throw new Error(e?.message || lastErr?.message || '检查 GitHub Release 失败')
  }
}

// ---------------------------------------------------------------- 存储读写

function sanitizeAppEntry(raw, fallbackId = '') {
  const repo = normalizeRepo(raw.repo || '')
  const exePath = String(raw.exePath || '').trim().replace(/^"|"$/g, '')
  const dirPath = String(raw.dirPath || '').trim().replace(/^"|"$/g, '') || (exePath ? path.dirname(exePath) : '')
  const processName = String(raw.processName || '').trim() || (exePath ? path.basename(exePath) : '')
  const defaultName = exePath
    ? path.basename(exePath, path.extname(exePath))
    : (repo ? repo.split('/')[1] : '未命名软件')
  const name = String(raw.name || '').trim() || defaultName
  const idBase = String(raw.id || fallbackId || '').trim() ||
    `${name}-${Date.now().toString(36)}`.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')

  return {
    id: idBase,
    name,
    repo,
    exePath,
    dirPath,
    args: String(raw.args || '').trim(),
    processName,
    localVersionOverride: String(raw.localVersionOverride || '').trim(),
    tagPrefix: String(raw.tagPrefix || '').trim(),
    includePrerelease: !!raw.includePrerelease,
    favorite: !!raw.favorite,
    lastCheck: raw.lastCheck && typeof raw.lastCheck === 'object' ? {
      tag: String(raw.lastCheck.tag || ''),
      latestVersion: String(raw.lastCheck.latestVersion || ''),
      releaseName: String(raw.lastCheck.releaseName || ''),
      releaseUrl: String(raw.lastCheck.releaseUrl || ''),
      publishedAt: String(raw.lastCheck.publishedAt || ''),
      prerelease: !!raw.lastCheck.prerelease,
      source: String(raw.lastCheck.source || ''),
      checkedAt: Number(raw.lastCheck.checkedAt) || 0,
      error: String(raw.lastCheck.error || ''),
    } : null,
    lastLaunchedAt: Number(raw.lastLaunchedAt) || 0,
  }
}

async function readStore(storage) {
  try {
    const raw = await storage.read(CONFIG_DIR, CONFIG_FILE)
    if (!raw) return null
    const data = JSON.parse(raw)
    const apps = Array.isArray(data?.apps) ? data.apps.map(a => sanitizeAppEntry(a)) : []
    return { schema: 1, apps }
  } catch {
    return null
  }
}

async function writeStore(storage, state) {
  const payload = {
    schema: 1,
    apps: (state.apps || []).map(a => sanitizeAppEntry(a)),
  }
  await storage.write(CONFIG_DIR, CONFIG_FILE, JSON.stringify(payload, null, 2))
  return payload
}

// ---------------------------------------------------------------- Windows 运行态与 PE 版本批量采样

async function sampleRuntimeAndVersions(exePaths) {
  const procs = []
  const fileInfo = new Map()
  if (process.platform !== 'win32') return { procs, fileInfo }

  const uniqueExes = [...new Set((exePaths || []).filter(Boolean))]
  const b64List = Buffer.from(JSON.stringify(uniqueExes), 'utf8').toString('base64')
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, Name, ExecutablePath, WorkingSetSize);',
    `$paths = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64List}')) | ConvertFrom-Json;`,
    '$files = @();',
    'foreach ($p in @($paths)) {',
    '  if (-not $p) { continue }',
    '  $exists = Test-Path -LiteralPath $p -PathType Leaf;',
    '  $fv = ""; $pv = "";',
    '  if ($exists) { try { $vi = (Get-Item -LiteralPath $p).VersionInfo; $fv = [string]$vi.FileVersion; $pv = [string]$vi.ProductVersion } catch {} }',
    '  $files += [PSCustomObject]@{ path = $p; exists = $exists; fileVer = $fv; prodVer = $pv };',
    '}',
    '@{ procs = $procs; files = $files } | ConvertTo-Json -Compress -Depth 3',
  ].join(' ')

  try {
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], 8000)
    const raw = stdout.trim()
    if (raw) {
      const parsed = JSON.parse(raw)
      for (const p of (Array.isArray(parsed.procs) ? parsed.procs : (parsed.procs ? [parsed.procs] : []))) {
        if (!p || !Number.isInteger(Number(p.ProcessId))) continue
        procs.push({
          pid: Number(p.ProcessId),
          name: String(p.Name || ''),
          exePath: String(p.ExecutablePath || ''),
          memBytes: Number(p.WorkingSetSize) || 0,
        })
      }
      for (const f of (Array.isArray(parsed.files) ? parsed.files : (parsed.files ? [parsed.files] : []))) {
        if (!f || !f.path) continue
        fileInfo.set(String(f.path).toLowerCase(), {
          exists: !!f.exists,
          fileVer: String(f.fileVer || ''),
          prodVer: String(f.prodVer || ''),
        })
      }
    }
  } catch { /* 留空回退 */ }
  return { procs, fileInfo }
}

function normPathKey(p) {
  return String(p || '').trim().replace(/\//g, '\\').toLowerCase()
}

function assertLocalPathSafe(rawPath, { label = '路径', requireExe = false } = {}) {
  const clean = String(rawPath || '').trim().replace(/^"|"$/g, '')
  if (!clean) return ''
  if (/^(\\\\|\/\/)/.test(clean)) {
    throw new Error(`${label}不允许使用 UNC 网络路径`)
  }
  if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(clean)) {
    throw new Error(`${label}必须为本机绝对路径（如 C:\\... 或 F:\\...）`)
  }
  if (requireExe) {
    const ext = path.extname(clean).toLowerCase()
    if (ext !== '.exe' && ext !== '.lnk') {
      throw new Error('可执行文件仅允许选择本地 .exe 或 .lnk 文件')
    }
  }
  return clean
}

function checkAppCloseProtection(procNameLower, pids, exePath) {
  const probePids = pids && pids.length ? pids : [999999]
  for (const pid of probePids) {
    const res = checkProtection(pid, { name: procNameLower, exePath: exePath || '', cmdLine: '' }, { allowUserDesktopApps: true })
    if (res.protected) return res
  }
  return { protected: false, protectReason: '' }
}

function enrichApp(app, procs, fileInfo) {
  const exeKey = normPathKey(app.exePath)
  const procNameLower = String(app.processName || (app.exePath ? path.basename(app.exePath) : '')).toLowerCase()
  const fi = exeKey ? fileInfo.get(exeKey) : null
  const exeExists = fi ? fi.exists : !!(app.exePath && fs.existsSync(app.exePath))
  const dirExists = !!(app.dirPath && fs.existsSync(app.dirPath))

  // 进程匹配：优先精确 ExecutablePath，其次按进程名匹配
  let matched = []
  if (exeKey) {
    matched = procs.filter(p => p.exePath && normPathKey(p.exePath) === exeKey)
  }
  if (!matched.length && procNameLower) {
    matched = procs.filter(p => p.name && p.name.toLowerCase() === procNameLower)
  }
  const running = matched.length > 0
  const pids = matched.map(p => p.pid)
  const memBytes = matched.reduce((sum, p) => sum + (p.memBytes || 0), 0)

  const peVer = fi ? pickBestPeVersion(fi.fileVer, fi.prodVer) : ''
  const detectedVersion = peVer || readPackageVersionFallback(app.dirPath)
  const localVersion = app.localVersionOverride
    ? (normalizeVersion(app.localVersionOverride) || app.localVersionOverride)
    : detectedVersion

  const latestVersion = app.lastCheck?.latestVersion || ''
  let updateStatus = 'unknown'
  if (app.lastCheck?.error && !latestVersion) {
    updateStatus = 'error'
  } else if (localVersion && latestVersion) {
    const cmp = compareVersions(localVersion, latestVersion)
    if (cmp === null) updateStatus = 'unknown'
    else if (cmp < 0) updateStatus = 'update'
    else if (cmp === 0) updateStatus = 'latest'
    else updateStatus = 'ahead'
  } else if (!app.lastCheck) {
    updateStatus = 'unchecked'
  }

  const prot = checkAppCloseProtection(procNameLower, pids, app.exePath)
  const protectedClose = prot.protected
  const protectReason = prot.protectReason

  return {
    ...app,
    exeExists,
    dirExists,
    running,
    protectedClose,
    protectReason,
    pid: pids[0] || 0,
    pids,
    procCount: matched.length,
    memBytes,
    detectedVersion,
    localVersion,
    updateStatus,
    repoUrl: app.repo ? `https://github.com/${app.repo}` : '',
    releasesUrl: app.repo ? `https://github.com/${app.repo}/releases` : '',
  }
}

// ---------------------------------------------------------------- 自动发现本机 GitHub 桌面端软件

const REGISTRY_SKIP_RE = /^(powershell|git|python|ironpython|node\.?js|ruby|perl|java|openjdk|jdk|jre|golang|windows sdk|microsoft|visual studio|dotnet|\.net|winget|scoop|chocolatey|cmake|llvm|rustup|msys|mingw|cygwin)/i

function pickMainExeInDir(dirPath, hintName = '') {
  if (!dirPath || !fs.existsSync(dirPath)) return ''
  let entries = []
  try { entries = fs.readdirSync(dirPath, { withFileTypes: true }) } catch { return '' }
  const exes = entries
    .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.exe'))
    .map(e => e.name)
    .filter(n => !/(unins|uninstall|setup|update|updater|crash|helper|elevate|launcher-helper)/i.test(n))
  if (!exes.length) return ''
  if (exes.length === 1) return path.join(dirPath, exes[0])
  const hint = String(hintName || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (hint) {
    const exact = exes.find(n => path.basename(n, '.exe').toLowerCase().replace(/[^a-z0-9]/g, '') === hint)
    if (exact) return path.join(dirPath, exact)
    const partial = exes.find(n => {
      const b = path.basename(n, '.exe').toLowerCase().replace(/[^a-z0-9]/g, '')
      return b && (b.includes(hint) || hint.includes(b))
    })
    if (partial) return path.join(dirPath, partial)
  }
  return path.join(dirPath, exes[0])
}

async function scanLocalCandidates() {
  const knownMatches = new Map() // exeLower -> fullPath
  const registryMatches = [] // { name, repo, exePath }

  const addKnown = p => {
    if (!p) return
    const clean = String(p).trim().replace(/^"|"$/g, '')
    if (!clean.toLowerCase().endsWith('.exe')) return
    const base = path.basename(clean).toLowerCase()
    if (!KNOWN_BY_EXE.has(base)) return
    try {
      if (!fs.existsSync(clean)) return
      if (!knownMatches.has(base)) knownMatches.set(base, clean)
    } catch { /* ignore */ }
  }

  // 1) 扫描标准安装目录（depth <= 2）+ 各盘符根目录下一级文件夹（覆盖 F:\ZeQi、F:\Atoll、D:\Obsidian 等便携/自定义盘符安装）
  const roots = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : '',
    process.env.ProgramFiles || '',
    process.env['ProgramFiles(x86)'] || '',
    process.env.LOCALAPPDATA || '',
  ].filter(Boolean)

  if (process.platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drv = `${letter}:\\`
      try { if (fs.existsSync(drv)) roots.push(drv) } catch { /* ignore */ }
    }
  }

  const seenRoots = new Set()
  for (const r of roots) {
    const key = normPathKey(r)
    if (seenRoots.has(key)) continue
    seenRoots.add(key)
    let topEntries = []
    try { topEntries = fs.readdirSync(r, { withFileTypes: true }) } catch { continue }
    for (const ent of topEntries) {
      if (/^(\$recycle\.bin|system volume information|windows|perflogs|recovery|msocache|programdata)$/i.test(ent.name)) continue
      const full = path.join(r, ent.name)
      if (ent.isFile()) {
        addKnown(full)
      } else if (ent.isDirectory()) {
        let sub = []
        try { sub = fs.readdirSync(full, { withFileTypes: true }) } catch { continue }
        for (const s of sub) {
          if (s.isFile() && s.name.toLowerCase().endsWith('.exe')) {
            addKnown(path.join(full, s.name))
          }
        }
      }
    }
  }

  // 2) 扫描当前运行中进程 + 桌面/开始菜单快捷方式目标 + Windows 卸载注册表（自动提取带 GitHub 仓库链接的安装软件）
  if (process.platform === 'win32') {
    const ps = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
      '$exes = New-Object System.Collections.Generic.List[string];',
      'Get-CimInstance Win32_Process | ForEach-Object { if ($_.ExecutablePath) { $exes.Add($_.ExecutablePath) } };',
      '$wsh = New-Object -ComObject WScript.Shell;',
      '$lnkDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("CommonDesktopDirectory"), [Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("CommonPrograms")) | Where-Object { $_ -and (Test-Path $_) };',
      'foreach ($d in $lnkDirs) {',
      '  Get-ChildItem -LiteralPath $d -Filter "*.lnk" -Recurse -Depth 2 -ErrorAction SilentlyContinue | ForEach-Object {',
      '    try { $t = $wsh.CreateShortcut($_.FullName).TargetPath; if ($t -and $t.ToLower().EndsWith(".exe")) { $exes.Add($t) } } catch {}',
      '  }',
      '}',
      '$regs = @();',
      '$regPaths = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*");',
      'foreach ($rp in $regPaths) {',
      '  Get-ItemProperty $rp -ErrorAction SilentlyContinue | ForEach-Object {',
      '    $u = "";',
      '    foreach ($cand in @($_.URLInfoAbout, $_.HelpLink, $_.URLUpdateInfo)) { if ($cand -and ($cand -match "github\\.com/")) { $u = [string]$cand; break } }',
      '    if ($u) {',
      '      $regs += [PSCustomObject]@{ name = [string]$_.DisplayName; loc = [string]$_.InstallLocation; icon = [string]$_.DisplayIcon; url = $u };',
      '    }',
      '  }',
      '}',
      '@{ exes = ($exes | Select-Object -Unique); regs = $regs } | ConvertTo-Json -Compress -Depth 3',
    ].join(' ')
    try {
      const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], 8000)
      const raw = stdout.trim()
      if (raw) {
        const parsed = JSON.parse(raw)
        const exeList = Array.isArray(parsed.exes) ? parsed.exes : (parsed.exes ? [parsed.exes] : [])
        for (const p of exeList) addKnown(p)

        const regList = Array.isArray(parsed.regs) ? parsed.regs : (parsed.regs ? [parsed.regs] : [])
        for (const r of regList) {
          const dispName = String(r?.name || '').trim()
          if (!dispName || REGISTRY_SKIP_RE.test(dispName)) continue
          const repo = normalizeRepo(r.url || '')
          if (!repo) continue
          // 解析可执行路径：优先 DisplayIcon 指向的 .exe，其次 InstallLocation 下主 .exe
          let exePath = ''
          const iconRaw = String(r.icon || '').trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '')
          if (iconRaw.toLowerCase().endsWith('.exe') && !/(unins|uninstall|setup)/i.test(path.basename(iconRaw)) && fs.existsSync(iconRaw)) {
            exePath = iconRaw
          } else {
            const loc = String(r.loc || '').trim().replace(/^"|"$/g, '')
            if (loc) exePath = pickMainExeInDir(loc, dispName)
          }
          if (!exePath) continue
          addKnown(exePath)
          if (!KNOWN_BY_EXE.has(path.basename(exePath).toLowerCase())) {
            // 清理名称里附带的版本号后缀（如 "Prismux 0.5.4-rc.3" -> "Prismux"）
            const cleanName = dispName.replace(/\s+v?\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.-]+)?$/, '').trim() || dispName
            registryMatches.push({ name: cleanName, repo, exePath })
          }
        }
      }
    } catch { /* ignore */ }
  }

  return { knownMatches, registryMatches }
}

export async function discoverGithubApps(storage) {
  const existing = (await readStore(storage)) || { schema: 1, apps: [] }
  const { knownMatches, registryMatches } = await scanLocalCandidates()
  const byRepo = new Set(existing.apps.map(a => a.repo.toLowerCase()).filter(Boolean))
  const byExe = new Set(existing.apps.map(a => normPathKey(a.exePath)).filter(Boolean))

  let addedCount = 0
  for (const [exeLower, fullPath] of knownMatches.entries()) {
    const meta = KNOWN_BY_EXE.get(exeLower)
    if (!meta) continue
    if (byRepo.has(meta.repo.toLowerCase()) || byExe.has(normPathKey(fullPath))) continue
    existing.apps.push(sanitizeAppEntry({
      id: meta.id,
      name: meta.name,
      repo: meta.repo,
      exePath: fullPath,
      dirPath: path.dirname(fullPath),
      processName: path.basename(fullPath),
      tagPrefix: meta.tagPrefix || '',
      favorite: meta.id === 'atoll' || meta.id === 'prismux',
    }))
    byRepo.add(meta.repo.toLowerCase())
    byExe.add(normPathKey(fullPath))
    addedCount++
  }

  for (const item of registryMatches) {
    if (byRepo.has(item.repo.toLowerCase()) || byExe.has(normPathKey(item.exePath))) continue
    const idBase = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gh-app'
    const used = new Set(existing.apps.map(a => a.id))
    let id = idBase
    let n = 2
    while (used.has(id)) id = `${idBase}-${n++}`
    existing.apps.push(sanitizeAppEntry({
      id,
      name: item.name,
      repo: item.repo,
      exePath: item.exePath,
      dirPath: path.dirname(item.exePath),
      processName: path.basename(item.exePath),
    }))
    byRepo.add(item.repo.toLowerCase())
    byExe.add(normPathKey(item.exePath))
    addedCount++
  }

  await writeStore(storage, existing)
  const listed = await listGithubApps(storage, { skipInitDiscover: true })
  return { ...listed, addedCount }
}

// ---------------------------------------------------------------- 对外 RPC 业务函数

export async function listGithubApps(storage, opts = {}) {
  const started = Date.now()
  let store = await readStore(storage)
  if (!store) {
    if (opts.skipInitDiscover) {
      store = { schema: 1, apps: [] }
    } else {
      return discoverGithubApps(storage)
    }
  }

  const { procs, fileInfo } = await sampleRuntimeAndVersions(store.apps.map(a => a.exePath))
  const apps = store.apps.map(a => enrichApp(a, procs, fileInfo))

  // 排序：收藏置顶 > 有新版本 > 运行中 > 名称字母序
  const statusRank = s => (s === 'update' ? 0 : s === 'error' ? 1 : s === 'unchecked' ? 2 : 3)
  apps.sort((a, b) =>
    (Number(b.favorite) - Number(a.favorite)) ||
    (statusRank(a.updateStatus) - statusRank(b.updateStatus)) ||
    (Number(b.running) - Number(a.running)) ||
    a.name.localeCompare(b.name, 'zh-CN')
  )

  const summary = {
    total: apps.length,
    running: apps.filter(a => a.running).length,
    stopped: apps.filter(a => !a.running).length,
    updates: apps.filter(a => a.updateStatus === 'update').length,
    latest: apps.filter(a => a.updateStatus === 'latest' || a.updateStatus === 'ahead').length,
    unchecked: apps.filter(a => a.updateStatus === 'unchecked' || a.updateStatus === 'unknown' || a.updateStatus === 'error').length,
  }

  return {
    apps,
    summary,
    scannedAt: Date.now(),
    elapsedMs: Date.now() - started,
  }
}

export async function checkGithubAppUpdate(storage, id) {
  const targetId = String(id || '').trim()
  if (!targetId) throw new Error('缺少软件 ID')
  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const idx = store.apps.findIndex(a => a.id === targetId)
  if (idx < 0) throw new Error('找不到指定的软件条目')
  const app = store.apps[idx]
  if (!app.repo) throw new Error('该条目未配置 GitHub 仓库')

  let checkRes
  try {
    checkRes = await fetchLatestFromGitHub(app.repo, app.includePrerelease, app.tagPrefix)
  } catch (e) {
    checkRes = {
      ...(app.lastCheck || {}),
      checkedAt: Date.now(),
      error: e?.message || String(e),
    }
  }
  store.apps[idx] = sanitizeAppEntry({ ...app, lastCheck: checkRes })
  await writeStore(storage, store)

  const { procs, fileInfo } = await sampleRuntimeAndVersions([store.apps[idx].exePath])
  const enriched = enrichApp(store.apps[idx], procs, fileInfo)
  return { app: enriched }
}

export async function saveGithubApp(storage, raw) {
  if (!raw || typeof raw !== 'object') throw new Error('无效的软件配置')
  let repo = normalizeRepo(raw.repo || '')
  if (raw.repo && !repo) throw new Error('GitHub 仓库格式无效，请填写 owner/repo 或完整 GitHub 链接')

  let rawExeOrDir = assertLocalPathSafe(raw.exePath || '', { label: '可执行文件/目录', requireExe: false })
  let dirPath = assertLocalPathSafe(raw.dirPath || '', { label: '软件目录', requireExe: false })
  let exePath = ''

  if (rawExeOrDir) {
    let isDir = false
    try { isDir = fs.existsSync(rawExeOrDir) && fs.statSync(rawExeOrDir).isDirectory() } catch { isDir = false }
    if (isDir) {
      dirPath = dirPath || rawExeOrDir
      const picked = pickMainExeInDir(rawExeOrDir, raw.name || path.basename(rawExeOrDir))
      if (!picked) throw new Error(`目录中未找到可执行文件 (.exe)：${rawExeOrDir}`)
      exePath = picked
    } else {
      exePath = assertLocalPathSafe(rawExeOrDir, { label: '可执行文件', requireExe: true })
      dirPath = dirPath || path.dirname(exePath)
    }
  } else if (dirPath) {
    const picked = pickMainExeInDir(dirPath, raw.name || path.basename(dirPath))
    if (picked) exePath = picked
  }

  if (!repo && !exePath) throw new Error('请填写可执行文件 (.exe) 或其所在目录')

  // 若未手填 GitHub 仓库，但所选 .exe 命中内置目录表，则自动补全仓库与 Tag 前缀
  let tagPrefix = String(raw.tagPrefix || '').trim()
  if (!repo && exePath) {
    const known = KNOWN_BY_EXE.get(path.basename(exePath).toLowerCase())
    if (known) {
      repo = known.repo
      if (!tagPrefix && known.tagPrefix) tagPrefix = known.tagPrefix
    }
  }

  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const existingIdx = raw.id ? store.apps.findIndex(a => a.id === raw.id) : -1
  const prev = existingIdx >= 0 ? store.apps[existingIdx] : null
  const repoChanged = prev && prev.repo.toLowerCase() !== repo.toLowerCase()
  const preChanged = prev && !!prev.includePrerelease !== !!raw.includePrerelease
  const prefixChanged = prev && String(prev.tagPrefix || '') !== tagPrefix

  const entry = sanitizeAppEntry({
    ...(prev || {}),
    ...raw,
    repo,
    exePath,
    dirPath,
    tagPrefix,
    lastCheck: (repoChanged || preChanged || prefixChanged) ? null : (prev?.lastCheck || null),
  })

  // 新增时避免 ID 冲突
  if (existingIdx < 0) {
    const used = new Set(store.apps.map(a => a.id))
    let id = entry.id
    let n = 2
    while (used.has(id)) id = `${entry.id}-${n++}`
    entry.id = id
    store.apps.push(entry)
  } else {
    store.apps[existingIdx] = entry
  }

  await writeStore(storage, store)
  const listed = await listGithubApps(storage, { skipInitDiscover: true })
  return { ...listed, savedId: entry.id }
}

export async function removeGithubApp(storage, id) {
  const targetId = String(id || '').trim()
  if (!targetId) throw new Error('缺少软件 ID')
  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const before = store.apps.length
  store.apps = store.apps.filter(a => a.id !== targetId)
  if (store.apps.length === before) throw new Error('找不到要删除的条目')
  await writeStore(storage, store)
  return listGithubApps(storage, { skipInitDiscover: true })
}

export async function toggleFavoriteGithubApp(storage, id) {
  const targetId = String(id || '').trim()
  if (!targetId) throw new Error('缺少软件 ID')
  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const item = store.apps.find(a => a.id === targetId)
  if (!item) throw new Error('找不到指定的软件条目')
  item.favorite = !item.favorite
  await writeStore(storage, store)
  return listGithubApps(storage, { skipInitDiscover: true })
}

function buildCleanLaunchEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    // 剥离宿主（Atoll / WebView2 / Tauri / Electron / Node）注入的进程级环境变量：
    // 若子客户端继承了 Atoll 已锁定的 WEBVIEW2_USER_DATA_FOLDER 等变量，
    // 所有基于 WebView2/Tauri 的桌面软件（如 ZeQi、Timbre、Rayburst、CC Switch）都会以
    // HRESULT 0x8007139F (ERROR_INVALID_STATE) 创建窗口失败并闪退。
    if (/^(WEBVIEW2_|ATOLL_|FISH_|TAURI_|ELECTRON_|CHROME_|NODE_OPTIONS$|NODE_CHANNEL_FD$|NODE_CHANNEL_SERIALIZATION_MODE$|VSCODE_)/i.test(k)) {
      continue
    }
    env[k] = v
  }
  return env
}

function psSingleQuote(s) {
  return `'${String(s || '').replace(/'/g, "''")}'`
}

export async function launchGithubApp(storage, id) {
  const targetId = String(id || '').trim()
  if (!targetId) throw new Error('缺少软件 ID')
  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const item = store.apps.find(a => a.id === targetId)
  if (!item) throw new Error('找不到指定的软件条目')
  if (!item.exePath) throw new Error('该条目未配置可执行文件（.exe）路径')
  const safeExe = assertLocalPathSafe(item.exePath, { label: '可执行文件', requireExe: true })
  if (!fs.existsSync(safeExe)) throw new Error(`找不到可执行文件：${safeExe}`)

  const safeDir = item.dirPath ? assertLocalPathSafe(item.dirPath, { label: '软件目录', requireExe: false }) : ''
  const cwd = (safeDir && fs.existsSync(safeDir)) ? safeDir : path.dirname(safeExe)
  const args = splitArgs(item.args)
  const cleanEnv = buildCleanLaunchEnv()
  let launchedPid = 0

  if (process.platform === 'win32') {
    // 走 Windows ShellExecute（PowerShell Start-Process + 净化环境变量 + SW_SHOWNORMAL）：
    // 1) 彻底隔离 Atoll 宿主的 WEBVIEW2_* 环境污染与隐藏窗口状态（SW_HIDE）；
    // 2) 原生兼容带 UAC 提权清单的桌面软件（直接 spawn 会报 EACCES）；
    // 3) 完全独立于插件后端进程树，不随插件退出而终止。
    const argExpr = args.length
      ? ` -ArgumentList @(${args.map(psSingleQuote).join(',')})`
      : ''
    const psCmd = `$p = Start-Process -FilePath ${psSingleQuote(item.exePath)} -WorkingDirectory ${psSingleQuote(cwd)} -WindowStyle Normal${argExpr} -PassThru; if ($p -and $p.Id) { $p.Id }`
    const { stdout } = await new Promise((resolve, reject) => {
      execFile(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
        { windowsHide: true, timeout: 10000, env: cleanEnv, cwd },
        (err, out, errOut) => {
          if (err) {
            const msg = String(errOut || out || err.message || '').trim()
            reject(new Error(`启动 ${item.name} 失败：${msg}`))
          } else {
            resolve({ stdout: String(out || '') })
          }
        }
      )
    })
    const parsedPid = Number.parseInt(stdout.trim(), 10)
    if (Number.isInteger(parsedPid) && parsedPid > 0) launchedPid = parsedPid
  } else {
    const child = spawn(item.exePath, args, {
      cwd,
      env: cleanEnv,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })
    child.unref()
    launchedPid = child.pid || 0
  }

  item.lastLaunchedAt = Date.now()
  await writeStore(storage, store)
  return { launched: true, id: item.id, name: item.name, pid: launchedPid }
}

export async function closeGithubApp(storage, id) {
  if (process.platform !== 'win32') throw new Error('仅支持在 Windows 上关闭客户端')
  const targetId = String(id || '').trim()
  if (!targetId) throw new Error('缺少软件 ID')
  const store = (await readStore(storage)) || { schema: 1, apps: [] }
  const item = store.apps.find(a => a.id === targetId)
  if (!item) throw new Error('找不到指定的软件条目')

  const exeKey = normPathKey(item.exePath)
  const procNameLower = String(item.processName || (item.exePath ? path.basename(item.exePath) : '')).toLowerCase()

  const { procs } = await sampleRuntimeAndVersions([])
  let matched = exeKey ? procs.filter(p => p.exePath && normPathKey(p.exePath) === exeKey) : []
  if (!matched.length && procNameLower) {
    matched = procs.filter(p => p.name && p.name.toLowerCase() === procNameLower)
  }

  // 统一复用 ports.mjs 的关键进程防护：拦截 Windows 核心系统进程、Atoll 宿主、Magpie / Mihomo 网关与当前插件进程
  const prot = checkAppCloseProtection(procNameLower, matched.map(p => p.pid), item.exePath)
  if (prot.protected) {
    throw new Error(`已拦截：${prot.protectReason}`)
  }

  const targetPids = matched
    .map(p => p.pid)
    .filter(pid => pid > 4 && pid !== process.pid && pid !== process.ppid)

  if (!targetPids.length) {
    return { closed: false, alreadyStopped: true, id: item.id, name: item.name, killedCount: 0 }
  }

  // 先尝试向有主窗口的进程发送温和关闭（CloseMainWindow），短暂等待后再对残留进程树 taskkill /T /F
  const pidList = targetPids.join(',')
  const gracefulPs = [
    `$pids = @(${pidList});`,
    'foreach ($id in $pids) { try { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { $null = $p.CloseMainWindow() } } catch {} };',
    'Start-Sleep -Milliseconds 600;',
    '$alive = @(); foreach ($id in $pids) { if (Get-Process -Id $id -ErrorAction SilentlyContinue) { $alive += $id } };',
    'if ($alive.Count -eq 0) { "[]" } else { $alive | ConvertTo-Json -Compress }',
  ].join(' ')

  let remaining = targetPids
  try {
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', gracefulPs], 5000)
    const raw = stdout.trim()
    if (raw) {
      const parsed = JSON.parse(raw)
      remaining = Array.isArray(parsed) ? parsed.map(Number).filter(Number.isInteger) : [Number(parsed)].filter(Number.isInteger)
    }
  } catch { /* 回退直接结束 */ }

  let lastErr = ''
  for (const pid of remaining) {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], 5000)
    } catch (e) {
      const msg = String(e?.stderr || e?.stdout || e?.message || '').trim()
      if (msg && !/not found|没有找到/i.test(msg)) lastErr = msg
    }
  }

  // 复核是否仍有残留进程
  const after = await sampleRuntimeAndVersions([])
  let still = exeKey ? after.procs.filter(p => p.exePath && normPathKey(p.exePath) === exeKey) : []
  if (!still.length && procNameLower) {
    still = after.procs.filter(p => p.name && p.name.toLowerCase() === procNameLower)
  }
  if (still.length > 0 && lastErr) {
    throw new Error(`关闭 ${item.name} 失败（可能需管理员权限）：${lastErr}`)
  }

  return { closed: still.length === 0, id: item.id, name: item.name, killedCount: targetPids.length, remaining: still.length }
}

export function openGithubWebUrl(urlRaw) {
  const url = String(urlRaw || '').trim()
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(url)) {
    throw new Error('仅允许打开有效的 GitHub 仓库或 Release 链接')
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  }
  return { opened: true, url }
}
