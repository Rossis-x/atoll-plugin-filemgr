// 方案 A 全盘索引侧车桥：常驻拉起同目录的 Rust 单文件 `arke-index-cli.exe`，
// 通过 stdin/stdout NDJSON 协议提供毫秒级全盘检索、本机盘符容量枚举与实时增量索引。
// 任何异常/缺失均安全降级，绝不拖垮插件主进程。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BIN_PATH = path.join(HERE, 'arke-index-cli.exe')

let child = null
let stdoutBuf = ''
let stopped = false
let customCacheDir = ''
const queue = [] // [{ payload, resolve, reject, timer }]
let inflight = null

function available() {
  return process.platform === 'win32' && fs.existsSync(BIN_PATH)
}

function failAll(reason) {
  const err = new Error(reason)
  if (inflight) {
    clearTimeout(inflight.timer)
    inflight.reject(err)
    inflight = null
  }
  while (queue.length) {
    const job = queue.shift()
    clearTimeout(job.timer)
    job.reject(err)
  }
}

function pump() {
  if (inflight || !queue.length) return
  if (!ensureRunning()) {
    failAll('全盘索引侧车不可用')
    return
  }
  const job = queue.shift()
  inflight = job
  try {
    child.stdin.write(JSON.stringify(job.payload) + '\n')
  } catch (e) {
    clearTimeout(job.timer)
    inflight = null
    job.reject(e)
    pump()
  }
}

function handleLine(line) {
  const trimmed = line.trim()
  if (!trimmed || !inflight) return
  const job = inflight
  inflight = null
  clearTimeout(job.timer)
  try {
    const parsed = JSON.parse(trimmed)
    job.resolve(parsed)
  } catch (e) {
    job.reject(e)
  }
  pump()
}

function ensureRunning() {
  if (stopped || !available()) return false
  if (child && !child.killed && child.exitCode === null) return true
  try {
    stdoutBuf = ''
    const spawnEnv = { ...process.env }
    if (customCacheDir) {
      try { fs.mkdirSync(customCacheDir, { recursive: true }) } catch { /* ignore */ }
      spawnEnv.ARKE_INDEX_CACHE_DIR = customCacheDir
    }
    child = spawn(BIN_PATH, [], {
      windowsHide: true,
      env: spawnEnv,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdoutBuf += chunk
      let nl
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl)
        stdoutBuf = stdoutBuf.slice(nl + 1)
        handleLine(line)
      }
    })
    child.on('error', () => {
      child = null
      failAll('全盘索引侧车启动失败')
    })
    child.on('exit', () => {
      child = null
      failAll('全盘索引侧车已退出')
    })
    return true
  } catch {
    child = null
    return false
  }
}

function request(payload, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    if (stopped || !available()) {
      reject(new Error('全盘索引侧车未就绪'))
      return
    }
    const job = { payload, resolve, reject, timer: null }
    job.timer = setTimeout(() => {
      if (inflight === job) {
        inflight = null
        // 超时后重启侧车避免管道错位
        try { child?.kill() } catch { /* ignore */ }
        child = null
      } else {
        const idx = queue.indexOf(job)
        if (idx >= 0) queue.splice(idx, 1)
      }
      reject(new Error('全盘索引查询超时'))
      pump()
    }, timeoutMs)
    queue.push(job)
    pump()
  })
}

export function startIndexSidecar(cacheDir = '') {
  stopped = false
  if (typeof cacheDir === 'string' && cacheDir.trim()) {
    customCacheDir = cacheDir.trim()
  }
  if (!available()) return false
  return ensureRunning()
}

export function stopIndexSidecar() {
  stopped = true
  failAll('插件已停止')
  if (child) {
    try { child.stdin.end() } catch { /* ignore */ }
    try { child.kill() } catch { /* ignore */ }
    child = null
  }
}

export async function getIndexedDrives() {
  const row = await request({ cmd: 'drives' }, 3000)
  if (!row || row.ok !== true) throw new Error(row?.error || '读取盘符失败')
  return row.drives || []
}

export async function getIndexStatus() {
  const row = await request({ cmd: 'status' }, 3000)
  if (!row || row.ok !== true) throw new Error(row?.error || '读取索引状态失败')
  return row.status
}

export async function triggerIndexRebuild(force = true) {
  const row = await request({ cmd: 'rebuild', force: !!force }, 3000)
  if (!row || row.ok !== true) throw new Error(row?.error || '触发重建失败')
  return true
}

export async function searchIndexed(query = {}) {
  const row = await request({ cmd: 'search', ...query }, 5000)
  if (!row || row.ok !== true) throw new Error(row?.error || '全盘检索失败')
  return row.result
}
