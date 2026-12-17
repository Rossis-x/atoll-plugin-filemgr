// 本机占用端口可视化 + GitHub 桌面端软件管理（紧凑实用派：双子视图，纯 SVG 占比条）。
// GitHub 桌面软件模块参考设计：JadnK/CodeDeck（卡片与独立启动）、ImranR98/Obtainium（无 API 限流 Release 检查与版本对比）。
// 严格遵守 CSP：零 innerHTML、零外链。
(() => {
  'use strict'

  const SVG_NS = 'http://www.w3.org/2000/svg'
  const SUBVIEW_KEY = 'fm_ports_subview_v1'
  const CAT_META = [
    { key: 'ai', label: 'AI / 代理', color: '#8b5cf6', cls: 'c-ai' },
    { key: 'dev', label: 'Web / Dev', color: '#10b981', cls: 'c-dev' },
    { key: 'db', label: '数据库', color: '#f59e0b', cls: 'c-db' },
    { key: 'other', label: '其他应用', color: '#64748b', cls: 'c-other' },
    { key: 'system', label: '系统服务', color: '#475569', cls: 'c-system' },
  ]
  const CAT_LABEL = Object.fromEntries(CAT_META.map(c => [c.key, c.label]))

  let host = null
  let root = null
  let active = false
  let subview = 'ports' // 'ports' | 'apps'
  try {
    const saved = localStorage.getItem(SUBVIEW_KEY)
    if (saved === 'ports' || saved === 'apps') subview = saved
  } catch { /* ignore */ }

  // ── 本机端口状态 ──
  let loading = false
  let data = null
  let viewMode = 'process' // 'process' | 'table'
  let catFilter = 'all'
  let onlyTcp = false
  let onlyExposed = false
  let query = ''
  let autoRefresh = false
  let timer = null
  let confirmPid = null

  // ── GitHub 桌面端软件状态 ──
  let appsLoading = false
  let appsData = null
  let appsQuery = ''
  let appsFilter = 'all' // 'all' | 'running' | 'stopped' | 'update'
  let checkingAll = false
  let checkProgress = { done: 0, total: 0 }
  const checkingIds = new Set()
  const closingIds = new Set()
  let confirmCloseId = null
  let confirmRemoveId = null
  let formOpen = false
  let formSaving = false
  let formDraft = emptyDraft()

  function emptyDraft() {
    return {
      id: '',
      name: '',
      repo: '',
      exePath: '',
      dirPath: '',
      args: '',
      localVersionOverride: '',
      tagPrefix: '',
      includePrerelease: false,
    }
  }

  function relativeTime(tsOrIso) {
    if (!tsOrIso) return ''
    const ms = typeof tsOrIso === 'number' ? tsOrIso : Date.parse(tsOrIso)
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const diff = Math.max(0, Date.now() - ms)
    const sec = Math.floor(diff / 1000)
    if (sec < 45) return '刚刚'
    const min = Math.floor(sec / 60)
    if (min < 60) return `${min} 分钟前`
    const hr = Math.floor(min / 60)
    if (hr < 24) return `${hr} 小时前`
    const day = Math.floor(hr / 24)
    if (day < 30) return `${day} 天前`
    const d = new Date(ms)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  function makeStackedBar(segments, total) {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('class', 'ev-svg-bar')
    svg.setAttribute('viewBox', '0 0 1000 10')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('aria-hidden', 'true')
    const bg = document.createElementNS(SVG_NS, 'rect')
    bg.setAttribute('x', '0')
    bg.setAttribute('y', '0')
    bg.setAttribute('width', '1000')
    bg.setAttribute('height', '10')
    bg.setAttribute('fill', 'rgba(148,163,184,0.16)')
    svg.appendChild(bg)
    if (!total) return svg
    let x = 0
    for (const seg of segments) {
      const n = Number(seg.count || 0)
      if (!n) continue
      const w = Math.max(4, (n / total) * 1000)
      const rect = document.createElementNS(SVG_NS, 'rect')
      rect.setAttribute('x', String(x))
      rect.setAttribute('y', '0')
      rect.setAttribute('width', String(Math.min(1000 - x, w)))
      rect.setAttribute('height', '10')
      rect.setAttribute('fill', seg.color)
      const title = document.createElementNS(SVG_NS, 'title')
      title.textContent = `${seg.label}: ${n}`
      rect.appendChild(title)
      svg.appendChild(rect)
      x += w
    }
    return svg
  }

  function switchSubview(next) {
    if (next !== 'ports' && next !== 'apps') return
    subview = next
    try { localStorage.setItem(SUBVIEW_KEY, next) } catch { /* ignore */ }
    if (next === 'ports' && !data) void refreshPorts(false)
    if (next === 'apps' && !appsData) void refreshApps(false)
    render()
  }

  // ================================================================ 端口子视图逻辑

  function matchPort(p) {
    if (onlyTcp && p.proto !== 'TCP') return false
    if (onlyExposed && p.exposure !== 'exposed') return false
    if (catFilter !== 'all' && p.category !== catFilter) return false
    if (query) {
      const q = query.toLowerCase()
      const hay = `${p.port} ${p.proto} ${p.process} ${p.pid} ${p.label} ${p.addr} ${p.cmdLine} ${p.workDir}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }

  async function refreshPorts(silent = false) {
    if (!host || loading) return
    loading = true
    if (!silent && !data) render()
    try {
      const res = await host.call('ports.scan', { includeUdp: true })
      data = res
      if (!silent) host.ok(`端口扫描完成：${res.summary.total} 个占用（${res.elapsedMs}ms）`)
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      loading = false
      render()
    }
  }

  function setAutoRefresh(on) {
    autoRefresh = !!on
    if (timer) { clearInterval(timer); timer = null }
    if (autoRefresh && active) {
      timer = setInterval(() => {
        if (!active) return
        if (subview === 'ports') void refreshPorts(true)
        else void refreshApps(true)
      }, 5000)
    }
    render()
  }

  async function doKill(pid, procName) {
    try {
      const res = await host.call('ports.kill', { pid })
      confirmPid = null
      host.ok(`已结束进程 ${res.process || procName} (PID ${pid})`)
      await refreshPorts(true)
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  function renderPortsOverview() {
    const { el } = host
    const sum = data?.summary || { total: 0, listeningTcp: 0, boundUdp: 0, exposed: 0, byCategory: {} }
    const stats = el('div', { class: 'ev-stats' }, [
      el('span', {}, ['占用 ', el('b', { text: String(sum.total) })]),
      el('span', {}, ['TCP 监听 ', el('b', { text: String(sum.listeningTcp) })]),
      el('span', {}, ['UDP 绑定 ', el('b', { text: String(sum.boundUdp) })]),
      el('span', {}, ['0.0.0.0 暴露 ', el('b', { text: String(sum.exposed) })]),
      data ? el('span', { text: `${data.byProcess.length} 个进程 · ${data.elapsedMs}ms` }) : null,
    ])
    const legend = el('div', { class: 'ev-legend' }, CAT_META.map(c => {
      const count = sum.byCategory?.[c.key] || 0
      return el('span', {
        class: 'ev-legend-item' + (catFilter === c.key ? ' on' : ''),
        onclick: () => { catFilter = catFilter === c.key ? 'all' : c.key; render() },
      }, [
        el('span', { class: `ev-dot ${c.cls}` }),
        el('span', { text: `${c.label} ${count}` }),
      ])
    }))
    const segs = CAT_META.map(c => ({ label: c.label, color: c.color, count: sum.byCategory?.[c.key] || 0 }))
    return el('div', { class: 'ev-overview' }, [
      el('div', { class: 'ev-overview-top' }, [stats, legend]),
      makeStackedBar(segs, sum.total),
    ])
  }

  function renderProcessCard(group, filteredPorts) {
    const { el, Icons, bytes } = host
    const isConfirm = confirmPid === group.pid
    const actions = el('div', { class: 'port-proc-actions' }, [
      group.workDir ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: `在文件浏览区打开：${group.workDir}`,
        onclick: () => host.openInFiles(group.workDir),
      }, [Icons.uiIcon('folderJump', 12), el('span', { text: '定位目录' })]) : null,
      group.protected
        ? el('span', { class: 'ev-badge prot', title: group.protectReason || '受保护进程' }, [
            Icons.uiIcon('shield', 11), el('span', { text: '受保护' }),
          ])
        : el('button', {
            type: 'button', class: 'ev-mini-btn danger', title: `结束进程 ${group.process} (PID ${group.pid})`,
            onclick: () => { confirmPid = isConfirm ? null : group.pid; render() },
          }, [Icons.uiIcon('stop', 12), el('span', { text: '结束进程' })]),
    ])

    const head = el('div', { class: 'port-proc-head' }, [
      el('div', { class: 'port-proc-id' }, [
        el('span', { class: `ev-badge ${group.category}`, text: CAT_LABEL[group.category] || group.category }),
        el('span', { class: 'port-proc-name', text: group.process, title: group.exePath || group.process }),
        el('span', { class: 'ev-badge', text: `PID ${group.pid}` }),
        group.memBytes ? el('span', { class: 'ev-badge', text: bytes(group.memBytes) }) : null,
        group.exposed ? el('span', { class: 'ev-badge warn', text: '全网卡暴露' }) : null,
      ]),
      actions,
    ])

    const chips = el('div', { class: 'port-chips' }, filteredPorts.map(p => {
      const expText = p.exposure === 'exposed' ? p.addr : (p.exposure === 'local' ? '127.0.0.1' : p.addr)
      const url = `http://127.0.0.1:${p.port}`
      return el('span', { class: 'port-chip', title: `${p.proto} ${p.addr}:${p.port} · ${p.label}` }, [
        el('span', { class: 'p-proto', text: p.proto }),
        el('span', { class: 'p-num', text: `:${p.port}` }),
        p.label ? el('span', { class: 'p-lbl', text: p.label }) : null,
        el('span', { class: `p-exp ${p.exposure === 'exposed' ? 'exposed' : 'local'}`, text: expText }),
        p.activeConns ? el('span', { class: 'p-lbl', text: `${p.activeConns}连` }) : null,
        el('button', {
          type: 'button', class: 'port-chip-btn', title: `复制 ${url}`,
          onclick: ev => { ev.stopPropagation(); host.copyText(url, `已复制 ${url}`) },
        }, [Icons.uiIcon('copy', 11)]),
        p.proto === 'TCP' ? el('button', {
          type: 'button', class: 'port-chip-btn', title: `在浏览器打开 ${url}`,
          onclick: ev => {
            ev.stopPropagation()
            void host.call('ports.openUrl', { port: p.port })
              .then(() => host.ok(`已尝试打开 ${url}`))
              .catch(e => host.bad(e?.message || String(e)))
          },
        }, [Icons.uiIcon('externalLink', 11)]) : null,
      ])
    }))

    const cmdLineText = group.cmdLine || group.exePath || ''
    const confirmBar = isConfirm ? el('div', { class: 'ev-confirm-bar' }, [
      el('span', { text: `确认强制结束 ${group.process}（PID ${group.pid}，占用 ${filteredPorts.length} 个端口）？` }),
      el('div', { class: 'port-proc-actions' }, [
        el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { confirmPid = null; render() } }),
        el('button', { type: 'button', class: 'ev-mini-btn primary', text: '确认结束', onclick: () => void doKill(group.pid, group.process) }),
      ]),
    ]) : null

    return el('div', { class: 'port-proc-card' }, [
      head,
      cmdLineText ? el('div', { class: 'port-cmd', text: cmdLineText, title: cmdLineText }) : null,
      chips,
      confirmBar,
    ])
  }

  function renderPortsTable(filteredPorts) {
    const { el, Icons } = host
    const head = el('div', { class: 'port-table-head' }, [
      el('span', { text: '端口' }),
      el('span', { text: '协议' }),
      el('span', { text: '类别 / 识别' }),
      el('span', { text: '监听地址' }),
      el('span', { text: '进程 (PID) / 命令行' }),
      el('span', { text: '操作' }),
    ])
    const rows = filteredPorts.map(p => {
      const url = `http://127.0.0.1:${p.port}`
      return el('div', { class: 'port-table-row' }, [
        el('span', { class: 'mono', text: `:${p.port}` }),
        el('span', { class: 'ev-badge', text: p.proto }),
        el('span', { class: 'ellipsis', title: p.label }, [
          el('span', { class: `ev-badge ${p.category}`, text: p.label || CAT_LABEL[p.category] }),
        ]),
        el('span', { class: 'ellipsis', title: p.addr }, [
          el('span', { class: `ev-badge ${p.exposure === 'exposed' ? 'warn' : 'ok'}`, text: p.addr }),
        ]),
        el('span', { class: 'ellipsis', text: `${p.process} (${p.pid})${p.cmdLine ? ' · ' + p.cmdLine : ''}`, title: p.cmdLine || p.exePath || p.process }),
        el('span', { class: 'port-proc-actions' }, [
          el('button', {
            type: 'button', class: 'ev-mini-btn', title: `复制 ${url}`,
            onclick: () => host.copyText(url, `已复制 ${url}`),
          }, [Icons.uiIcon('copy', 11)]),
          p.proto === 'TCP' ? el('button', {
            type: 'button', class: 'ev-mini-btn', title: `浏览器打开 ${url}`,
            onclick: () => void host.call('ports.openUrl', { port: p.port }).catch(e => host.bad(e?.message || String(e))),
          }, [Icons.uiIcon('externalLink', 11)]) : null,
          p.workDir ? el('button', {
            type: 'button', class: 'ev-mini-btn', title: `定位目录：${p.workDir}`,
            onclick: () => host.openInFiles(p.workDir),
          }, [Icons.uiIcon('folderJump', 11)]) : null,
          p.protected
            ? el('span', { class: 'ev-badge prot', title: p.protectReason }, [Icons.uiIcon('shield', 11)])
            : el('button', {
                type: 'button', class: 'ev-mini-btn danger', title: `结束进程 PID ${p.pid}`,
                onclick: () => {
                  if (confirmPid === p.pid) void doKill(p.pid, p.process)
                  else { confirmPid = p.pid; host.ok(`再次点击「确认」结束 ${p.process} (PID ${p.pid})`); render() }
                },
              }, [el('span', { text: confirmPid === p.pid ? '确认杀' : '结束' })]),
        ]),
      ])
    })
    return el('div', { class: 'ports-scroll' }, [head, ...rows])
  }

  function fillPortsList(listHost) {
    const { el, clear } = host
    clear(listHost)
    if (!data) {
      listHost.append(el('div', { class: 'ev-empty', text: loading ? '正在扫描本机占用端口与进程信息…' : '点击右上角「刷新」扫描本机端口' }))
      return
    }
    const filteredPorts = (data.ports || []).filter(matchPort)
    if (filteredPorts.length === 0) {
      listHost.append(el('div', { class: 'ev-empty', text: '当前筛选条件下没有匹配的占用端口' }))
      return
    }
    if (viewMode === 'table') {
      listHost.append(renderPortsTable(filteredPorts))
      return
    }
    const byPid = new Map()
    for (const p of filteredPorts) {
      if (!byPid.has(p.pid)) byPid.set(p.pid, [])
      byPid.get(p.pid).push(p)
    }
    for (const g of (data.byProcess || [])) {
      const gp = byPid.get(g.pid)
      if (!gp || gp.length === 0) continue
      listHost.append(renderProcessCard(g, gp))
    }
  }

  // ================================================================ GitHub 桌面软件子视图逻辑

  function recomputeAppsSummary() {
    if (!appsData || !Array.isArray(appsData.apps)) return
    const list = appsData.apps
    appsData.summary = {
      total: list.length,
      running: list.filter(a => a.running).length,
      stopped: list.filter(a => !a.running).length,
      updates: list.filter(a => a.updateStatus === 'update').length,
      latest: list.filter(a => a.updateStatus === 'latest' || a.updateStatus === 'ahead').length,
      unchecked: list.filter(a => a.updateStatus === 'unchecked' || a.updateStatus === 'unknown' || a.updateStatus === 'error').length,
    }
  }

  async function refreshApps(silent = false) {
    if (!host || appsLoading) return
    appsLoading = true
    if (!silent && !appsData) render()
    try {
      const res = await host.call('ghApps.list', {})
      appsData = res
      if (!silent) {
        host.ok(`已刷新 GitHub 软件状态：${res.summary.total} 款（运行中 ${res.summary.running}）`)
      }
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      appsLoading = false
      render()
    }
  }

  async function discoverApps() {
    if (!host || appsLoading) return
    appsLoading = true
    render()
    try {
      const res = await host.call('ghApps.discover', {})
      appsData = res
      const added = Number(res.addedCount || 0)
      host.ok(added > 0 ? `自动发现并新增了 ${added} 款 GitHub 桌面软件` : `扫描完成，当前 ${res.summary.total} 款软件均已收录`)
    } catch (e) {
      host.bad(e?.message || String(e))
    } finally {
      appsLoading = false
      render()
    }
  }

  async function checkOneApp(app, silent = false) {
    if (!host || !app || !app.repo || checkingIds.has(app.id)) return
    checkingIds.add(app.id)
    render()
    try {
      const res = await host.call('ghApps.checkOne', { id: app.id })
      if (res && res.app && appsData && Array.isArray(appsData.apps)) {
        const idx = appsData.apps.findIndex(x => x.id === app.id)
        if (idx >= 0) appsData.apps[idx] = res.app
        recomputeAppsSummary()
        if (!silent) {
          if (res.app.updateStatus === 'update') {
            host.ok(`${res.app.name} 发现新版本：v${res.app.lastCheck?.latestVersion}`)
          } else if (res.app.updateStatus === 'error') {
            host.bad(`${res.app.name} 检查失败：${res.app.lastCheck?.error || '网络异常'}`)
          } else {
            host.ok(`${res.app.name} 已检查：当前 v${res.app.localVersion || '?'} / 最新 v${res.app.lastCheck?.latestVersion || '?'}`)
          }
        }
      }
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      checkingIds.delete(app.id)
      render()
    }
  }

  async function checkAllApps() {
    if (!host || checkingAll || !appsData?.apps?.length) return
    const targets = appsData.apps.filter(a => a.repo)
    if (!targets.length) {
      host.ok('当前没有配置 GitHub 仓库的软件')
      return
    }
    checkingAll = true
    checkProgress = { done: 0, total: targets.length }
    render()
    let cursor = 0
    const CONCURRENCY = 3
    const worker = async () => {
      while (cursor < targets.length) {
        const item = targets[cursor++]
        await checkOneApp(item, true)
        checkProgress.done++
        render()
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker))
      const upd = appsData?.summary?.updates || 0
      host.ok(upd > 0 ? `检查完成：发现 ${upd} 款软件有新版本` : `检查完成：${targets.length} 款软件均已是最新`)
    } finally {
      checkingAll = false
      render()
    }
  }

  async function doLaunchApp(app) {
    try {
      const res = await host.call('ghApps.launch', { id: app.id })
      host.ok(`已启动 ${res.name || app.name}${res.pid ? ` (PID ${res.pid})` : ''}`)
      // 延迟 1.5s 自动刷新一次运行状态
      setTimeout(() => { if (active) void refreshApps(true) }, 1500)
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  async function doCloseApp(app) {
    if (!app || closingIds.has(app.id)) return
    closingIds.add(app.id)
    confirmCloseId = null
    render()
    try {
      const res = await host.call('ghApps.close', { id: app.id })
      if (res.alreadyStopped) {
        host.ok(`${app.name} 当前未运行`)
      } else if (res.closed) {
        host.ok(`已关闭 ${res.name || app.name}${res.killedCount > 1 ? `（共 ${res.killedCount} 个进程）` : ''}`)
      } else {
        host.bad(`${app.name} 仍有 ${res.remaining} 个残留进程（可能需要管理员权限）`)
      }
      await refreshApps(true)
    } catch (e) {
      host.bad(e?.message || String(e))
    } finally {
      closingIds.delete(app.id)
      render()
    }
  }

  async function doOpenWebUrl(url) {
    if (!url) return
    try {
      await host.call('ghApps.openUrl', { url })
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  async function doToggleFavorite(app) {
    try {
      appsData = await host.call('ghApps.toggleFavorite', { id: app.id })
      render()
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  async function doRemoveApp(id, name) {
    try {
      appsData = await host.call('ghApps.remove', { id })
      confirmRemoveId = null
      host.ok(`已移除 ${name}`)
      render()
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  function openForm(app = null) {
    formOpen = true
    if (app) {
      formDraft = {
        id: app.id || '',
        name: app.name || '',
        repo: app.repo || '',
        exePath: app.exePath || '',
        dirPath: app.dirPath || '',
        args: app.args || '',
        localVersionOverride: app.localVersionOverride || '',
        tagPrefix: app.tagPrefix || '',
        includePrerelease: !!app.includePrerelease,
      }
    } else {
      formDraft = emptyDraft()
    }
    render()
  }

  async function submitForm(ev) {
    if (ev) ev.preventDefault()
    if (formSaving) return
    formSaving = true
    render()
    try {
      const res = await host.call('ghApps.save', formDraft)
      appsData = res
      const savedId = res.savedId
      formOpen = false
      formDraft = emptyDraft()
      host.ok('已保存 GitHub 软件条目')
      render()
      // 保存后如果填了仓库且尚无检查记录，自动帮用户查一次最新版本
      const saved = (appsData.apps || []).find(a => a.id === savedId)
      if (saved && saved.repo && !saved.lastCheck) {
        void checkOneApp(saved, true)
      }
    } catch (e) {
      host.bad(e?.message || String(e))
    } finally {
      formSaving = false
      render()
    }
  }

  function matchApp(a) {
    if (appsFilter === 'running' && !a.running) return false
    if (appsFilter === 'stopped' && a.running) return false
    if (appsFilter === 'update' && a.updateStatus !== 'update') return false
    if (appsQuery) {
      const q = appsQuery.toLowerCase()
      const hay = `${a.name} ${a.repo} ${a.exePath} ${a.dirPath} ${a.localVersion} ${a.lastCheck?.latestVersion || ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }

  function renderAppsOverview() {
    const { el } = host
    const sum = appsData?.summary || { total: 0, running: 0, stopped: 0, updates: 0, latest: 0, unchecked: 0 }
    const stats = el('div', { class: 'ev-stats' }, [
      el('span', {}, ['已管理 ', el('b', { text: String(sum.total) })]),
      el('span', {}, ['运行中 ', el('b', { text: String(sum.running) })]),
      el('span', {}, ['未运行 ', el('b', { text: String(sum.stopped) })]),
      el('span', {}, ['有新版本 ', el('b', { class: sum.updates > 0 ? 'gh-accent-warn' : '', text: String(sum.updates) })]),
      el('span', {}, ['已是最新 ', el('b', { text: String(sum.latest) })]),
      appsData ? el('span', { text: `${appsData.elapsedMs}ms` }) : null,
    ])
    const segs = [
      { key: 'update', label: '有新版本', color: '#f59e0b', cls: 'c-db', count: sum.updates },
      { key: 'running', label: '运行中', color: '#10b981', cls: 'c-dev', count: sum.running },
      { key: 'stopped', label: '未运行', color: '#64748b', cls: 'c-other', count: sum.stopped },
    ]
    const legend = el('div', { class: 'ev-legend' }, segs.map(s => el('span', {
      class: 'ev-legend-item' + (appsFilter === s.key ? ' on' : ''),
      onclick: () => { appsFilter = appsFilter === s.key ? 'all' : s.key; render() },
    }, [
      el('span', { class: `ev-dot ${s.cls}` }),
      el('span', { text: `${s.label} ${s.count}` }),
    ])))
    // 占比条显示运行/未运行比例（有更新优先用琥珀色醒目分段）
    const barSegs = [
      { label: '有新版本', color: '#f59e0b', count: sum.updates },
      { label: '运行中（已最新/未检）', color: '#10b981', count: Math.max(0, sum.running - Math.min(sum.running, sum.updates)) },
      { label: '未运行', color: '#64748b', count: Math.max(0, sum.total - sum.updates - Math.max(0, sum.running - Math.min(sum.running, sum.updates))) },
    ]
    return el('div', { class: 'ev-overview' }, [
      el('div', { class: 'ev-overview-top' }, [stats, legend]),
      makeStackedBar(barSegs, sum.total),
    ])
  }

  function renderAppForm() {
    const { el, Icons } = host
    const isEdit = !!formDraft.id
    const field = (label, inputNode) => el('label', { class: 'gh-field' }, [
      el('span', { class: 'gh-field-lbl', text: label }),
      inputNode,
    ])

    const nameIn = el('input', {
      type: 'text', class: 'gh-input', value: formDraft.name, placeholder: '留空自动根据 .exe / 仓库命名',
      oninput: ev => { formDraft.name = ev.target.value },
    })
    const repoIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.repo, placeholder: 'owner/repo 或 https://github.com/owner/repo',
      oninput: ev => { formDraft.repo = ev.target.value },
    })
    const exeIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.exePath, placeholder: '例如 F:\\Atoll\\Atoll.exe',
      oninput: ev => { formDraft.exePath = ev.target.value },
    })
    const dirIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.dirPath, placeholder: '留空自动取 .exe 所在目录',
      oninput: ev => { formDraft.dirPath = ev.target.value },
    })
    const argsIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.args, placeholder: '可选启动参数，例如 --minimized',
      oninput: ev => { formDraft.args = ev.target.value },
    })
    const verIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.localVersionOverride, placeholder: '留空自动读取 .exe 版本号',
      oninput: ev => { formDraft.localVersionOverride = ev.target.value },
    })
    const tagPrefixIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.tagPrefix, placeholder: '多组件仓库按前缀过滤 Tag，如 timbre-',
      oninput: ev => { formDraft.tagPrefix = ev.target.value },
    })
    const preCb = el('input', {
      type: 'checkbox', checked: formDraft.includePrerelease,
      onchange: ev => { formDraft.includePrerelease = !!ev.target.checked },
    })

    const exeRow = el('div', { class: 'gh-input-row' }, [
      exeIn,
      host.pickFileDialog ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '弹出系统文件选择器挑选 .exe',
        onclick: async () => {
          const picked = await host.pickFileDialog('选择桌面端软件可执行文件 (.exe)')
          if (picked) {
            formDraft.exePath = picked
            if (!formDraft.dirPath) {
              const i = Math.max(picked.lastIndexOf('\\'), picked.lastIndexOf('/'))
              if (i > 0) formDraft.dirPath = picked.slice(0, i)
            }
            render()
          }
        },
      }, [Icons.uiIcon('folderOpen', 11), el('span', { text: '选 .exe' })]) : null,
    ])

    const dirRow = el('div', { class: 'gh-input-row' }, [
      dirIn,
      host.pickFolderDialog ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '弹出系统文件夹选择器',
        onclick: async () => {
          const picked = await host.pickFolderDialog(formDraft.dirPath || '', '选择软件所在目录')
          if (picked) { formDraft.dirPath = picked; render() }
        },
      }, [Icons.uiIcon('folderOpen', 11), el('span', { text: '选目录' })]) : null,
    ])

    return el('form', { class: 'gh-form-card', onsubmit: submitForm }, [
      el('div', { class: 'gh-form-head' }, [
        el('strong', { text: isEdit ? `编辑软件：${formDraft.name || formDraft.id}` : '添加 GitHub 桌面端软件' }),
        el('button', { type: 'button', class: 'ev-mini-btn', onclick: () => { formOpen = false; render() } }, [Icons.uiIcon('close', 11)]),
      ]),
      el('div', { class: 'gh-form-grid' }, [
        field('软件名称', nameIn),
        field('GitHub 仓库 (owner/repo 或链接)', repoIn),
        field('本地可执行文件 (.exe)', exeRow),
        field('软件目录', dirRow),
        field('启动参数（可选）', argsIn),
        field('本地版本覆盖（可选）', verIn),
        field('Release Tag 前缀过滤（可选）', tagPrefixIn),
      ]),
      el('div', { class: 'gh-form-foot' }, [
        el('label', { class: 'gh-check-lbl' }, [preCb, el('span', { text: '包含预发布版 (Pre-release / RC / Beta)' })]),
        el('div', { class: 'port-proc-actions' }, [
          el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { formOpen = false; render() } }),
          el('button', { type: 'submit', class: 'ev-mini-btn primary', disabled: formSaving, text: formSaving ? '保存中…' : '保存' }),
        ]),
      ]),
    ])
  }

  function renderAppCard(app) {
    const { el, Icons, bytes } = host
    const isChecking = checkingIds.has(app.id)
    const isClosing = closingIds.has(app.id)
    const isConfirmClose = confirmCloseId === app.id
    const isConfirmDel = confirmRemoveId === app.id

    // 版本状态徽章
    const badges = []
    if (app.running) {
      const procExtra = app.procCount > 1 ? ` · ${app.procCount}进程` : ''
      const memExtra = app.memBytes ? ` · ${bytes(app.memBytes)}` : ''
      badges.push(el('span', {
        class: 'ev-badge ok',
        title: `PID: ${(app.pids || []).join(', ')}`,
        text: `运行中${procExtra}${memExtra}`,
      }))
    } else {
      badges.push(el('span', { class: 'ev-badge', text: '未运行' }))
    }

    if (app.localVersion) {
      badges.push(el('span', { class: 'ev-badge mono', title: app.localVersionOverride ? '手动指定本地版本' : '自动读取自本地文件版本', text: `本地 v${app.localVersion}` }))
    } else {
      badges.push(el('span', { class: 'ev-badge', text: '版本未知' }))
    }

    const latest = app.lastCheck?.latestVersion || ''
    const relUrl = app.lastCheck?.releaseUrl || app.releasesUrl
    if (isChecking) {
      badges.push(el('span', { class: 'ev-badge prot', text: '检查更新中…' }))
    } else if (app.updateStatus === 'update' && latest) {
      badges.push(el('button', {
        type: 'button',
        class: 'gh-update-pill',
        title: `点击打开 Release 页面下载新版本 ${app.lastCheck?.tag || latest}`,
        onclick: () => void doOpenWebUrl(relUrl),
      }, [Icons.uiIcon('upgrade', 11), el('span', { text: `有新版本 v${latest}` }), Icons.uiIcon('externalLink', 10)]))
    } else if (app.updateStatus === 'latest') {
      badges.push(el('span', { class: 'ev-badge ok', title: `与上游 ${app.lastCheck?.tag || latest} 一致`, text: '已是最新' }))
    } else if (app.updateStatus === 'ahead' && latest) {
      badges.push(el('span', { class: 'ev-badge prot', title: `上游最新：v${latest}`, text: `开发版 (上游 v${latest})` }))
    } else if (app.updateStatus === 'error') {
      badges.push(el('span', { class: 'ev-badge warn', title: app.lastCheck?.error || '检查失败', text: '检查失败' }))
    } else if (latest) {
      badges.push(el('button', {
        type: 'button', class: 'ev-mini-btn', title: `打开 Release: ${app.lastCheck?.tag || latest}`,
        onclick: () => void doOpenWebUrl(relUrl),
      }, [el('span', { text: `上游 v${latest}` }), Icons.uiIcon('externalLink', 10)]))
    } else if (app.repo) {
      badges.push(el('span', { class: 'ev-badge', text: '未查更新' }))
    }

    if (!app.exeExists && app.exePath) {
      badges.push(el('span', { class: 'ev-badge warn', title: `找不到文件：${app.exePath}`, text: '路径失效' }))
    }

    // 右侧操作按钮：自选启动 / 关闭客户端 / 打开目录 / 查更新 / 编辑 / 删除
    const actions = el('div', { class: 'port-proc-actions' }, [
      el('button', {
        type: 'button',
        class: 'ev-mini-btn' + (!app.running && app.exeExists ? ' primary' : ''),
        disabled: !app.exeExists,
        title: !app.exeExists
          ? '可执行文件不存在，请点编辑修正路径'
          : (app.running ? `${app.name} 正在运行，点击再次拉起/激活窗口` : `启动 ${app.name}`),
        onclick: () => void doLaunchApp(app),
      }, [Icons.uiIcon('play', 11), el('span', { text: app.running ? '再拉起' : '启动' })]),
      app.protectedClose
        ? el('span', { class: 'ev-badge prot', title: app.protectReason || '受保护进程，禁止直接关闭' }, [
            Icons.uiIcon('shield', 11), el('span', { text: '受保护' }),
          ])
        : el('button', {
            type: 'button',
            class: 'ev-mini-btn danger',
            disabled: !app.running || isClosing,
            title: !app.running ? `${app.name} 当前未运行` : `关闭客户端 ${app.name}`,
            onclick: () => {
              confirmRemoveId = null
              confirmCloseId = isConfirmClose ? null : app.id
              render()
            },
          }, [Icons.uiIcon('stop', 11), el('span', { text: isClosing ? '关闭中…' : '关闭' })]),
      app.dirExists ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: `在文件浏览页打开目录：${app.dirPath}`,
        onclick: () => host.openInFiles(app.dirPath),
      }, [Icons.uiIcon('folderJump', 12), el('span', { text: '打开目录' })]) : null,
      app.repo ? el('button', {
        type: 'button', class: 'ev-mini-btn', disabled: isChecking, title: '立即检查 GitHub 最新版本',
        onclick: () => void checkOneApp(app, false),
      }, [Icons.uiIcon('refresh', 11)]) : null,
      el('button', {
        type: 'button', class: 'ev-mini-btn', title: '编辑配置',
        onclick: () => openForm(app),
      }, [Icons.uiIcon('edit', 11)]),
      el('button', {
        type: 'button', class: 'ev-mini-btn danger', title: '从列表移除（不删本地文件）',
        onclick: () => {
          confirmCloseId = null
          confirmRemoveId = isConfirmDel ? null : app.id
          render()
        },
      }, [Icons.uiIcon('trash', 11)]),
    ])

    const head = el('div', { class: 'port-proc-head' }, [
      el('div', { class: 'port-proc-id' }, [
        el('button', {
          type: 'button', class: 'gh-star-btn' + (app.favorite ? ' on' : ''),
          title: app.favorite ? '取消置顶收藏' : '置顶收藏',
          onclick: () => void doToggleFavorite(app),
        }, [Icons.uiIcon(app.favorite ? 'starFill' : 'star', 13)]),
        el('span', { class: 'gh-run-dot ' + (app.running ? 'on' : 'off'), title: app.running ? '运行中' : '未运行' }),
        el('span', { class: 'port-proc-name', text: app.name, title: app.name }),
        ...badges,
      ]),
      actions,
    ])

    const metaParts = []
    if (app.repo) {
      metaParts.push(el('button', {
        type: 'button', class: 'gh-repo-link',
        title: `打开 GitHub 仓库：https://github.com/${app.repo}`,
        onclick: () => void doOpenWebUrl(app.repoUrl),
      }, [Icons.uiIcon('github', 11), el('span', { text: app.repo })]))
    }
    if (app.exePath || app.dirPath) {
      metaParts.push(el('span', {
        class: 'port-cmd gh-path-text',
        text: app.exePath || app.dirPath,
        title: app.exePath || app.dirPath,
      }))
    }
    const timeHints = []
    if (app.lastCheck?.publishedAt) timeHints.push(`发版 ${relativeTime(app.lastCheck.publishedAt)}`)
    if (app.lastCheck?.checkedAt) timeHints.push(`检查 ${relativeTime(app.lastCheck.checkedAt)}`)
    if (timeHints.length) {
      metaParts.push(el('span', { class: 'gh-time-hint', text: timeHints.join(' · ') }))
    }

    const confirmCloseBar = isConfirmClose ? el('div', { class: 'ev-confirm-bar' }, [
      el('span', { text: `确认关闭客户端「${app.name}」${app.procCount > 1 ? `（共 ${app.procCount} 个进程）` : `（PID ${app.pid}）`}？` }),
      el('div', { class: 'port-proc-actions' }, [
        el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { confirmCloseId = null; render() } }),
        el('button', { type: 'button', class: 'ev-mini-btn primary', text: '确认关闭', onclick: () => void doCloseApp(app) }),
      ]),
    ]) : null

    const confirmBar = isConfirmDel ? el('div', { class: 'ev-confirm-bar' }, [
      el('span', { text: `确认从管理列表移除「${app.name}」？（仅删配置记录，不会删除磁盘软件）` }),
      el('div', { class: 'port-proc-actions' }, [
        el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { confirmRemoveId = null; render() } }),
        el('button', { type: 'button', class: 'ev-mini-btn primary', text: '确认移除', onclick: () => void doRemoveApp(app.id, app.name) }),
      ]),
    ]) : null

    return el('div', { class: 'port-proc-card gh-app-card' + (app.updateStatus === 'update' ? ' has-update' : '') }, [
      head,
      metaParts.length ? el('div', { class: 'gh-meta-row' }, metaParts) : null,
      confirmCloseBar,
      confirmBar,
    ])
  }

  function fillAppsList(listHost) {
    const { el, clear } = host
    clear(listHost)
    if (!appsData) {
      listHost.append(el('div', { class: 'ev-empty', text: appsLoading ? '正在扫描本机 GitHub 桌面端软件与运行状态…' : '点击上方「自动扫描」或「＋ 添加软件」' }))
      return
    }
    const filtered = (appsData.apps || []).filter(matchApp)
    if (filtered.length === 0) {
      listHost.append(el('div', {
        class: 'ev-empty',
        text: (appsData.apps || []).length === 0
          ? '暂未收录 GitHub 桌面软件，点上方「自动扫描」或「＋ 添加软件」加入'
          : '当前筛选条件下没有匹配的软件',
      }))
      return
    }
    for (const app of filtered) {
      listHost.append(renderAppCard(app))
    }
  }

  // ================================================================ 统一渲染入口

  function renderSubviewHeader() {
    const { el, Icons } = host
    const portCount = data?.summary?.total ?? null
    const appCount = appsData?.summary?.total ?? null
    const updCount = appsData?.summary?.updates ?? 0

    return el('div', { class: 'gh-subbar' }, [
      el('div', { class: 'gh-subtabs', role: 'tablist', 'aria-label': '端口页子视图' }, [
        el('button', {
          type: 'button', role: 'tab', 'aria-selected': String(subview === 'ports'),
          class: 'gh-subtab' + (subview === 'ports' ? ' on' : ''),
          onclick: () => switchSubview('ports'),
        }, [
          Icons.uiIcon('network', 13),
          el('span', { text: '本机占用端口' }),
          portCount !== null ? el('span', { class: 'gh-sub-count', text: String(portCount) }) : null,
        ]),
        el('button', {
          type: 'button', role: 'tab', 'aria-selected': String(subview === 'apps'),
          class: 'gh-subtab' + (subview === 'apps' ? ' on' : ''),
          onclick: () => switchSubview('apps'),
        }, [
          Icons.uiIcon('github', 13),
          el('span', { text: 'GitHub 桌面软件' }),
          appCount !== null ? el('span', { class: 'gh-sub-count', text: String(appCount) }) : null,
          updCount > 0 ? el('span', { class: 'gh-sub-upd', text: `${updCount} 更新` }) : null,
        ]),
      ]),
      el('span', {
        class: 'gh-sub-hint',
        text: subview === 'apps'
          ? '跟踪从 GitHub 部署的桌面端软件：运行状态、新版本检测、自选启动与目录定位'
          : '实时监控本机 TCP/UDP 端口占用、进程路径与安全结束',
      }),
    ])
  }

  function renderPortsView() {
    const { el, Icons } = host
    const searchInput = el('input', {
      type: 'search', value: query, placeholder: '搜索端口 / 进程 / 命令行 / 服务名…',
      'aria-label': '搜索占用端口',
      oninput: ev => { query = ev.target.value; renderListOnly() },
    })
    const toolbar = el('div', { class: 'ev-bar' }, [
      el('div', { class: 'ev-search' }, [
        el('span', { class: 'ev-search-ico' }, [Icons.uiIcon('search', 13)]),
        searchInput,
      ]),
      el('div', { class: 'ev-pills' }, [
        el('button', { type: 'button', class: 'ev-pill' + (catFilter === 'all' ? ' on' : ''), text: '全部', onclick: () => { catFilter = 'all'; render() } }),
        ...CAT_META.map(c => el('button', {
          type: 'button',
          class: 'ev-pill' + (catFilter === c.key ? ' on' : ''),
          onclick: () => { catFilter = catFilter === c.key ? 'all' : c.key; render() },
        }, [el('span', { class: `ev-dot ${c.cls}` }), el('span', { text: c.label })])),
      ]),
      el('button', {
        type: 'button', class: 'ev-pill' + (onlyTcp ? ' on' : ''), text: onlyTcp ? '仅 TCP' : 'TCP+UDP',
        title: '切换仅看 TCP 监听或包含 UDP 绑定',
        onclick: () => { onlyTcp = !onlyTcp; render() },
      }),
      el('button', {
        type: 'button', class: 'ev-pill' + (onlyExposed ? ' on' : ''), text: '仅对外暴露',
        title: '只看监听在 0.0.0.0 / :: 的端口',
        onclick: () => { onlyExposed = !onlyExposed; render() },
      }),
      el('div', { class: 'segmented', role: 'group', 'aria-label': '视图模式' }, [
        el('button', { type: 'button', 'aria-pressed': String(viewMode === 'process'), text: '进程分组', onclick: () => { viewMode = 'process'; render() } }),
        el('button', { type: 'button', 'aria-pressed': String(viewMode === 'table'), text: '端口列表', onclick: () => { viewMode = 'table'; render() } }),
      ]),
      el('button', {
        type: 'button', class: 'ev-pill' + (autoRefresh ? ' on' : ''),
        text: autoRefresh ? '自动 5s: 开' : '自动刷新',
        onclick: () => setAutoRefresh(!autoRefresh),
      }),
      el('button', {
        type: 'button', class: 'compact', disabled: loading,
        onclick: () => void refreshPorts(false),
      }, [Icons.uiIcon('refresh', 13), el('span', { text: loading ? '扫描中…' : '刷新' })]),
    ])

    const listHost = el('div', { id: 'ports-list-host', class: 'ports-scroll' })
    root.append(toolbar, renderPortsOverview(), listHost)
    fillPortsList(listHost)
  }

  function renderAppsView() {
    const { el, Icons } = host
    const searchInput = el('input', {
      type: 'search', value: appsQuery, placeholder: '搜索软件名 / GitHub 仓库 / 路径…',
      'aria-label': '搜索 GitHub 软件',
      oninput: ev => { appsQuery = ev.target.value; renderListOnly() },
    })
    const toolbar = el('div', { class: 'ev-bar' }, [
      el('div', { class: 'ev-search' }, [
        el('span', { class: 'ev-search-ico' }, [Icons.uiIcon('search', 13)]),
        searchInput,
      ]),
      el('div', { class: 'ev-pills' }, [
        el('button', { type: 'button', class: 'ev-pill' + (appsFilter === 'all' ? ' on' : ''), text: '全部', onclick: () => { appsFilter = 'all'; render() } }),
        el('button', { type: 'button', class: 'ev-pill' + (appsFilter === 'running' ? ' on' : ''), onclick: () => { appsFilter = appsFilter === 'running' ? 'all' : 'running'; render() } }, [
          el('span', { class: 'ev-dot c-dev' }), el('span', { text: '运行中' }),
        ]),
        el('button', { type: 'button', class: 'ev-pill' + (appsFilter === 'stopped' ? ' on' : ''), onclick: () => { appsFilter = appsFilter === 'stopped' ? 'all' : 'stopped'; render() } }, [
          el('span', { class: 'ev-dot c-other' }), el('span', { text: '未运行' }),
        ]),
        el('button', { type: 'button', class: 'ev-pill' + (appsFilter === 'update' ? ' on' : ''), onclick: () => { appsFilter = appsFilter === 'update' ? 'all' : 'update'; render() } }, [
          el('span', { class: 'ev-dot c-db' }), el('span', { text: '有新版本' }),
        ]),
      ]),
      el('button', {
        type: 'button', class: 'compact', disabled: appsLoading,
        title: '扫描本机常见安装目录、快捷方式与运行进程，自动补充收录已知 GitHub 桌面软件',
        onclick: () => void discoverApps(),
      }, [Icons.uiIcon('radar', 13), el('span', { text: '自动扫描' })]),
      el('button', {
        type: 'button', class: 'compact', disabled: checkingAll || !appsData?.apps?.length,
        title: '并发检查所有软件的 GitHub 最新 Release（免 API 限流）',
        onclick: () => void checkAllApps(),
      }, [Icons.uiIcon('upgrade', 13), el('span', { text: checkingAll ? `检查中 ${checkProgress.done}/${checkProgress.total}…` : '检查更新' })]),
      el('button', {
        type: 'button', class: 'compact primary',
        onclick: () => { if (formOpen && !formDraft.id) { formOpen = false; render() } else openForm(null) },
      }, [Icons.uiIcon('plus', 13), el('span', { text: '添加软件' })]),
      el('button', {
        type: 'button', class: 'compact', disabled: appsLoading,
        title: '刷新本机运行状态与本地版本号',
        onclick: () => void refreshApps(false),
      }, [Icons.uiIcon('refresh', 13), el('span', { text: appsLoading ? '刷新中…' : '刷新' })]),
    ])

    const listHost = el('div', { id: 'gh-apps-list-host', class: 'ports-scroll' })
    root.append(toolbar, renderAppsOverview())
    if (formOpen) root.append(renderAppForm())
    root.append(listHost)
    fillAppsList(listHost)
  }

  function render() {
    if (!root || !host) return
    const { clear } = host
    clear(root)
    root.append(renderSubviewHeader())
    if (subview === 'apps') renderAppsView()
    else renderPortsView()
  }

  function renderListOnly() {
    if (subview === 'apps') {
      const listHost = document.getElementById('gh-apps-list-host')
      if (listHost) fillAppsList(listHost)
    } else {
      const listHost = document.getElementById('ports-list-host')
      if (listHost) fillPortsList(listHost)
    }
  }

  window.FmPortsUI = Object.freeze({
    init(container, hostApi) {
      root = container
      host = hostApi
    },
    activate() {
      active = true
      // 激活端口页时同时拉起当前子视图和后台另一侧的计数，让双子视图角标即时可见
      if (subview === 'apps') {
        if (!appsData) void refreshApps(false)
        else render()
        if (!data) void refreshPorts(true)
      } else {
        if (!data) void refreshPorts(false)
        else render()
        if (!appsData) void refreshApps(true)
      }
      if (autoRefresh && !timer) {
        timer = setInterval(() => {
          if (!active) return
          if (subview === 'ports') void refreshPorts(true)
          else void refreshApps(true)
        }, 5000)
      }
    },
    deactivate() {
      active = false
      if (timer) { clearInterval(timer); timer = null }
    },
    refresh: () => (subview === 'apps' ? refreshApps(false) : refreshPorts(false)),
  })
})()
