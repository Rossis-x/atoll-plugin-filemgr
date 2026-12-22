// Agent 会话产物分类可视化、无用 JSON 清理与跨 Harness 脚本汇总库（紧凑实用派）。
// 覆盖 Antigravity / Claude Code / Codex / DSH；严格遵守 CSP：零 innerHTML、零外链。
(() => {
  'use strict'

  const SVG_NS = 'http://www.w3.org/2000/svg'
  const CAT_META = [
    { key: 'code', label: '代码', color: '#818cf8', cls: 'c-code' },
    { key: 'script', label: '脚本', color: '#10b981', cls: 'c-script' },
    { key: 'doc', label: '文档/报告', color: '#38bdf8', cls: 'c-doc' },
    { key: 'media', label: '图片/媒体', color: '#f472b6', cls: 'c-media' },
    { key: 'data', label: 'JSON/配置', color: '#f59e0b', cls: 'c-data' },
    { key: 'other', label: '其他', color: '#94a3b8', cls: 'c-misc' },
  ]
  const CAT_LABEL = Object.fromEntries(CAT_META.map(c => [c.key, c.label]))
  const AGENT_LABEL = { agy: 'AGY', claude: 'Claude', codex: 'Codex', dsh: 'DSH' }
  const OP_LABEL = { create: '新建', edit: '修改', artifact: '产物', delete: '删除' }
  const LANG_META = [
    { key: 'all', label: '全部语言' },
    { key: 'python', label: 'Python' },
    { key: 'powershell', label: 'PowerShell' },
    { key: 'node', label: 'Node/TS' },
    { key: 'shell', label: 'Shell/Bat' },
  ]

  let host = null
  let root = null
  let active = false
  let subview = 'sessions' // 'sessions' | 'files' | 'json' | 'scripts'
  let loading = false

  let scanData = null
  let jsonData = null
  let scriptsData = null

  // 通用筛选状态
  let agentFilter = 'all' // 'all' | 'agy' | 'claude' | 'codex' | 'dsh'
  let catFilter = 'all'
  let onlyExisting = true
  let query = ''
  let selectedSessionId = ''

  // JSON 清理状态
  let archiveDays = 7
  let jsonBucketFilter = 'all' // 'all' | 'temp' | 'archived' | 'protected'
  const jsonSelected = new Set()
  let jsonConfirm = false

  // 脚本库状态
  let scriptLang = 'all'
  let scriptIncludeDraft = false
  let scriptOnlyArchived = false
  let scriptQuery = ''
  const scriptSelected = new Set()
  let libDirDraft = ''
  const selectedHarnesses = new Set(['agents', 'agy', 'claude', 'codex', 'dsh'])
  let editingNotePath = ''
  let editingNoteVal = ''

  // 右侧即时预览状态
  let previewFile = null // { path, name, exists, size, mtime, sessions, summary, runCmd, archived, archivedId }
  let previewContent = null // { loading, kind, text, imgUrl, error, truncated }
  let previewSeq = 0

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
      const t = document.createElementNS(SVG_NS, 'title')
      t.textContent = `${c.label}: ${n}`
      rect.appendChild(t)
      svg.appendChild(rect)
      x += w
    }
    return svg
  }

  async function loadScan(silent = false) {
    if (!host || loading) return
    loading = true
    if (!silent) render()
    try {
      const res = await host.call('agents.scan', {})
      scanData = res
      if (!selectedSessionId || !res.sessions.some(s => s.id === selectedSessionId)) {
        selectedSessionId = res.sessions[0]?.id || ''
      }
      if (!silent) host.ok(`已扫描 ${res.summary.sessions} 个会话 · ${res.summary.totalFiles} 个文件（${res.elapsedMs}ms）`)
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      loading = false
      render()
    }
  }

  async function loadJsonCleanup(silent = false) {
    if (!host) return
    loading = true
    if (!silent) render()
    try {
      const res = await host.call('agents.jsonScan', { archiveDays })
      jsonData = res
      jsonSelected.clear()
      jsonConfirm = false
      // 默认勾选「绿灯」临时 JSON，黄灯已归档缓存由用户按需勾选
      for (const it of (res.items || [])) {
        if (it.bucket === 'temp' && !it.protected) jsonSelected.add(it.path)
      }
      if (!silent) host.ok(`JSON 扫描完成：临时 ${res.summary.tempCount} 个，已归档缓存 ${res.summary.archivedCount} 个`)
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      loading = false
      render()
    }
  }

  async function loadScripts(silent = false) {
    if (!host) return
    loading = true
    if (!silent) render()
    try {
      const res = await host.call('agents.scriptsList', {})
      scriptsData = res
      libDirDraft = res.libraryDir || libDirDraft
      selectedHarnesses.clear()
      for (const id of (res.selectedHarnesses || [])) selectedHarnesses.add(id)
      // 保留仍存在的可选勾选项
      const validPaths = new Set((res.items || []).map(x => x.path))
      for (const p of [...scriptSelected]) {
        if (!validPaths.has(p)) scriptSelected.delete(p)
      }
      if (!silent) host.ok(`汇总脚本 ${res.summary.total} 个（已归档 ${res.archivedCount} 个）`)
    } catch (e) {
      if (!silent) host.bad(e?.message || String(e))
    } finally {
      loading = false
      render()
    }
  }

  async function selectPreview(fileObj) {
    previewFile = fileObj
    const seq = ++previewSeq
    if (!fileObj || !fileObj.path) {
      previewContent = null
      renderPreviewPane()
      return
    }
    if (fileObj.exists === false) {
      previewContent = { loading: false, error: '该文件目前已不在磁盘上（已删除或移动）' }
      renderPreviewPane()
      return
    }
    previewContent = { loading: true }
    renderPreviewPane()
    try {
      const meta = await host.call('preview.meta', { path: fileObj.path })
      if (seq !== previewSeq) return
      const kind = meta.kind
      if (kind === 'image') {
        const raw = await host.call('preview.raw', { path: fileObj.path, offset: 0, limit: 360 * 1024 })
        if (seq !== previewSeq) return
        const ext = (meta.ext || 'png').toLowerCase()
        const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`
        previewContent = { loading: false, kind: 'image', imgUrl: raw.base64 ? `data:${mime};base64,${raw.base64}` : '', error: raw.base64 ? '' : '图片过大，请在文件浏览区打开预览' }
      } else if (['code', 'json', 'markdown', 'html', 'text'].includes(kind)) {
        const t = await host.call('preview.text', { path: fileObj.path })
        if (seq !== previewSeq) return
        let txt = String(t.text || '')
        const truncated = txt.length > 18000
        if (truncated) txt = txt.slice(0, 18000) + '\n\n…（预览已截断，点上方「在文件区打开」查看完整内容）'
        previewContent = { loading: false, kind: 'text', text: txt, truncated }
      } else {
        previewContent = { loading: false, kind: 'binary', error: `暂不支持右侧快速预览 .${meta.ext || '?'}，可点上方「在文件区打开」查看` }
      }
    } catch (e) {
      if (seq !== previewSeq) return
      previewContent = { loading: false, error: e?.message || String(e) }
    }
    renderPreviewPane()
  }

  function renderPreviewPane() {
    const pane = document.getElementById('agent-preview-pane')
    if (!pane || !host) return
    const { el, clear, Icons, bytes, when } = host
    clear(pane)

    if (!previewFile) {
      pane.append(el('div', { class: 'ev-empty', text: '点选左侧任意文件、JSON 或脚本，可在此即时预览内容、反查关联会话，或一键加入暂存栏' }))
      return
    }

    const head = el('div', { class: 'agent-preview-head' }, [
      el('div', { style: 'min-width:0;flex:1 1 auto' }, [
        el('div', { class: 'agent-preview-title', text: previewFile.name || previewFile.path }),
        el('div', { class: 'agent-preview-path', text: previewFile.path }),
        el('div', { class: 'sess-item-meta', style: 'margin-top:4px' }, [
          previewFile.size ? el('span', { text: bytes(previewFile.size) }) : null,
          previewFile.mtime ? el('span', { text: when(previewFile.mtime) }) : null,
          previewFile.exists === false ? el('span', { class: 'ev-badge warn', text: '已不存在' }) : null,
          previewFile.archived ? el('span', { class: 'ev-badge ok', text: '已入脚本库' }) : null,
        ]),
      ]),
    ])

    const actions = el('div', { class: 'agent-preview-actions' }, [
      previewFile.exists !== false ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '切到文件浏览区打开并定位',
        onclick: () => host.openInFiles(previewFile.path),
      }, [Icons.uiIcon('folderJump', 12), el('span', { text: '在文件区打开' })]) : null,
      previewFile.exists !== false ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '加入左侧文件暂存栏',
        onclick: () => host.addToStash([previewFile.path]),
      }, [Icons.uiIcon('plus', 12), el('span', { text: '加入暂存' })]) : null,
      el('button', {
        type: 'button', class: 'ev-mini-btn', title: '复制完整路径',
        onclick: () => host.copyText(previewFile.path, '已复制文件路径'),
      }, [Icons.uiIcon('copy', 12), el('span', { text: '复制路径' })]),
      previewFile.runCmd ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: `复制运行命令：${previewFile.runCmd}`,
        onclick: () => host.copyText(previewFile.runCmd, '已复制运行命令'),
      }, [Icons.uiIcon('terminal', 12), el('span', { text: '复制命令' })]) : null,
    ])

    const body = el('div', { class: 'agent-preview-body' })
    if (previewFile.summary) {
      body.append(el('div', { class: 'ev-badge ok', style: 'margin-bottom:6px;white-space:normal', text: `用途摘要：${previewFile.summary}` }))
    }
    if (!previewContent || previewContent.loading) {
      body.append(el('div', { class: 'ev-empty', text: '正在读取预览…' }))
    } else if (previewContent.error) {
      body.append(el('div', { class: 'ev-empty', text: previewContent.error }))
    } else if (previewContent.kind === 'image' && previewContent.imgUrl) {
      body.append(el('img', { src: previewContent.imgUrl, alt: previewFile.name || '' }))
    } else {
      body.append(el('pre', { text: previewContent.text || '（空文件）' }))
    }

    pane.append(head, actions, body)

    if (Array.isArray(previewFile.sessions) && previewFile.sessions.length > 0) {
      pane.append(el('div', { class: 'agent-preview-sessions' }, [
        el('h4', { text: `关联会话（${previewFile.sessions.length}）` }),
        ...previewFile.sessions.map(s => el('div', { class: 'sess-item-meta' }, [
          el('span', { class: `ev-badge ${s.agent}`, text: AGENT_LABEL[s.agent] || s.agent }),
          el('span', { class: 'ev-badge', text: OP_LABEL[s.op] || s.op }),
          el('span', { text: s.title, style: 'flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }),
        ])),
      ]))
    }
  }

  function renderOverview() {
    const { el } = host
    const sum = scanData?.summary || { sessions: 0, totalFiles: 0, existingFiles: 0, missingFiles: 0, byCategory: {}, byAgent: {} }
    const stats = el('div', { class: 'ev-stats' }, [
      el('span', {}, ['会话 ', el('b', { text: String(sum.sessions) })]),
      el('span', {}, ['产物 ', el('b', { text: String(sum.totalFiles) })]),
      el('span', {}, ['现存 ', el('b', { text: String(sum.existingFiles) })]),
      sum.missingFiles ? el('span', {}, ['已删 ', el('b', { text: String(sum.missingFiles) })]) : null,
      el('span', { text: `AGY ${sum.byAgent?.agy || 0} · Claude ${sum.byAgent?.claude || 0} · Codex ${sum.byAgent?.codex || 0} · DSH ${sum.byAgent?.dsh || 0}` }),
    ])
    const legend = el('div', { class: 'ev-legend' }, CAT_META.map(c => {
      const n = sum.byCategory?.[c.key] || 0
      return el('span', {
        class: 'ev-legend-item' + (catFilter === c.key ? ' on' : ''),
        onclick: () => { catFilter = catFilter === c.key ? 'all' : c.key; render() },
      }, [
        el('span', { class: `ev-dot ${c.cls}` }),
        el('span', { text: `${c.label} ${n}` }),
      ])
    }))
    return el('div', { class: 'ev-overview' }, [
      el('div', { class: 'ev-overview-top' }, [stats, legend]),
      makeStackedBar(sum.byCategory, sum.totalFiles),
    ])
  }

  function matchCommonFile(f) {
    if (onlyExisting && !f.exists) return false
    if (catFilter !== 'all' && f.category !== catFilter) return false
    if (agentFilter !== 'all') {
      const agents = f.agents || []
      if (!agents.includes(agentFilter)) return false
    }
    if (query) {
      const q = query.toLowerCase()
      const hay = `${f.name} ${f.path} ${f.category}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }

  function buildFileRow(f, extraOpLabel) {
    const { el, Icons, bytes } = host
    const isAct = previewFile && previewFile.path === f.path
    return el('div', {
      class: 'af-row' + (isAct ? ' active' : '') + (f.exists ? '' : ' missing'),
      onclick: () => { void selectPreview(f); renderMainBodyOnly() },
    }, [
      Icons.fileIcon(f.name, false, 18),
      el('div', { class: 'af-row-main' }, [
        el('div', { class: 'af-row-top' }, [
          el('span', { class: 'af-row-name', text: f.name, title: f.path }),
          el('span', { class: 'ev-badge', text: CAT_LABEL[f.category] || f.category }),
          extraOpLabel ? el('span', { class: 'ev-badge', text: extraOpLabel }) : null,
          !f.exists ? el('span', { class: 'ev-badge warn', text: '已删' }) : null,
          f.sessionCount > 1 ? el('span', { class: 'ev-badge prot', text: `${f.sessionCount}会话` }) : null,
        ]),
        el('div', { class: 'af-row-sub', text: `${f.dir}${f.size ? ' · ' + bytes(f.size) : ''}`, title: f.path }),
      ]),
      el('div', { class: 'af-row-ops' }, [
        f.exists ? el('button', {
          type: 'button', class: 'ev-mini-btn', title: '在文件浏览区打开',
          onclick: ev => { ev.stopPropagation(); host.openInFiles(f.path) },
        }, [Icons.uiIcon('folderJump', 11)]) : null,
        f.exists ? el('button', {
          type: 'button', class: 'ev-mini-btn', title: '加入左侧暂存栏',
          onclick: ev => { ev.stopPropagation(); host.addToStash([f.path]) },
        }, [Icons.uiIcon('plus', 11)]) : null,
      ]),
    ])
  }

  function renderSessionsSubview(container) {
    const { el, when } = host
    if (!scanData) {
      container.append(el('div', { class: 'ev-empty', text: loading ? '正在扫描四家 Agent 本地会话记录…' : '暂无会话数据' }))
      return
    }
    const sessions = (scanData.sessions || []).filter(s => {
      if (agentFilter !== 'all' && s.agent !== agentFilter) return false
      if (query) {
        const q = query.toLowerCase()
        const inTitle = `${s.title} ${s.cwd} ${s.agentLabel}`.toLowerCase().includes(q)
        const inFile = (s.files || []).some(f => `${f.name} ${f.path}`.toLowerCase().includes(q))
        if (!inTitle && !inFile) return false
      }
      return true
    })
    if (sessions.length === 0) {
      container.append(el('div', { class: 'ev-empty', text: '当前筛选条件下没有匹配的 Agent 会话' }))
      return
    }
    if (!sessions.some(s => s.id === selectedSessionId)) selectedSessionId = sessions[0].id
    const current = sessions.find(s => s.id === selectedSessionId) || sessions[0]

    const leftList = el('div', { class: 'agent-list-box' }, sessions.map(s =>
      el('button', {
        type: 'button',
        class: 'sess-item' + (s.id === current.id ? ' active' : ''),
        onclick: () => { selectedSessionId = s.id; renderMainBodyOnly() },
      }, [
        el('div', { class: 'sess-item-top' }, [
          el('span', { class: `ev-badge ${s.agent}`, text: AGENT_LABEL[s.agent] || s.agent }),
          el('span', { class: 'ev-badge', text: `${s.existingCount}/${s.fileCount} 文件` }),
        ]),
        el('div', { class: 'sess-item-title', text: s.title, title: s.title }),
        el('div', { class: 'sess-item-meta' }, [
          el('span', { text: when(s.updatedAt) }),
          s.cwd ? el('span', { text: s.cwd.split(/[\\/]/).filter(Boolean).slice(-1)[0] || s.cwd, title: s.cwd }) : null,
        ]),
      ])
    ))

    const files = (current.files || []).filter(f => {
      if (onlyExisting && !f.exists) return false
      if (catFilter !== 'all' && f.category !== catFilter) return false
      if (query) {
        const q = query.toLowerCase()
        if (!`${f.name} ${f.path}`.toLowerCase().includes(q) && !current.title.toLowerCase().includes(q)) return false
      }
      return true
    })

    const rightList = el('div', { class: 'agent-list-box' }, [
      el('div', { class: 'sess-item-meta', style: 'padding:4px 6px;border-bottom:1px solid var(--dock-line)' }, [
        el('strong', { text: current.title, style: 'color:var(--dock-text);font-size:11.5px;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }),
        el('span', { text: `${files.length} 项` }),
      ]),
      ...(files.length
        ? files.map(f => buildFileRow({ ...f, sessions: [{ id: current.id, agent: current.agent, title: current.title, op: f.op }] }, OP_LABEL[f.op]))
        : [el('div', { class: 'ev-empty', text: '该会话在当前分类筛选下无文件' })]),
    ])

    container.append(el('div', { class: 'agent-sess-grid' }, [leftList, rightList]))
  }

  function renderFilesSubview(container) {
    const { el } = host
    if (!scanData) {
      container.append(el('div', { class: 'ev-empty', text: loading ? '正在加载…' : '暂无产物文件' }))
      return
    }
    const list = (scanData.files || []).filter(matchCommonFile)
    const box = el('div', { class: 'agent-list-box', style: 'flex:1 1 auto' },
      list.length
        ? list.map(f => buildFileRow(f, f.ops?.map(o => OP_LABEL[o] || o).join('/')))
        : [el('div', { class: 'ev-empty', text: '当前筛选条件下没有匹配的文件' })]
    )
    container.append(box)
  }

  function renderJsonSubview(container) {
    const { el, Icons, bytes, when } = host
    const sum = jsonData?.summary || { tempCount: 0, tempBytes: 0, archivedCount: 0, archivedBytes: 0, protectedCount: 0 }

    const topCtrl = el('div', { class: 'ev-bar' }, [
      el('div', { class: 'ev-pills' }, [
        el('button', { type: 'button', class: 'ev-pill' + (jsonBucketFilter === 'all' ? ' on' : ''), text: `全部可清 (${sum.tempCount + sum.archivedCount})`, onclick: () => { jsonBucketFilter = 'all'; renderMainBodyOnly() } }),
        el('button', { type: 'button', class: 'ev-pill' + (jsonBucketFilter === 'temp' ? ' on' : ''), text: `临时 JSON (${sum.tempCount} · ${bytes(sum.tempBytes)})`, onclick: () => { jsonBucketFilter = 'temp'; renderMainBodyOnly() } }),
        el('button', { type: 'button', class: 'ev-pill' + (jsonBucketFilter === 'archived' ? ' on' : ''), text: `已归档缓存 (${sum.archivedCount} · ${bytes(sum.archivedBytes)})`, onclick: () => { jsonBucketFilter = 'archived'; renderMainBodyOnly() } }),
        el('button', { type: 'button', class: 'ev-pill' + (jsonBucketFilter === 'protected' ? ' on' : ''), text: `已保护 (${sum.protectedCount})`, onclick: () => { jsonBucketFilter = 'protected'; renderMainBodyOnly() } }),
      ]),
      el('label', { class: 'sess-item-meta', style: 'margin-left:auto' }, [
        el('span', { text: '归档阈值' }),
        el('select', {
          class: 'ev-select',
          onchange: ev => { archiveDays = Number(ev.target.value) || 7; void loadJsonCleanup(false) },
        }, [3, 7, 14, 30].map(d => el('option', { value: String(d), text: `${d} 天前`, selected: d === archiveDays }))),
      ]),
    ])

    const allItems = jsonData?.items || []
    const visible = allItems.filter(it => {
      if (jsonBucketFilter === 'all') return it.bucket !== 'protected'
      return it.bucket === jsonBucketFilter
    })

    const listBox = el('div', { class: 'agent-list-box', style: 'flex:1 1 auto' },
      !jsonData
        ? [el('div', { class: 'ev-empty', text: loading ? '正在扫描临时 JSON 与已归档会话缓存…' : '暂无扫描结果' })]
        : (visible.length === 0
            ? [el('div', { class: 'ev-empty', text: '该分类下没有待清理的 JSON 文件（已自动保护核心工程配置与活跃会话）' })]
            : visible.map(it => {
                const checked = jsonSelected.has(it.path)
                const isAct = previewFile && previewFile.path === it.path
                const badgeCls = it.bucket === 'temp' ? 'ok' : it.bucket === 'archived' ? 'db' : 'prot'
                const badgeTxt = it.bucket === 'temp' ? '临时 JSON' : it.bucket === 'archived' ? '归档缓存' : '受保护'
                return el('div', {
                  class: 'af-row' + (isAct ? ' active' : ''),
                  onclick: () => { void selectPreview({ path: it.path, name: it.name, exists: true, size: it.size, mtime: it.mtime }); renderMainBodyOnly() },
                }, [
                  it.protected
                    ? el('span', { class: 'ev-badge prot', title: it.reason }, [Icons.uiIcon('shield', 11)])
                    : el('input', {
                        type: 'checkbox', class: 'af-check', checked,
                        onclick: ev => ev.stopPropagation(),
                        onchange: ev => {
                          if (ev.target.checked) jsonSelected.add(it.path)
                          else jsonSelected.delete(it.path)
                          jsonConfirm = false
                          renderMainBodyOnly()
                        },
                      }),
                  el('div', { class: 'af-row-main' }, [
                    el('div', { class: 'af-row-top' }, [
                      el('span', { class: 'af-row-name', text: it.name, title: it.path }),
                      el('span', { class: `ev-badge ${badgeCls}`, text: badgeTxt }),
                      el('span', { class: 'ev-badge', text: bytes(it.size) }),
                    ]),
                    el('div', { class: 'af-row-sub', text: `${it.reason} · ${when(it.mtime)} · ${it.dir}`, title: it.path }),
                  ]),
                ])
              }))
    )

    // 底部清理动作条
    const selItems = allItems.filter(it => !it.protected && jsonSelected.has(it.path))
    const selBytes = selItems.reduce((s, x) => s + x.size, 0)
    const foot = el('div', { class: 'ev-foot-bar' }, [
      el('div', { class: 'ev-pills' }, [
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '全选临时',
          onclick: () => {
            for (const it of allItems) if (it.bucket === 'temp' && !it.protected) jsonSelected.add(it.path)
            jsonConfirm = false
            renderMainBodyOnly()
          },
        }),
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '全选归档缓存',
          onclick: () => {
            for (const it of allItems) if (it.bucket === 'archived' && !it.protected) jsonSelected.add(it.path)
            jsonConfirm = false
            renderMainBodyOnly()
          },
        }),
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '清空勾选',
          onclick: () => { jsonSelected.clear(); jsonConfirm = false; renderMainBodyOnly() },
        }),
        el('span', { class: 'sess-item-meta', text: `已选 ${selItems.length} 项 · ${bytes(selBytes)}` }),
      ]),
      jsonConfirm
        ? el('div', { class: 'port-proc-actions' }, [
            el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { jsonConfirm = false; renderMainBodyOnly() } }),
            el('button', {
              type: 'button', class: 'ev-mini-btn primary', text: `确认移入回收站 (${selItems.length})`,
              onclick: async () => {
                try {
                  const res = await host.call('agents.jsonRecycle', { paths: selItems.map(x => x.path) })
                  host.ok(`已移入回收站 ${res.recycled} 个文件，释放 ${bytes(res.freedBytes)}`)
                  jsonConfirm = false
                  await loadJsonCleanup(true)
                  await loadScan(true)
                } catch (e) {
                  host.bad(e?.message || String(e))
                }
              },
            }),
          ])
        : el('button', {
            type: 'button', class: 'ev-mini-btn danger', disabled: selItems.length === 0,
            onclick: () => { jsonConfirm = true; renderMainBodyOnly() },
          }, [Icons.uiIcon('broom', 12), el('span', { text: '移入回收站（可撤回）' })]),
    ])

    container.append(topCtrl, listBox, foot)
  }

  function renderScriptsSubview(container) {
    const { el, Icons, bytes } = host
    const sd = scriptsData
    const items = (sd?.items || []).filter(it => {
      if (scriptLang !== 'all' && it.lang !== scriptLang) return false
      if (!scriptIncludeDraft && it.quality !== 'useful') return false
      if (scriptOnlyArchived && !it.archived) return false
      if (scriptQuery) {
        const q = scriptQuery.toLowerCase()
        const hay = `${it.name} ${it.summary} ${it.path} ${it.sessionTitle} ${(it.tags || []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    // 顶部主脚本库配置 + 多 Harness 同步卡片
    const dirInput = el('input', {
      type: 'text', class: 'lib-dir-input', value: libDirDraft || sd?.libraryDir || '',
      placeholder: '例如 F:\\AgentScripts',
      onchange: ev => { libDirDraft = ev.target.value.trim() },
    })

    const harnessNodes = (sd?.harnesses || []).map(h => {
      const isChecked = selectedHarnesses.has(h.id)
      return el('label', {
        class: 'lib-h-item' + (h.registered ? ' synced' : ''),
        title: `${h.skillFile}${h.registered ? '（已同步注册）' : ''}`,
      }, [
        el('input', {
          type: 'checkbox', checked: isChecked,
          onchange: ev => {
            if (ev.target.checked) selectedHarnesses.add(h.id)
            else selectedHarnesses.delete(h.id)
          },
        }),
        el('span', { text: h.label }),
        h.registered ? el('span', { class: 'ev-badge ok', text: '已同步' }) : null,
      ])
    })

    const libCard = el('div', { class: 'lib-card' }, [
      el('div', { class: 'lib-row' }, [
        el('span', { class: 'sess-item-meta', text: '主脚本库' }),
        dirInput,
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '选目录',
          onclick: async () => {
            const picked = await host.pickFolderDialog(libDirDraft || sd?.libraryDir || 'F:\\', '选择主脚本库目录')
            if (picked) {
              libDirDraft = picked
              await host.call('agents.scriptMeta', { libraryDir: picked })
              await loadScripts(true)
              host.ok(`主脚本库目录已设为 ${picked}`)
            }
          },
        }),
        sd?.libraryExists ? el('button', {
          type: 'button', class: 'ev-mini-btn', title: '在文件浏览区打开主脚本库目录',
          onclick: () => host.openInFiles(sd.libraryDir),
        }, [Icons.uiIcon('folderJump', 11), el('span', { text: '打开库' })]) : null,
        el('button', {
          type: 'button', class: 'ev-mini-btn', title: '复制可直接粘贴给 Prismux / AGENTS.md 的脚本库引用说明',
          onclick: () => host.copyText(sd?.agentPromptSnippet || '', '已复制 Agent 引用提示词'),
        }, [Icons.uiIcon('copy', 11), el('span', { text: '复制引用词' })]),
      ]),
      el('div', { class: 'lib-harnesses' }, [
        el('span', { class: 'sess-item-meta', text: '暴露为 Skill 给：' }),
        ...harnessNodes,
      ]),
    ])

    // 筛选工具条
    const filterBar = el('div', { class: 'ev-bar' }, [
      el('div', { class: 'ev-search', style: 'max-width:210px' }, [
        el('span', { class: 'ev-search-ico' }, [Icons.uiIcon('search', 12)]),
        el('input', {
          type: 'search', value: scriptQuery, placeholder: '搜索脚本名/用途…',
          oninput: ev => { scriptQuery = ev.target.value; renderMainBodyOnly() },
        }),
      ]),
      el('div', { class: 'ev-pills' }, LANG_META.map(l => el('button', {
        type: 'button', class: 'ev-pill' + (scriptLang === l.key ? ' on' : ''),
        text: l.label,
        onclick: () => { scriptLang = l.key; renderMainBodyOnly() },
      }))),
      el('button', {
        type: 'button', class: 'ev-pill' + (scriptIncludeDraft ? ' on' : ''),
        text: scriptIncludeDraft ? '含草稿' : '仅有用',
        onclick: () => { scriptIncludeDraft = !scriptIncludeDraft; renderMainBodyOnly() },
      }),
      el('button', {
        type: 'button', class: 'ev-pill' + (scriptOnlyArchived ? ' on' : ''),
        text: `已归档 (${sd?.archivedCount || 0})`,
        onclick: () => { scriptOnlyArchived = !scriptOnlyArchived; renderMainBodyOnly() },
      }),
    ])

    const listBox = el('div', { class: 'agent-list-box', style: 'flex:1 1 auto' },
      !sd
        ? [el('div', { class: 'ev-empty', text: loading ? '正在汇总四家 Agent 脚本并提取用途摘要…' : '暂无脚本数据' })]
        : (items.length === 0
            ? [el('div', { class: 'ev-empty', text: '当前筛选条件下没有匹配的脚本' })]
            : items.map(it => {
                const checked = scriptSelected.has(it.path)
                const isAct = previewFile && previewFile.path === it.path
                const isEditing = editingNotePath === it.path
                return el('div', {
                  class: 'af-row' + (isAct ? ' active' : ''),
                  onclick: () => { void selectPreview(it); renderMainBodyOnly() },
                }, [
                  el('input', {
                    type: 'checkbox', class: 'af-check', checked,
                    onclick: ev => ev.stopPropagation(),
                    onchange: ev => {
                      if (ev.target.checked) scriptSelected.add(it.path)
                      else scriptSelected.delete(it.path)
                      renderMainBodyOnly()
                    },
                  }),
                  el('button', {
                    type: 'button', class: 'port-chip-btn', title: it.starred ? '取消星标' : '标为有用脚本',
                    onclick: async ev => {
                      ev.stopPropagation()
                      await host.call('agents.scriptMeta', { path: it.path, starred: !it.starred })
                      await loadScripts(true)
                    },
                  }, [Icons.uiIcon(it.starred ? 'starFill' : 'star', 13)]),
                  el('div', { class: 'af-row-main' }, [
                    el('div', { class: 'af-row-top' }, [
                      el('span', { class: 'af-row-name', text: it.name, title: it.path }),
                      el('span', { class: 'ev-badge dev', text: it.lang }),
                      it.archived ? el('span', { class: 'ev-badge ok', text: '已归档' }) : null,
                      it.argsHint?.length ? el('span', { class: 'ev-badge', text: it.argsHint.slice(0, 3).join(' ') }) : null,
                    ]),
                    isEditing
                      ? el('div', { class: 'lib-row', onclick: ev => ev.stopPropagation() }, [
                          el('input', {
                            type: 'text', class: 'ev-note-input', value: editingNoteVal, placeholder: '输入一句脚本用途（会写入 SKILL.md 供 Agent 识别）',
                            oninput: ev => { editingNoteVal = ev.target.value },
                            onkeydown: async ev => {
                              if (ev.key === 'Enter') {
                                await host.call('agents.scriptMeta', { path: it.path, note: editingNoteVal, starred: true })
                                editingNotePath = ''
                                await loadScripts(true)
                              } else if (ev.key === 'Escape') {
                                editingNotePath = ''
                                renderMainBodyOnly()
                              }
                            },
                          }),
                          el('button', {
                            type: 'button', class: 'ev-mini-btn primary', text: '保存',
                            onclick: async () => {
                              await host.call('agents.scriptMeta', { path: it.path, note: editingNoteVal, starred: true })
                              editingNotePath = ''
                              await loadScripts(true)
                            },
                          }),
                        ])
                      : el('div', {
                          class: 'af-row-sub',
                          text: `${it.summary || '（暂无用途注释，点右侧「备注」可写一句说明给 Agent 看）'} · ${bytes(it.size)}`,
                          title: it.path,
                        }),
                  ]),
                  el('div', { class: 'af-row-ops' }, [
                    el('button', {
                      type: 'button', class: 'ev-mini-btn', text: '备注',
                      onclick: ev => {
                        ev.stopPropagation()
                        editingNotePath = isEditing ? '' : it.path
                        editingNoteVal = it.summary || ''
                        renderMainBodyOnly()
                      },
                    }),
                    it.archived && it.archivedId ? el('button', {
                      type: 'button', class: 'ev-mini-btn danger', text: '移出库', title: '仅从脚本汇总库移出（不删原文件）',
                      onclick: async ev => {
                        ev.stopPropagation()
                        try {
                          await host.call('agents.scriptRemoveArchived', { id: it.archivedId })
                          host.ok(`已从脚本库移出 ${it.name}`)
                          await loadScripts(true)
                        } catch (e) { host.bad(e?.message || String(e)) }
                      },
                    }) : null,
                  ]),
                ])
              }))
    )

    const chosenEntries = (sd?.items || []).filter(x => scriptSelected.has(x.path))
    const foot = el('div', { class: 'ev-foot-bar' }, [
      el('div', { class: 'ev-pills' }, [
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '全选当前',
          onclick: () => { for (const it of items) scriptSelected.add(it.path); renderMainBodyOnly() },
        }),
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '清空',
          onclick: () => { scriptSelected.clear(); renderMainBodyOnly() },
        }),
        el('span', { class: 'sess-item-meta', text: `已选 ${chosenEntries.length} 个脚本` }),
      ]),
      el('div', { class: 'port-proc-actions' }, [
        el('button', {
          type: 'button', class: 'ev-mini-btn', text: '仅同步 Skill 给 Agent',
          title: '按上方勾选的 Harness 更新 SKILL.md 注册状态',
          onclick: async () => {
            try {
              const res = await host.call('agents.scriptsArchive', {
                syncOnly: true,
                libraryDir: libDirDraft || sd?.libraryDir,
                harnesses: [...selectedHarnesses],
                entries: [],
              })
              host.ok(`已同步技能索引到 ${res.synced.length} 个 Harness（共 ${res.totalArchived} 个脚本）`)
              await loadScripts(true)
            } catch (e) { host.bad(e?.message || String(e)) }
          },
        }),
        el('button', {
          type: 'button', class: 'ev-mini-btn primary', disabled: chosenEntries.length === 0,
          onclick: async () => {
            try {
              const res = await host.call('agents.scriptsArchive', {
                libraryDir: libDirDraft || sd?.libraryDir,
                harnesses: [...selectedHarnesses],
                entries: chosenEntries.map(x => ({
                  path: x.path,
                  name: x.name,
                  summary: x.summary,
                  tags: x.tags,
                  sourceAgent: x.agents?.[0] || '',
                  sourceSession: x.sessionTitle || '',
                })),
              })
              scriptSelected.clear()
              host.ok(`已归档 ${res.archivedCount} 个脚本至 ${res.libraryDir}，并同步给 ${res.synced.length} 个 Agent Harness`)
              await loadScripts(true)
            } catch (e) { host.bad(e?.message || String(e)) }
          },
        }, [Icons.uiIcon('archive', 12), el('span', { text: '归档并同步给 Agent' })]),
      ]),
    ])

    container.append(libCard, filterBar, listBox, foot)
  }

  function renderMainBodyOnly() {
    const mainBody = document.getElementById('agent-main-body')
    if (!mainBody || !host) return
    host.clear(mainBody)
    if (subview === 'sessions') renderSessionsSubview(mainBody)
    else if (subview === 'files') renderFilesSubview(mainBody)
    else if (subview === 'json') renderJsonSubview(mainBody)
    else renderScriptsSubview(mainBody)
    renderPreviewPane()
  }

  function switchSubview(next, persist = true) {
    subview = next
    if (persist) host?.saveUiState?.({ agentSubview: next })
    render()
    if (next === 'json' && !jsonData) void loadJsonCleanup(false)
    else if (next === 'scripts' && !scriptsData) void loadScripts(false)
    else if (!scanData) void loadScan(false)
  }

  function render() {
    if (!root || !host) return
    const { el, clear, Icons } = host
    clear(root)

    // 顶部子视图导航 + 通用搜索/来源过滤
    const topBar = el('div', { class: 'ev-bar' }, [
      el('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Agent 产物子视图' }, [
        el('button', { type: 'button', 'aria-pressed': String(subview === 'sessions'), text: '按会话', onclick: () => switchSubview('sessions') }),
        el('button', { type: 'button', 'aria-pressed': String(subview === 'files'), text: '分类聚合', onclick: () => switchSubview('files') }),
        el('button', { type: 'button', 'aria-pressed': String(subview === 'json'), text: 'JSON 清理', onclick: () => switchSubview('json') }),
        el('button', { type: 'button', 'aria-pressed': String(subview === 'scripts'), text: '脚本汇总库', onclick: () => switchSubview('scripts') }),
      ]),
      (subview === 'sessions' || subview === 'files') ? el('div', { class: 'ev-search', style: 'max-width:210px' }, [
        el('span', { class: 'ev-search-ico' }, [Icons.uiIcon('search', 12)]),
        el('input', {
          type: 'search', value: query, placeholder: '搜索会话标题/文件名…',
          oninput: ev => { query = ev.target.value; renderMainBodyOnly() },
        }),
      ]) : null,
      (subview === 'sessions' || subview === 'files') ? el('div', { class: 'ev-pills' }, [
        ['all', '全部'], ['agy', 'AGY'], ['claude', 'Claude'], ['codex', 'Codex'], ['dsh', 'DSH'],
      ].map(([k, lbl]) => el('button', {
        type: 'button', class: 'ev-pill' + (agentFilter === k ? ' on' : ''), text: lbl,
        onclick: () => { agentFilter = k; renderMainBodyOnly() },
      }))) : null,
      (subview === 'sessions' || subview === 'files') ? el('button', {
        type: 'button', class: 'ev-pill' + (onlyExisting ? ' on' : ''), text: onlyExisting ? '仅现存' : '含已删',
        onclick: () => { onlyExisting = !onlyExisting; renderMainBodyOnly() },
      }) : null,
      el('button', {
        type: 'button', class: 'compact', style: 'margin-left:auto', disabled: loading,
        onclick: () => {
          if (subview === 'json') void loadJsonCleanup(false)
          else if (subview === 'scripts') void loadScripts(false)
          else void loadScan(false)
        },
      }, [Icons.uiIcon('refresh', 13), el('span', { text: loading ? '扫描中…' : '刷新' })]),
    ])

    const mainBody = el('div', { id: 'agent-main-body', class: 'agent-main' })
    const previewPane = el('aside', { id: 'agent-preview-pane', class: 'agent-preview', 'aria-label': '快速预览' })
    const split = el('div', { class: 'agent-split' }, [mainBody, previewPane])

    root.append(topBar, renderOverview(), split)
    renderMainBodyOnly()
  }

  window.FmAgentUI = Object.freeze({
    init(container, hostApi) {
      root = container
      host = hostApi
    },
    setInitialSubview(v) {
      if (['sessions', 'files', 'json', 'scripts'].includes(v)) subview = v
    },
    activate() {
      active = true
      if (subview === 'json' && !jsonData) void loadJsonCleanup(false)
      else if (subview === 'scripts' && !scriptsData) void loadScripts(false)
      else if (!scanData) void loadScan(false)
      else render()
    },
    deactivate() {
      active = false
    },
    switchSubview,
    refresh: () => loadScan(false),
  })
})()
