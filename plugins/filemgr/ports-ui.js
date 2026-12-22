// GitHub 抽屉（本机 GitHub 桌面端软件管理：运行状态、无 API 限流 Release 检查、版本对比与独立启停）。
// 严格遵守 CSP：零 innerHTML、零外链。
(() => {
  'use strict'

  const SVG_NS = 'http://www.w3.org/2000/svg'

  let host = null
  let root = null
  let active = false
  // 当左侧暂存栏未收起时，使用简略显示模式（只显示项目名、GitHub 仓库、启动与关闭）
  let compactMode = true
  let autoRefresh = false
  let timer = null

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
  let formAdvanced = false
  let formError = ''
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

  // ================================================================ GitHub 桌面软件视图逻辑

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
    formError = ''
    formAdvanced = false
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
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
    if (formSaving) return
    formError = ''
    const trimmedExe = String(formDraft.exePath || '').trim()
    const trimmedDir = String(formDraft.dirPath || '').trim()
    const trimmedRepo = String(formDraft.repo || '').trim()
    if (!trimmedExe && !trimmedDir && !trimmedRepo) {
      formError = '请指定可执行文件 (.exe) 或其所在目录'
      render()
      return
    }
    formSaving = true
    render()
    try {
      const res = await host.call('ghApps.save', { ...formDraft })
      appsData = res
      const savedId = res.savedId
      formOpen = false
      formError = ''
      formDraft = emptyDraft()
      host.ok('已保存软件配置')
      render()
      // 保存后如果填了仓库且尚无检查记录，自动帮用户查一次最新版本
      const saved = (appsData.apps || []).find(a => a.id === savedId)
      if (saved && saved.repo && !saved.lastCheck) {
        void checkOneApp(saved, true)
      }
    } catch (e) {
      formError = e?.message || String(e)
      host.bad(formError)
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
    const onEnterSave = ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        void submitForm()
      }
    }
    const field = (label, inputNode) => el('label', { class: 'gh-field' }, [
      el('span', { class: 'gh-field-lbl', text: label }),
      inputNode,
    ])

    const nameIn = el('input', {
      type: 'text', class: 'gh-input', value: formDraft.name, placeholder: '软件名称（留空自动根据 .exe 命名）',
      oninput: ev => { formDraft.name = ev.target.value; formError = '' },
      onkeydown: onEnterSave,
    })
    const exeIn = el('input', {
      type: 'text', class: 'gh-input mono', value: formDraft.exePath, placeholder: '指定 .exe 完整路径或所在目录，如 F:\\ZeQi\\ZeQi.exe',
      oninput: ev => { formDraft.exePath = ev.target.value; formError = '' },
      onkeydown: onEnterSave,
    })

    const exeRow = el('div', { class: 'gh-input-row' }, [
      exeIn,
      host.pickFileDialog ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '弹出系统文件选择器挑选 .exe',
        onclick: async () => {
          const picked = await host.pickFileDialog('选择桌面端软件可执行文件 (.exe)')
          if (picked) {
            formDraft.exePath = picked
            const i = Math.max(picked.lastIndexOf('\\'), picked.lastIndexOf('/'))
            if (i > 0) formDraft.dirPath = picked.slice(0, i)
            if (!formDraft.name) {
              const base = i >= 0 ? picked.slice(i + 1) : picked
              formDraft.name = base.replace(/\.(exe|lnk)$/i, '')
            }
            formError = ''
            render()
          }
        },
      }, [Icons.uiIcon('folderOpen', 11), el('span', { text: '选 .exe' })]) : null,
      host.pickFolderDialog ? el('button', {
        type: 'button', class: 'ev-mini-btn', title: '选择软件目录（保存时自动识别目录内主 .exe）',
        onclick: async () => {
          const picked = await host.pickFolderDialog(formDraft.dirPath || formDraft.exePath || '', '选择软件所在目录')
          if (picked) {
            formDraft.exePath = picked
            formDraft.dirPath = picked
            if (!formDraft.name) {
              const trimmed = picked.replace(/[\\/]+$/, '')
              const i = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
              if (i >= 0) formDraft.name = trimmed.slice(i + 1)
            }
            formError = ''
            render()
          }
        },
      }, [Icons.uiIcon('folderJump', 11), el('span', { text: '选目录' })]) : null,
    ])

    let advSection = null
    if (formAdvanced) {
      const repoIn = el('input', {
        type: 'text', class: 'gh-input mono', value: formDraft.repo, placeholder: '可选：owner/repo 或 GitHub 链接（用于查更新）',
        oninput: ev => { formDraft.repo = ev.target.value; formError = '' },
        onkeydown: onEnterSave,
      })
      const dirIn = el('input', {
        type: 'text', class: 'gh-input mono', value: formDraft.dirPath, placeholder: '可选：留空自动取 .exe 所在目录',
        oninput: ev => { formDraft.dirPath = ev.target.value; formError = '' },
        onkeydown: onEnterSave,
      })
      const argsIn = el('input', {
        type: 'text', class: 'gh-input mono', value: formDraft.args, placeholder: '可选启动参数，例如 --minimized',
        oninput: ev => { formDraft.args = ev.target.value },
        onkeydown: onEnterSave,
      })
      const verIn = el('input', {
        type: 'text', class: 'gh-input mono', value: formDraft.localVersionOverride, placeholder: '留空自动读取 .exe 版本号',
        oninput: ev => { formDraft.localVersionOverride = ev.target.value },
        onkeydown: onEnterSave,
      })
      const tagPrefixIn = el('input', {
        type: 'text', class: 'gh-input mono', value: formDraft.tagPrefix, placeholder: '多组件仓库按前缀过滤 Tag，如 timbre-',
        oninput: ev => { formDraft.tagPrefix = ev.target.value },
        onkeydown: onEnterSave,
      })
      const preCb = el('input', {
        type: 'checkbox', checked: formDraft.includePrerelease,
        onchange: ev => { formDraft.includePrerelease = !!ev.target.checked },
      })
      advSection = el('div', { class: 'gh-adv-box' }, [
        el('div', { class: 'gh-form-grid' }, [
          field('GitHub 仓库（可选，填了才检查新版本）', repoIn),
          field('软件目录（可选）', dirIn),
          field('启动参数（可选）', argsIn),
          field('本地版本覆盖（可选）', verIn),
          field('Release Tag 前缀过滤（可选）', tagPrefixIn),
        ]),
        el('label', { class: 'gh-check-lbl' }, [preCb, el('span', { text: '包含预发布版 (Pre-release / RC / Beta)' })]),
      ])
    }

    // 注意：Atoll 宿主沙箱 iframe 仅开放 allow-scripts（未开 allow-forms），
    // <form> + <button type="submit"> 会被浏览器静默拦截导致点击「保存」无反应，
    // 因此这里使用 div 容器 + type="button" onclick 显式触发保存。
    return el('div', { class: 'gh-form-card', role: 'region', 'aria-label': isEdit ? '编辑软件配置' : '添加桌面端软件' }, [
      el('div', { class: 'gh-form-head' }, [
        el('strong', { text: isEdit ? `编辑软件：${formDraft.name || formDraft.id}` : '添加软件（只需填写名称与 EXE 路径/目录）' }),
        el('button', { type: 'button', class: 'ev-mini-btn', onclick: () => { formOpen = false; formError = ''; render() } }, [Icons.uiIcon('close', 11)]),
      ]),
      el('div', { class: 'gh-form-grid' }, [
        field('软件名称', nameIn),
        field('EXE 文件或所在目录', exeRow),
      ]),
      advSection,
      formError ? el('div', { class: 'gh-form-err', role: 'alert', text: formError }) : null,
      el('div', { class: 'gh-form-foot' }, [
        el('button', {
          type: 'button', class: 'ev-mini-btn',
          text: formAdvanced ? '收起高级选项 ▴' : '高级选项（GitHub 仓库 / 参数 / 版本）▾',
          onclick: () => { formAdvanced = !formAdvanced; render() },
        }),
        el('div', { class: 'port-proc-actions' }, [
          el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { formOpen = false; formError = ''; render() } }),
          el('button', {
            type: 'button', class: 'ev-mini-btn primary', disabled: formSaving,
            text: formSaving ? '保存中…' : '保存',
            onclick: () => void submitForm(),
          }),
        ]),
      ]),
    ])
  }

  // 暂存栏未收起时的简略卡片：只显示项目名、GitHub 仓库、启动和关闭
  function renderCompactAppCard(app) {
    const { el, Icons } = host
    const isClosing = closingIds.has(app.id)
    const isConfirmClose = confirmCloseId === app.id

    const info = el('div', { class: 'gh-compact-info' }, [
      el('div', { class: 'gh-compact-title' }, [
        el('span', { class: 'gh-run-dot ' + (app.running ? 'on' : 'off'), title: app.running ? '运行中' : '未运行' }),
        el('span', { class: 'port-proc-name', text: app.name, title: app.name }),
      ]),
      app.repo
        ? el('button', {
            type: 'button', class: 'gh-repo-link gh-compact-repo',
            title: `打开 GitHub 仓库：https://github.com/${app.repo}`,
            onclick: () => void doOpenWebUrl(app.repoUrl),
          }, [Icons.uiIcon('github', 11), el('span', { text: app.repo })])
        : el('span', { class: 'gh-compact-norepo', text: '未绑定 GitHub 仓库' }),
    ])

    const actions = el('div', { class: 'gh-compact-actions' }, [
      el('button', {
        type: 'button',
        class: 'ev-mini-btn' + (!app.running && app.exeExists ? ' primary' : ''),
        disabled: !app.exeExists,
        title: !app.exeExists ? '可执行文件不存在' : (app.running ? `再次拉起 ${app.name}` : `启动 ${app.name}`),
        onclick: () => void doLaunchApp(app),
      }, [Icons.uiIcon('play', 11), el('span', { text: '启动' })]),
      app.protectedClose
        ? el('button', {
            type: 'button', class: 'ev-mini-btn', disabled: true,
            title: app.protectReason || '受保护进程，禁止直接关闭',
          }, [Icons.uiIcon('shield', 11), el('span', { text: '关闭' })])
        : el('button', {
            type: 'button',
            class: 'ev-mini-btn danger',
            disabled: !app.running || isClosing,
            title: !app.running ? `${app.name} 当前未运行` : `关闭 ${app.name}`,
            onclick: () => {
              confirmRemoveId = null
              confirmCloseId = isConfirmClose ? null : app.id
              render()
            },
          }, [Icons.uiIcon('stop', 11), el('span', { text: isClosing ? '关闭中…' : '关闭' })]),
    ])

    const confirmCloseBar = isConfirmClose ? el('div', { class: 'ev-confirm-bar' }, [
      el('span', { text: `确认关闭「${app.name}」？` }),
      el('div', { class: 'port-proc-actions' }, [
        el('button', { type: 'button', class: 'ev-mini-btn', text: '取消', onclick: () => { confirmCloseId = null; render() } }),
        el('button', { type: 'button', class: 'ev-mini-btn primary', text: '确认关闭', onclick: () => void doCloseApp(app) }),
      ]),
    ]) : null

    return el('div', { class: 'port-proc-card gh-app-card gh-compact-card' }, [
      el('div', { class: 'gh-compact-row' }, [info, actions]),
      confirmCloseBar,
    ])
  }

  function renderAppCard(app) {
    if (compactMode) return renderCompactAppCard(app)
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

    const listHost = el('div', { id: 'gh-apps-list-host', class: 'ports-scroll' + (compactMode ? ' gh-compact-list' : '') })
    if (compactMode) {
      const compactBar = el('div', { class: 'ev-bar gh-compact-bar' }, [
        el('div', { class: 'ev-search' }, [
          el('span', { class: 'ev-search-ico' }, [Icons.uiIcon('search', 13)]),
          searchInput,
        ]),
        el('span', { class: 'gh-compact-hint', text: '简略视图 · 收起暂存栏查看完整管理' }),
        el('button', {
          type: 'button', class: 'compact', disabled: appsLoading,
          title: '刷新运行状态',
          onclick: () => void refreshApps(false),
        }, [Icons.uiIcon('refresh', 13)]),
      ])
      root.append(compactBar, listHost)
    } else {
      root.append(toolbar, renderAppsOverview())
      if (formOpen) root.append(renderAppForm())
      root.append(listHost)
    }
    fillAppsList(listHost)
  }

  function render() {
    if (!root || !host) return
    const { clear } = host
    clear(root)
    renderAppsView()
  }

  function renderListOnly() {
    const listHost = document.getElementById('gh-apps-list-host')
    if (listHost) fillAppsList(listHost)
  }

  window.FmPortsUI = Object.freeze({
    init(container, hostApi) {
      root = container
      host = hostApi
      if (hostApi && typeof hostApi.isStashCollapsed === 'function') {
        compactMode = !hostApi.isStashCollapsed()
      }
    },
    setCompactMode(next) {
      const want = !!next
      if (compactMode === want) return
      compactMode = want
      if (active) render()
    },
    setInitialSubview() {
      // GitHub 抽屉仅保留桌面端软件管理视图
    },
    activate() {
      active = true
      if (host && typeof host.isStashCollapsed === 'function') {
        compactMode = !host.isStashCollapsed()
      }
      if (!appsData) void refreshApps(false)
      else render()
      if (autoRefresh && !timer) {
        timer = setInterval(() => {
          if (!active) return
          void refreshApps(true)
        }, 5000)
      }
    },
    deactivate() {
      active = false
      if (timer) { clearInterval(timer); timer = null }
    },
    refresh: () => refreshApps(false),
  })
})()
