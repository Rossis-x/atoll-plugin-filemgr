// 本机占用端口可视化面板（紧凑实用派：纯 SVG 占比条 + 进程分组/端口列表双视图 + 安全结束进程）。
// 严格遵守 CSP：零 innerHTML、零外链。
(() => {
  'use strict'

  const SVG_NS = 'http://www.w3.org/2000/svg'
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

  function makeStackedBar(byCategory, total) {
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
    for (const c of CAT_META) {
      const n = Number(byCategory?.[c.key] || 0)
      if (!n) continue
      const w = Math.max(4, (n / total) * 1000)
      const rect = document.createElementNS(SVG_NS, 'rect')
      rect.setAttribute('x', String(x))
      rect.setAttribute('y', '0')
      rect.setAttribute('width', String(Math.min(1000 - x, w)))
      rect.setAttribute('height', '10')
      rect.setAttribute('fill', c.color)
      const title = document.createElementNS(SVG_NS, 'title')
      title.textContent = `${c.label}: ${n}`
      rect.appendChild(title)
      svg.appendChild(rect)
      x += w
    }
    return svg
  }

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

  async function refresh(silent = false) {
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
      timer = setInterval(() => { if (active) void refresh(true) }, 5000)
    }
    render()
  }

  async function doKill(pid, procName) {
    try {
      const res = await host.call('ports.kill', { pid })
      confirmPid = null
      host.ok(`已结束进程 ${res.process || procName} (PID ${pid})`)
      await refresh(true)
    } catch (e) {
      host.bad(e?.message || String(e))
    }
  }

  function renderOverview() {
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
    return el('div', { class: 'ev-overview' }, [
      el('div', { class: 'ev-overview-top' }, [stats, legend]),
      makeStackedBar(sum.byCategory, sum.total),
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

  function renderTable(filteredPorts) {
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

  function render() {
    if (!root || !host) return
    const { el, clear, Icons } = host
    clear(root)

    // 顶栏工具条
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
        onclick: () => void refresh(false),
      }, [Icons.uiIcon('refresh', 13), el('span', { text: loading ? '扫描中…' : '刷新' })]),
    ])

    const listHost = el('div', { id: 'ports-list-host', class: 'ports-scroll' })
    root.append(toolbar, renderOverview(), listHost)
    fillList(listHost)
  }

  function renderListOnly() {
    const listHost = document.getElementById('ports-list-host')
    if (listHost) fillList(listHost)
  }

  function fillList(listHost) {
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
      listHost.append(renderTable(filteredPorts))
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

  window.FmPortsUI = Object.freeze({
    init(container, hostApi) {
      root = container
      host = hostApi
    },
    activate() {
      active = true
      if (!data) void refresh(false)
      else render()
      if (autoRefresh && !timer) {
        timer = setInterval(() => { if (active) void refresh(true) }, 5000)
      }
    },
    deactivate() {
      active = false
      if (timer) { clearInterval(timer); timer = null }
    },
    refresh,
  })
})()
