// 文件预览插件页面。所有内容用 DOM API 渲染，不拼 HTML 字符串。
(() => {
  'use strict'
  if (window.__FM_SUBISLAND__) return

  const $ = id => document.getElementById(id)
  const bridge = () => window.Atoll || window.FishDock
  const Icons = window.FmIcons || {
    fileIcon: () => document.createTextNode(''),
    uiIcon: () => document.createTextNode(''),
    fileCategory: () => 'file',
    filterBucket: () => 'other',
    isPreviewableImage: () => false,
  }
  const hydrateUiIcons = (root = document) => {
    for (const slot of root.querySelectorAll('[data-ui-ico]')) {
      const name = slot.dataset.uiIco
      const size = Number(slot.dataset.uiSize) || 14
      slot.replaceChildren(Icons.uiIcon(name, size))
    }
    const brand = $('fm-brand-ico')
    if (brand && !brand.firstChild) brand.append(Icons.uiIcon('brand', 18))
  }
  const el = (tag, props = {}, children = []) => {
    const node = document.createElement(tag)
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue
      if (key === 'class') node.className = value
      else if (key === 'text') node.textContent = value
      else if (key === 'dataset') Object.assign(node.dataset, value)
      else if (key.startsWith('on')) node[key] = value
      else node.setAttribute(key, value === true ? '' : String(value))
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined || child === false) continue
      node.append(child instanceof Node ? child : document.createTextNode(String(child)))
    }
    return node
  }
  const clear = node => { while (node.firstChild) node.removeChild(node.firstChild); return node }
  const bytes = n => {
    if (!Number.isFinite(n) || n < 0) return ''
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`
    return `${(n / 1073741824).toFixed(2)} GB`
  }
  const when = ms => {
    if (!ms) return ''
    const d = new Date(ms)
    const pad = n => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const extOf = name => {
    const i = String(name).lastIndexOf('.')
    return i > 0 ? String(name).slice(i + 1).toLowerCase() : ''
  }

  const state = {
    roots: [], recent: [], layout: 'double', home: '',
    path: null, parent: null, entries: [],
    file: null, kind: '', busy: false,
    // 左栏宽度（px）。拖动分栏分隔条时改它，松手才上报给后端持久化。
    sideW: 240,
    // 常用文件夹
    favorites: [], pinned: [],
    // —— 文件暂存（filemgr 合并后新增）——
    items: [], groups: [], selected: new Set(), view: 'all', dragCache: new Map(), busy: false,
    // 外层暂存栏宽度（px），由 #fmsplit 拖动控制，持久化到 localStorage。
    stashW: 300,
    // 文件夹列表的排序与「隐藏文件」开关
    sortKey: 'name', sortDir: 1, showHidden: false,
    // 文件夹列表的多选集合（存绝对路径）。点击单行与框选都往这里写，
    // 它是临时状态，不进 prefs.json：换目录就清空。
    browseSel: new Set(),
    // 方向 A UI 状态：列表/网格视图、类型筛选、上下/左右分栏、暂存栏折叠、多目录标签页
    viewMode: 'list',
    filter: 'all',
    filterEntries: null,
    filterPath: '',
    filterTotal: 0,
    filterTrunc: false,
    filterLoading: false,
    splitMode: 'vertical',
    splitSideW: 380,
    stashCollapsed: false,
    tabs: [],
    activeTabId: 0,
    // 方案 A 全盘索引 + 4 项重建状态
    drives: [],
    activeDrive: '',
    wholeDisk: false,
    indexStatus: null,
    previewDir: null,
    wholeDiskTotal: 0,
    wholeDiskElapsed: 0,
  }
  let filterSeq = 0
  let browseRenderKey = ''
  const RECURSIVE_FILTERS = new Set(['image', 'doc', 'code', 'archive'])
  const FILTER_LABELS = { image: '图片', doc: '文档', code: '代码', archive: '压缩包', dir: '文件夹', all: '全部' }
  let tabSeq = 0
  const MAX_TABS = 8
  const SPLIT_W_MIN = 240, SPLIT_W_MAX = 680, SPLIT_W_DEFAULT = 380
  const clampSplitW = n => (!Number.isFinite(n) || n <= 0 ? SPLIT_W_DEFAULT : Math.round(Math.min(SPLIT_W_MAX, Math.max(SPLIT_W_MIN, n))))

  // 网格视图小图缩略图按需加载（LRU 缓存 + 限并发 + IntersectionObserver）
  const THUMB_MAX_BYTES = 300 * 1024
  const THUMB_CACHE_LIMIT = 80
  const thumbCache = new Map()
  const thumbQueue = []
  let thumbRunning = 0
  let thumbObserver = null

  function thumbMime(name) {
    const ext = extOf(name)
    return ({
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml',
    })[ext] || 'image/png'
  }

  function pumpThumbs() {
    while (thumbRunning < 3 && thumbQueue.length) {
      const job = thumbQueue.shift()
      if (!job.slot.isConnected) continue
      const cached = thumbCache.get(job.path)
      if (cached) {
        applyThumb(job.slot, cached, job.name)
        continue
      }
      thumbRunning++
      call('preview.raw', { path: job.path, offset: 0, limit: 360 * 1024 })
        .then(row => {
          if (!row || !row.base64) return
          const url = `data:${thumbMime(job.name)};base64,${row.base64}`
          if (thumbCache.size >= THUMB_CACHE_LIMIT) {
            const firstKey = thumbCache.keys().next().value
            if (firstKey !== undefined) thumbCache.delete(firstKey)
          }
          thumbCache.set(job.path, url)
          if (job.slot.isConnected) applyThumb(job.slot, url, job.name)
        })
        .catch(() => { /* 缩略图加载失败保留 SVG 图标即可 */ })
        .finally(() => {
          thumbRunning--
          pumpThumbs()
        })
    }
  }

  function applyThumb(slot, url, name) {
    slot.replaceChildren(el('img', { src: url, alt: name, class: 'grid-thumb-img', loading: 'lazy', draggable: 'false' }))
    slot.classList.add('has-thumb')
  }

  function observeThumb(slot, entry) {
    if (!entry || entry.isDir || !Icons.isPreviewableImage(entry.name)) return
    if (!entry.size || entry.size > THUMB_MAX_BYTES) return
    const cached = thumbCache.get(entry.path)
    if (cached) { applyThumb(slot, cached, entry.name); return }
    if (!thumbObserver && typeof IntersectionObserver !== 'undefined') {
      thumbObserver = new IntersectionObserver(entries => {
        for (const it of entries) {
          if (!it.isIntersecting) continue
          thumbObserver.unobserve(it.target)
          const p = it.target.dataset.thumbPath
          const n = it.target.dataset.thumbName
          if (p) { thumbQueue.push({ slot: it.target, path: p, name: n }); pumpThumbs() }
        }
      }, { root: $('browse-list'), rootMargin: '120px' })
    }
    slot.dataset.thumbPath = entry.path
    slot.dataset.thumbName = entry.name
    if (thumbObserver) thumbObserver.observe(slot)
    else { thumbQueue.push({ slot, path: entry.path, name: entry.name }); pumpThumbs() }
  }


  // 删除文件列表里的全部子节点（视图切换时复用）。：这些目录只会在文件浏览器里制造噪声。
  const HIDDEN_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '__pycache__', '.idea', '.vscode', 'target', 'dist', '.next', '.cache'])
  const isHiddenEntry = e => (e.name || '').startsWith('.') || (e.isDir && HIDDEN_DIRS.has(e.name))

  // 上栏高度边界，与 backend.mjs 的 SIDE_MIN / SIDE_MAX 保持一致。
  const SIDE_MIN = 140
  const SIDE_MAX = 600
  const SIDE_DEFAULT = 420

  // 把后端/宿主返回的错误规整成一句人话。后端约定返回 {ok:false,error:"文案"}，
  // 但宿主协议层错误是 {code,message} 对象（例如后端版本旧、方法不存在），
  // 直接 new Error(对象) 会退化成 "[object Object]"，用户完全看不懂。
  const text = error => {
    if (!error) return ''
    if (typeof error === 'string') return error
    if (typeof error.message === 'string' && error.message) return error.message
    if (typeof error.code === 'string') {
      if (error.code === 'UNKNOWN_METHOD') return '插件后台版本过旧，请重启 Atoll 让新版本代码生效'
      if (error.code === 'NOT_ACTIVE') return '插件尚未启用，请到设置页开启'
      return error.code
    }
    try { return JSON.stringify(error) } catch { return String(error) }
  }

  const call = async (method, params = {}) => {
    let row
    try {
      const api = bridge()
      if (!api || typeof api.call !== 'function') throw new Error('宿主桥不可用，请刷新页面或重启 Atoll')
      row = await api.call(method, params)
    } catch (error) {
      // 宿主 IPC 本身失败（页面票据失效、宿主拒绝等）也统一成人话
      throw new Error(text(error) || '与插件后台通信失败')
    }
    if (!row || row.ok !== true) throw new Error(text(row && row.error) || '读取失败')
    return row
  }

  const say = message => { $('state').textContent = message || '' }
  const bad = message => { $('error').textContent = message || '' }

  // 头部标题右侧的文件元信息：有选中/预览文件时显示「名 · 修改时间」。
  // 用户要求：文件类型与大小在列表列显示，此处不再重复。
  // 仅浏览目录时清空（.fm-meta:empty 会隐藏）。
  function updateFileMeta() {
    const box = $('file-meta')
    if (!box) return
    const file = state.file
    if (!file || !file.path) { box.textContent = ''; box.removeAttribute('title'); return }
    const parts = [file.name]
    const mtime = when(file.mtime)
    if (mtime) parts.push(mtime)
    const text = parts.filter(Boolean).join(' · ')
    box.textContent = text
    if (text) box.title = file.path
    else box.removeAttribute('title')
  }

  const guard = fn => async (...args) => {
    if (state.busy) return
    state.busy = true
    bad('')
    try { await fn(...args) }
    catch (error) { bad(error && error.message ? error.message : String(error)) }
    finally {
      state.busy = false
      // 「上一级」连点：忙的时候先把点击记下来，忙完再退一级，避免连续点击被吞掉。
      if (navPending > 0) { navPending--; if (upTarget()) goUp() }
    }
  }

  // 「上一级」的统一目标：固定双栏布局，以左栏目录为准。
  // 顶部 #up 与浏览区底部 #browse-up 共用这一套，保证两个按钮指向一致。
  let navPending = 0
  const upTarget = () => (state.parent || null)
  const goUp = () => {
    const target = upTarget()
    if (!target) { navPending = 0; return }
    // busy 时不直接丢弃，而是排队（一次退一级），连续点击就是连续退多级。
    if (state.busy) { navPending++; return }
    guard(() => openDir(target))()
  }

  // ---------------------------------------------------------------- 侧栏

  // 文件的类型文字：目录 → 文件夹，文件 → 大写扩展名（没有扩展名就叫"文件"）。
  const typeOf = entry => {
    if (entry.isDir) return '文件夹'
    const m = /\.([^.\\/]+)$/.exec(entry.name || '')
    return m ? m[1].toUpperCase().slice(0, 8) : '文件'
  }

  // 表头：显示当前排序键与方向（▲/▼）。列宽与 .filelist .row 的 6 列保持一致。
  function drawHead() {
    const head = $('browse-head')
    if (head) {
      head.hidden = !state.path || state.viewMode === 'grid'
      const headUp = $('browse-head-up')
      if (headUp) {
        const up = upTarget()
        headUp.disabled = !up
        headUp.title = up ? `返回上一级 (${up})` : '已在磁盘根目录'
      }
      for (const btn of head.querySelectorAll('button[data-sort]')) {
        const on = btn.dataset.sort === state.sortKey
        btn.classList.toggle('on', on)
        btn.dataset.dir = on ? (state.sortDir > 0 ? 'asc' : 'desc') : ''
      }
    }
    const hb = $('browse-hidden')
    if (hb) {
      hb.classList.toggle('on', state.showHidden)
      hb.title = state.showHidden ? '当前显示隐藏项，点击回到只显示常规文件' : '隐藏以 . 开头的文件和 node_modules、dist 等目录'
    }
    const listBtn = $('btn-view-list'), gridBtn = $('btn-view-grid')
    if (listBtn) { listBtn.classList.toggle('on', state.viewMode === 'list'); listBtn.setAttribute('aria-pressed', String(state.viewMode === 'list')) }
    if (gridBtn) { gridBtn.classList.toggle('on', state.viewMode === 'grid'); gridBtn.setAttribute('aria-pressed', String(state.viewMode === 'grid')) }
    const filterBar = $('browse-filters')
    if (filterBar) {
      for (const b of filterBar.querySelectorAll('.filter-pill[data-filter]')) {
        b.classList.toggle('on', b.dataset.filter === state.filter)
      }
    }
  }

  let indexPollTimer = null

  function driveLetterOf(p) {
    const m = /^([A-Za-z]):/.exec(String(p || ''))
    return m ? m[1].toUpperCase() : ''
  }

  function syncActiveTab(p) {
    if (p) {
      const drv = driveLetterOf(p)
      if (drv) state.activeDrive = drv
    }
    drawDriveBar()
  }

  function drawDriveBar() {
    const bar = $('drive-bar')
    if (!bar) return
    clear(bar)
    const status = state.indexStatus
    const volMap = new Map((status && Array.isArray(status.volumes) ? status.volumes : []).map(v => [v.letter, v]))

    // 直接展示本机所有盘符（已移除「全部磁盘」按钮；顶栏搜索仍默认检索全盘索引）
    const drives = state.drives.length
      ? state.drives
      : state.roots
          .filter(r => /^[A-Za-z]:\\?$/.test(r.path))
          .map(r => ({ letter: r.path[0].toUpperCase(), root: r.path.endsWith('\\') ? r.path : r.path + '\\', label: '', totalBytes: 0, freeBytes: 0 }))

    for (const drv of drives) {
      const active = !state.wholeDisk && state.activeDrive === drv.letter
      const v = volMap.get(drv.letter)
      const usedPct = drv.totalBytes > 0
        ? Math.min(100, Math.max(0, Math.round(((drv.totalBytes - drv.freeBytes) / drv.totalBytes) * 100)))
        : 0
      const label = drv.label ? `${drv.letter}: ${drv.label}` : `${drv.letter}:\\`
      const freeTxt = drv.totalBytes > 0 ? `余 ${bytes(drv.freeBytes)}` : (v && v.indexedCount ? `${v.indexedCount.toLocaleString()}项` : '')
      bar.append(el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(active),
        class: 'drive-chip' + (active ? ' active' : ''),
        title: `${drv.root}${drv.label ? ` (${drv.label})` : ''}${drv.totalBytes ? `\n可用 ${bytes(drv.freeBytes)} / 总计 ${bytes(drv.totalBytes)}` : ''}${v ? `\n已索引 ${v.indexedCount.toLocaleString()} 项` : ''}`,
        onclick: guard(async () => {
          state.activeDrive = drv.letter
          await openDir(drv.root)
        }),
      }, [
        el('span', { class: 'drive-ico' }, [Icons.uiIcon('hardDrive', 13)]),
        el('span', { class: 'drive-name', text: label }),
        freeTxt ? el('span', { class: 'drive-meta', text: freeTxt }) : null,
        drv.totalBytes > 0
          ? el('span', { class: 'drive-meter' }, [el('span', { class: 'drive-meter-fill', style: `width:${usedPct}%` })])
          : null,
      ].filter(Boolean)))
    }
  }

  async function pollIndexStatus() {
    try {
      const row = await call('index.status')
      if (row && row.status) {
        state.indexStatus = row.status
        drawDriveBar()
        if (state.wholeDisk && !state.entries.length && row.status.totalIndexed > 0) {
          await loadWholeDisk({ silent: true })
        }
      }
    } catch { /* 侧车暂未就绪时静默忽略 */ }
  }

  async function loadWholeDisk(opts = {}) {
    state.wholeDisk = true
    state.path = null
    state.parent = null
    state.file = null
    state.previewDir = null
    state.browseSel.clear()
    if ($('browse-sel-bar')) $('browse-sel-bar').hidden = true
    clearFilterCache()
    const queryText = ($('search-input') && $('search-input').value.trim()) || ''
    const sortMap = { name: 'name', size: 'size', mtime: 'mtime', type: 'name' }
    const catMap = { all: null, dir: 'dir', image: 'image', doc: 'doc', code: 'code', archive: 'archive' }
    try {
      const res = await call('index.search', {
        text: queryText,
        drive: state.activeDrive === 'ALL' ? null : state.activeDrive,
        category: catMap[state.filter] || null,
        showHidden: state.showHidden,
        sortBy: queryText ? 'score' : (sortMap[state.sortKey] || 'mtime'),
        sortDir: state.sortDir >= 0 ? 'asc' : 'desc',
        offset: 0,
        limit: 260,
      })
      state.entries = (res.hits || []).map(h => ({
        name: h.name,
        path: h.path,
        isDir: !!h.isDir,
        size: Number(h.size) || 0,
        mtime: Number(h.mtimeMs) || 0,
        ext: h.isDir ? '' : extOf(h.name),
        relDir: h.parent || '',
      }))
      state.wholeDiskTotal = res.totalMatched || state.entries.length
      state.wholeDiskElapsed = res.elapsedMs || 0
      if (!opts.silent) {
        say(queryText
          ? `全盘命中 ${(res.totalMatched || 0).toLocaleString()} 项 · ${res.elapsedMs || 0}ms`
          : `全盘索引 ${(res.totalIndexed || 0).toLocaleString()} 项 · ${res.elapsedMs || 0}ms`)
      }
    } catch {
      // 侧车未就绪时回退到首个盘符根目录，保证界面立即可用
      const firstDrive = (state.drives[0] && state.drives[0].root) || (state.roots.find(r => /^[A-Za-z]:\\?$/.test(r.path))?.path) || state.home
      if (firstDrive) {
        await openDir(firstDrive)
        return
      }
      state.entries = []
    }
    drawDriveBar()
    drawSide()
    drawCrumbs()
    drawDir()
  }

  function clearFilterCache() {
    filterSeq++
    state.filterEntries = null
    state.filterPath = ''
    state.filterTotal = 0
    state.filterTrunc = false
    state.filterLoading = false
  }

  async function runCategoryFilter(category) {
    if (state.wholeDisk) {
      clearFilterCache()
      await loadWholeDisk()
      return
    }
    if (!state.path || !RECURSIVE_FILTERS.has(category)) {
      clearFilterCache()
      drawBrowse()
      return
    }
    const seq = ++filterSeq
    const targetPath = state.path
    state.filterLoading = true
    state.filterEntries = null
    state.filterPath = targetPath
    state.filterTotal = 0
    state.filterTrunc = false
    drawBrowse()
    try {
      const row = await call('preview.filter', {
        path: targetPath,
        filter: category,
        showHidden: state.showHidden,
        limit: 400,
      })
      if (seq !== filterSeq || state.filter !== category || state.path !== targetPath) return
      state.filterLoading = false
      state.filterEntries = Array.isArray(row.entries) ? row.entries : []
      state.filterPath = targetPath
      state.filterTotal = Number(row.total) || state.filterEntries.length
      state.filterTrunc = !!row.truncated
      drawBrowse()
    } catch (error) {
      if (seq !== filterSeq) return
      state.filterLoading = false
      state.filterEntries = null
      drawBrowse()
      bad(error && error.message ? error.message : String(error))
    }
  }

  function syncBrowseActive({ ensureVisible = false, block = 'nearest' } = {}) {
    const list = $('browse-list')
    if (!list) return
    const activePath = state.previewDir
      ? state.previewDir.toLowerCase()
      : (state.file && state.file.path ? state.file.path.toLowerCase() : '')
    let hit = null
    for (const row of list.querySelectorAll('.row[data-path]')) {
      const on = !!activePath && (row.dataset.path || '').toLowerCase() === activePath
      row.classList.toggle('active', on)
      row.setAttribute('aria-current', on ? 'true' : 'false')
      if (on) hit = row
    }
    if (ensureVisible && hit && typeof hit.scrollIntoView === 'function') {
      hit.scrollIntoView({ block })
    }
  }

  // 左栏 = 文件夹浏览器（双栏时）。渲染当前目录的条目，支持列表与网格双视图。
  function drawBrowse() {
    const crumbs = clear($('browse-crumbs'))
    if (state.wholeDisk) {
      const q = ($('search-input') && $('search-input').value.trim()) || ''
      crumbs.append(el('span', {
        class: 'whole-crumb',
        text: q ? `全盘搜索「${q}」` : '全部磁盘 · 方案 A 全盘索引（点击盘符可进入对应磁盘）',
      }))
    } else if (state.path) {
      const root = state.roots.find(r => state.path.toLowerCase().startsWith(r.path.toLowerCase()))
      const base = root ? root.path : state.path
      crumbs.append(el('button', { type: 'button', onclick: guard(() => openDir(base)) }, root ? (root.label || base) : base))
      let walk = base
      for (const part of state.path.slice(base.length).split(/[\\/]/).filter(Boolean)) {
        walk = walk.replace(/[\\/]+$/, '') + '\\' + part
        crumbs.append(el('span', { class: 'crumb-sep' }, [Icons.uiIcon('chevronRight', 12)]))
        const target = walk
        crumbs.append(el('button', { type: 'button', onclick: guard(() => openDir(target)) }, part))
      }
    } else {
      crumbs.append(el('span', { text: '选择一个磁盘或位置' }))
    }

    const listEl = $('browse-list')
    const nextKey = `${state.wholeDisk ? 'WHOLE' : (state.path || '')}|${state.filter}|${state.viewMode}`
    const keepScroll = browseRenderKey === nextKey
    const savedScrollTop = keepScroll ? listEl.scrollTop : 0
    browseRenderKey = nextKey

    const list = clear(listEl)
    list.classList.toggle('grid-view', state.viewMode === 'grid')
    if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null }
    thumbQueue.length = 0

    // 先按「隐藏项」与「类型胶囊」过滤，再按当前排序键排。目录永远排在最前面。
    const baseRows = state.wholeDisk
      ? state.entries
      : state.entries.filter(e => state.showHidden || !isHiddenEntry(e))
    const isRecCat = !state.wholeDisk && RECURSIVE_FILTERS.has(state.filter)
    const hasRecResult = isRecCat && state.filterPath === state.path && Array.isArray(state.filterEntries)
    const rows = (
      state.wholeDisk || state.filter === 'all'
        ? baseRows
        : hasRecResult
          ? state.filterEntries
          : baseRows.filter(e => Icons.filterBucket(e) === state.filter)
    ).slice()
    const dir = state.sortDir
    const key = state.sortKey
    if (!state.wholeDisk) {
      rows.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        let r = 0
        if (key === 'name') r = String(a.name).localeCompare(String(b.name), 'zh-Hans-CN')
        else if (key === 'type') r = typeOf(a).localeCompare(typeOf(b), 'zh-Hans-CN')
        else if (key === 'size') r = (a.size || 0) - (b.size || 0)
        else if (key === 'mtime') r = (a.mtime || 0) - (b.mtime || 0)
        if (r === 0) r = String(a.name).localeCompare(String(b.name), 'zh-Hans-CN')
        return r * dir
      })
    }
    drawHead()

    const summary = $('browse-summary')
    if (summary) {
      if (state.wholeDisk) {
        summary.textContent = `全盘 ${state.wholeDiskTotal.toLocaleString()} 项（显示 ${rows.length} 项 · ${state.wholeDiskElapsed}ms）· 单击文件夹预览，再点进入`
      } else if (!state.path) summary.textContent = ''
      else if (isRecCat && state.filterLoading) summary.textContent = `正在扫描「${FILTER_LABELS[state.filter] || state.filter}」…`
      else if (hasRecResult) {
        const lbl = FILTER_LABELS[state.filter] || state.filter
        summary.textContent = state.filterTrunc
          ? `${lbl} · 显示前 ${rows.length} 项（含子目录）`
          : `${lbl} · ${rows.length} 项（含子目录）`
      } else if (state.filter !== 'all') summary.textContent = `筛选 ${rows.length} / ${baseRows.length} 项`
      else summary.textContent = `${rows.filter(r => r.isDir).length} 目录 · ${rows.filter(r => !r.isDir).length} 文件 · 单击文件夹预览，再点进入`
    }

    if (!state.wholeDisk && !state.path) {
      list.append(el('p', { class: 'empty', text: '请选择上方磁盘盘符开始浏览' }))
    } else if (!rows.length) {
      const msg = state.wholeDisk
        ? (state.indexStatus && state.indexStatus.scanning ? '正在建立全盘索引，请稍候…' : '全盘索引暂无匹配项目，可点击上方盘符直接进入对应磁盘')
        : isRecCat && state.filterLoading
          ? `正在当前目录及子目录中查找${FILTER_LABELS[state.filter] || ''}文件…`
          : state.filter !== 'all'
            ? `当前目录及子目录中没有找到${FILTER_LABELS[state.filter] || '匹配'}项`
            : (state.entries.length ? '这个目录里的项都被隐藏了，点「隐藏项」查看' : '这个目录是空的')
      list.append(el('p', { class: 'empty', text: msg }))
    } else {
      const norm = s => String(s || '').replace(/\\/g, '/').toLowerCase()
      const stashMap = new Map()
      for (const it of state.items) stashMap.set(norm(it.path), it)

      // 需求 1 核心处理：文件夹第一次点击只在预览区展示其所有文件，再次点击同一文件夹才进入
      const handleEntryClick = entry => {
        if (entry.isDir) {
          if (state.previewDir && state.previewDir.toLowerCase() === entry.path.toLowerCase()) {
            return openDir(entry.path)
          }
          return previewDirInStage(entry.path, entry.name)
        }
        return pickFile(entry.path)
      }

      if (state.viewMode === 'grid') {
        if (!state.wholeDisk && state.parent && state.filter === 'all') {
          list.append(el('button', {
            type: 'button', class: 'row dir grid-card parent-card',
            onclick: guard(() => openDir(state.parent)),
          }, [
            el('div', { class: 'grid-thumb' }, [Icons.fileIcon('..', true, 34, { parent: true })]),
            el('span', { class: 'grid-name', text: '返回上一级' }),
            el('span', { class: 'grid-meta', text: '..' }),
          ]))
        }
        for (const entry of rows) {
          const isPreviewDir = entry.isDir && state.previewDir && state.previewDir.toLowerCase() === entry.path.toLowerCase()
          const active = isPreviewDir || (!entry.isDir && state.file && state.file.path === entry.path)
          const stashed = entry.isDir ? null : (stashMap.get(norm(entry.path)) || null)
          const stashBtn = el('span', {
            class: 'add', role: 'button', tabindex: '0',
            title: '加入暂存区', 'aria-label': '加入暂存',
            onclick: ev => { ev.stopPropagation(); guard(() => addToStash(entry.path))() },
            onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); guard(() => addToStash(entry.path))() } },
          }, [Icons.uiIcon('plus', 12)])
          const thumb = el('div', { class: 'grid-thumb' }, [Icons.fileIcon(entry.name, entry.isDir, 36)])
          observeThumb(thumb, entry)
          list.append(el('button', {
            type: 'button',
            class: 'row grid-card' + (entry.isDir ? ' dir' : '') + (active ? ' active' : '') + (stashed ? ' stashed' : '') + (state.browseSel.has(entry.path) ? ' sel' : ''),
            dataset: { path: entry.path },
            'aria-current': active ? 'true' : 'false',
            'aria-stashed': stashed ? 'true' : 'false',
            'aria-selected': state.browseSel.has(entry.path) ? 'true' : 'false',
            title: entry.isDir ? `${entry.path}\n单击预览其中所有文件，再次点击进入` : (stashed ? `${entry.path}\n已在暂存区${stashed.group ? `（分组：${stashed.group}）` : '（未分组）'}` : entry.path),
            onclick: guard(() => handleEntryClick(entry)),
            ondblclick: entry.isDir ? guard(() => openDir(entry.path)) : undefined,
          }, [
            stashBtn,
            isPreviewDir ? el('span', { class: 'dir-enter-badge grid-badge', text: '再点进入' }) : null,
            stashed ? el('span', { class: 'stash-badge grid-badge', text: stashed.group || '已暂存' }) : null,
            thumb,
            el('span', { class: 'grid-name', text: entry.name }),
            el('span', { class: 'grid-meta', text: entry.isDir ? (entry.relDir || '文件夹') : (entry.relDir ? `${entry.relDir} · ${bytes(entry.size) || typeOf(entry)}` : (bytes(entry.size) || typeOf(entry))) }),
          ].filter(Boolean)))
        }
      } else {
        if (!state.wholeDisk && state.parent) {
          list.append(el('button', {
            type: 'button', class: 'row dir',
            onclick: guard(() => openDir(state.parent)),
          }, [
            el('span', { class: 'add' }),
            el('span', { class: 'ni' }, [Icons.fileIcon('..', true, 16, { parent: true })]),
            el('span', { class: 'nm' }, [el('span', { class: 'nmt', text: '..' })]),
            el('span', { class: 'st', text: '上级目录' }),
            el('span', { class: 'sz' }),
            el('span', { class: 'dt' }),
          ]))
        }
        for (const entry of rows) {
          const isPreviewDir = entry.isDir && state.previewDir && state.previewDir.toLowerCase() === entry.path.toLowerCase()
          const active = isPreviewDir || (!entry.isDir && state.file && state.file.path === entry.path)
          const stashed = entry.isDir ? null : (stashMap.get(norm(entry.path)) || null)
          const stashBtn = el('span', {
            class: 'add', role: 'button', tabindex: '0',
            title: '加入暂存区', 'aria-label': '加入暂存',
            onclick: ev => { ev.stopPropagation(); guard(() => addToStash(entry.path))() },
            onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); guard(() => addToStash(entry.path))() } },
          }, [Icons.uiIcon('plus', 12)])
          list.append(el('button', {
            type: 'button',
            class: 'row' + (entry.isDir ? ' dir' : '') + (active ? ' active' : '') + (stashed ? ' stashed' : '') + (state.browseSel.has(entry.path) ? ' sel' : ''),
            dataset: { path: entry.path },
            'aria-current': active ? 'true' : 'false',
            'aria-stashed': stashed ? 'true' : 'false',
            'aria-selected': state.browseSel.has(entry.path) ? 'true' : 'false',
            title: entry.isDir ? `${entry.path}\n单击预览其中所有文件，再次点击进入` : (stashed ? `${entry.path}\n已在暂存区${stashed.group ? `（分组：${stashed.group}）` : '（未分组）'}` : entry.path),
            onclick: guard(() => handleEntryClick(entry)),
            ondblclick: entry.isDir ? guard(() => openDir(entry.path)) : undefined,
          }, [
            stashBtn,
            el('span', { class: 'ni' }, [Icons.fileIcon(entry.name, entry.isDir, 16)]),
            el('span', { class: 'nm' }, [
              el('span', { class: 'nmt', text: entry.name }),
              isPreviewDir ? el('span', { class: 'dir-enter-badge', text: '再点进入' }) : null,
              entry.relDir ? el('span', { class: 'rel-dir', text: entry.relDir, title: entry.relDir }) : null,
              stashed ? el('span', { class: 'stash-badge', text: stashed.group ? `已暂存·${stashed.group}` : '已暂存' }) : null,
            ].filter(Boolean)),
            el('span', { class: 'st', text: typeOf(entry) }),
            el('span', { class: 'sz', text: entry.isDir ? '' : bytes(entry.size) }),
            el('span', { class: 'dt', text: when(entry.mtime) }),
          ].filter(Boolean)))
        }
      }
    }
    const canUp = !!upTarget()
    $('browse-up').disabled = !canUp
    if ($('browse-head-up')) {
      $('browse-head-up').disabled = !canUp
      $('browse-head-up').title = canUp ? `返回上一级 (${state.parent})` : '已在磁盘根目录'
    }
    if (keepScroll) {
      list.scrollTop = savedScrollTop
    } else if (state.file && state.file.path) {
      syncBrowseActive({ ensureVisible: true, block: 'center' })
    } else {
      list.scrollTop = 0
    }
  }

  // 把上栏高度写进 CSS 变量 --side-h。只有双栏时 .workspace 会用它，
  // 单栏时那条规则不生效，所以这里无条件写也无害。
  function applySideHeight() {
    const height = Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(state.sideW) || SIDE_DEFAULT))
    document.documentElement.style.setProperty('--side-h', `${height}px`)
    const split = $('split')
    if (split) split.setAttribute('aria-valuenow', String(height))
  }

  function drawSide(opts = {}) {
    document.body.dataset.layout = state.layout
    applySideHeight()
    // 必须告诉宿主当前是单栏还是双栏：宿主按 layout==='double' 才把面板放宽
    // （settings.js 里 WIDE_W），否则一律按 extension-compact 的 620px 走。
    // 高度不用管，宿主注入的 bridge 会 ResizeObserver 盯 main 自动上报。
    const api = bridge()
    if (api && typeof api.setLayout === 'function') {
      try { api.setLayout(state.layout) } catch { /* 宿主注入的 bridge 不可用时忽略 */ }
    }

    const roots = clear($('roots'))
    if (!state.roots.length) roots.append(el('p', { class: 'note', text: '没有可用的根目录' }))
    for (const root of state.roots) {
      const active = state.path && state.path.toLowerCase().startsWith(root.path.toLowerCase())
      roots.append(el('button', {
        type: 'button',
        title: root.path,
        'aria-current': active ? 'true' : 'false',
        onclick: guard(() => openDir(root.path)),
      }, root.label || root.path))
    }

    const recent = clear($('recent'))
    if (!state.recent.length) recent.append(el('p', { class: 'note', text: '暂无记录' }))
    for (const item of state.recent) {
      recent.append(el('button', {
        type: 'button',
        title: item,
        onclick: guard(() => openPath(item)),
      }, item.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item))
    }
    $('recent-clear').hidden = !state.recent.length
    $('path-line').textContent = state.file ? state.file.path : (state.path || '')
    $('path-line').title = $('path-line').textContent
    if (!opts.skipBrowse) drawBrowse()
    updateFileMeta()
    updatePinBtn()
  }

  // ---------------------------------------------------------------- 面包屑

  function drawCrumbs() {
    const box = clear($('crumbs'))
    if (state.file) {
      box.append(el('button', { type: 'button', onclick: guard(() => openDir(dirOf(state.file.path))) }, '← 返回目录'))
      box.append(el('span', { text: state.file.path }))
      return
    }
    if (!state.path) {
      box.append(el('span', { text: '选择一个位置开始' }))
      return
    }
    const root = state.roots.find(r => state.path.toLowerCase().startsWith(r.path.toLowerCase()))
    const base = root ? root.path : state.path
    const parts = state.path.slice(base.length).split(/[\\/]/).filter(Boolean)
    box.append(el('button', { type: 'button', onclick: guard(() => openDir(base)) }, root ? (root.label || base) : base))
    let walk = base
    for (const part of parts) {
      walk = walk.replace(/[\\/]+$/, '') + '\\' + part
      box.append(el('span', { text: '/' }))
      const target = walk
      box.append(el('button', { type: 'button', onclick: guard(() => openDir(target)) }, part))
    }
  }

  const dirOf = p => {
    const s = String(p || '').replace(/[\\/]+$/, '')
    const d = s.replace(/[\\/][^\\/]*$/, '')
    if (!d) return String(p || '')
    return /^[A-Za-z]:$/.test(d) ? d + '\\' : d
  }

  // ---------------------------------------------------------------- 常用文件夹浮层

  function drawFavPop() {
    const pinnedBox = clear($('fav-pinned'))
    const recentBox = clear($('fav-recent'))
    // 这两段默认是 hidden（HTML 里写死的），有内容时必须显式打开，
    // 否则 fixed 项渲染进去了却一直看不见。
    pinnedBox.hidden = !state.pinned.length
    recentBox.hidden = false
    // pinned 段
    if (state.pinned.length) {
      const label = el('div', { class: 'fav-label', text: '固定' })
      pinnedBox.append(label)
      for (const f of state.pinned) {
        pinnedBox.append(favItem(f, true))
      }
    }
    // 「最近」段：数据源必须是 state.recent（浏览过的目录，字符串数组），
    // 不是 state.favorites（手动固定的收藏，对象数组）——用错数据源会让
    // 从没固定过任何东西的人永远只看到一句「浏览过的文件夹会出现在这里」。
    const pinnedPaths = new Set(state.pinned.map(p => p.path))
    const recentOnly = state.recent
      .filter(p => !pinnedPaths.has(p))
      .map(p => ({ path: p, name: String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p }))
    if (recentOnly.length) {
      const label = el('div', { class: 'fav-label', text: '最近' })
      recentBox.append(label)
      for (const f of recentOnly) {
        recentBox.append(favItem(f, false))
      }
    }
    if (!state.pinned.length && !recentOnly.length) {
      recentBox.append(el('div', { class: 'fav-label', text: '浏览过的文件夹会出现在这里' }))
    }
  }

  function favItem(f, isPinned) {
    return el('button', { type: 'button', class: 'fav-item', title: f.path,
      onclick: guard(async () => { $('fav-pop').hidden = true; await openPath(f.path) }) },
      [
        el('span', { class: isPinned ? 'fav-pin' : 'fav-folder' }, [isPinned ? Icons.uiIcon('pin', 13) : Icons.fileIcon(f.name || '', true, 14)]),
        el('span', { class: 'fav-name', text: f.name || f.path }),
        el('span', { class: 'fav-del', title: '从列表中移除',
          onclick(event) { event.stopPropagation(); guard(() => removeFav(f.path))() } }, [Icons.uiIcon('close', 12)]),
      ])
  }

  async function removeFav(target) {
    await call('preview.favRemove', { path: target })
    state.favorites = state.favorites.filter(f => f.path !== target)
    state.pinned = state.pinned.filter(f => f.path !== target)
    drawFavPop()
    updatePinBtn()
  }

  function updatePinBtn() {
    const btn = $('fav-pin-btn')
    if (!btn) return
    const curPath = state.path
    if (!curPath) { btn.hidden = true; return }
    const isPinned = state.pinned.some(p => p.path === curPath)
    btn.classList.toggle('pinned', isPinned)
    btn.setAttribute('aria-pressed', String(isPinned))
    btn.title = isPinned ? '取消固定当前文件夹' : '固定当前文件夹'
    btn.hidden = false
  }

  async function togglePin() {
    const curPath = state.path
    if (!curPath) return
    // backend 的 preview.favPin 自动确保该目录在 favorites 里
    const name = curPath.split(/[\\/]/).pop() || curPath
    await call('preview.favPin', { path: curPath, name })
    const row = await call('preview.favorites')
    state.favorites = row.favorites
    state.pinned = row.pinned
    drawFavPop()
    updatePinBtn()
  }

  // ---------------------------------------------------------------- 目录视图

  // 单栏时目录列表画在右栏（无左栏可用）；双栏时左栏已经是文件夹浏览器，
  // 右栏专做预览窗口 —— 这时目录列表不再重复渲染，只提示去左栏选文件。
  function drawDir() {
    const view = clear($('view'))
    if (state.layout === 'double') {
      const dirs = state.entries.filter(e => e.isDir).length
      const files = state.entries.length - dirs
      const folderTitle = state.wholeDisk
        ? '全部磁盘（方案 A 全盘索引）'
        : ((String(state.path || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop()) || state.path || '磁盘目录')
      view.append(el('div', { class: 'hint preview-empty' }, [
        el('div', { class: 'preview-empty-ico' }, [state.wholeDisk ? Icons.uiIcon('hardDrive', 38) : Icons.fileIcon(state.path || 'folder', true, 40)]),
        el('h3', { text: folderTitle }),
        el('p', { class: 'preview-empty-path', text: state.wholeDisk ? '点击上方盘符直接进入对应磁盘；输入搜索词实时检索全盘' : (state.path || '') }),
        el('div', { class: 'preview-empty-stats' }, [
          el('span', { class: 'stat-chip', text: `${dirs} 个目录` }),
          el('span', { class: 'stat-chip', text: `${files} 个文件` }),
        ]),
        el('p', { class: 'note', text: state.dirTrunc ? `目录较大，仅展示前 ${state.entries.length} 项（共 ${state.dirTotal} 项）。` : '单击文件夹在此处预览其全部文件，再次点击进入；单击文件直接预览内容' }),
      ]))
      return
    }
    if (!state.entries.length) {
      view.append(el('p', { class: 'empty', text: '这个目录是空的' }))
      return
    }
    const list = el('div', { class: 'filelist' })
    if (state.parent) {
      list.append(el('button', {
        type: 'button', class: 'row dir',
        onclick: guard(() => openDir(state.parent)),
      }, [el('span', { class: 'nm', text: '..' }), el('span', { class: 'sz' }), el('span', { class: 'dt' })]))
    }
    for (const entry of state.entries) {
      const stashBtn = el('span', {
        class: 'stash-add', role: 'button', tabindex: '0',
        title: '加入暂存区', 'aria-label': '加入暂存',
        onclick: ev => { ev.stopPropagation(); guard(() => addToStash(entry.path))() },
        onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); guard(() => addToStash(entry.path))() } },
      }, '＋暂存')
      const row = el('button', {
        type: 'button',
        class: 'row' + (entry.isDir ? ' dir' : ''),
        title: entry.path,
        onclick: guard(() => entry.isDir ? openDir(entry.path) : openFile(entry.path)),
      }, [
        el('span', { class: 'nm', text: entry.name }),
        el('span', { class: 'sz', text: entry.isDir ? '' : bytes(entry.size) }),
        el('span', { class: 'dt', text: when(entry.mtime) }),
        stashBtn,
      ])
      list.append(row)
    }
    view.append(list)
    view.append(el('p', {
      class: 'note',
      text: `${state.entries.filter(e => e.isDir).length} 个目录，${state.entries.filter(e => !e.isDir).length} 个文件`,
    }))
    updateFileMeta()
  }

  // ---------------------------------------------------------------- 预览分发

  function head(title, badge, extra = []) {
    return el('div', { class: 'preview-head' }, [
      el('span', { class: 'preview-head-ico' }, [Icons.fileIcon(title, false, 18)]),
      el('h2', { text: title }),
      badge ? el('span', { class: 'badge', text: badge }) : null,
      ...extra,
    ].filter(Boolean))
  }

  function fallback(title, badge, lines, path) {
    const box = el('div', { class: 'hint' }, [
      el('h3', { text: title }),
      ...lines.map(text => el('p', { text })),
      el('p', { text: path }),
    ])
    return box
  }

  // ---------------------------------------------------------------- 布局

  // 切到双栏：左栏文件夹浏览器 + 右栏预览窗口。layout 持久化由后端负责。
  async function gotoDouble() {
    if (state.layout === 'double') return
    state.layout = 'double'
    document.body.dataset.layout = 'double'
    await call('preview.layout', { layout: 'double' }).catch(() => null)
    drawSide()
  }

  // 用户主动点「打开文件夹」后：自动进双栏，并把左栏定位到该文件夹、
  // 右栏清空等待选文件。这是「打开文件夹 → 自动双栏」的核心。
  async function openFolderAuto(target) {
    // 先切布局再进目录：这样 openDir 内的 drawDir 一次就画成双栏形态，
    // 不会先渲染一版单栏目录列表再被覆盖。
    if (state.layout !== 'double') {
      state.layout = 'double'
      document.body.dataset.layout = 'double'
      await call('preview.layout', { layout: 'double' }).catch(() => null)
    }
    await openDir(target)
    say('已打开文件夹，在左侧点文件即可预览')
  }

  // 页面 UI 偏好持久化（Atoll 沙箱 iframe 为 opaque origin，localStorage 不可用，统一写回后端 prefs.json）
  // 使用微任务即时合并发送（无 80ms 延迟），防止用户点完「收起暂存区」立刻收起主岛时来不及落盘。
  let uiSavePending = null
  let uiSaveScheduled = false
  function saveUiState(patch) {
    if (!patch || typeof patch !== 'object') return
    uiSavePending = { ...(uiSavePending || {}), ...patch }
    if (uiSaveScheduled) return
    uiSaveScheduled = true
    Promise.resolve().then(() => {
      uiSaveScheduled = false
      const payload = uiSavePending
      uiSavePending = null
      if (payload) void call('ui.save', payload).catch(() => null)
    })
  }

  // 需求 1：文件夹一次点击预览其中所有文件（渲染到下方/右侧 #view 预览区），不改变当前目录列表；
  // 再次点击同一个文件夹（或点「进入此文件夹」/ 双击）才真正进入该文件夹。
  async function previewDirInStage(targetDir, labelName) {
    state.previewDir = targetDir
    state.file = null
    state.kind = 'dir-preview'
    saveUiState({ lastPath: state.path || targetDir, lastPreviewDir: targetDir })
    drawBrowse()
    drawCrumbs()
    updateFileMeta()

    const view = clear($('view'))
    const name = labelName || String(targetDir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || targetDir
    view.append(el('p', { role: 'status', text: `正在读取文件夹 ${name} 中的文件…` }))

    const row = await call('preview.tree', { path: targetDir })
    if (state.previewDir !== targetDir) return

    clear(view)
    const entries = (row.entries || []).filter(e => state.showHidden || !isHiddenEntry(e))
    const dirs = entries.filter(e => e.isDir)
    const files = entries.filter(e => !e.isDir)
    const totalBytes = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0)

    view.append(el('div', { class: 'dir-preview-head' }, [
      el('div', { class: 'dir-preview-title' }, [
        Icons.fileIcon(name, true, 18),
        el('h2', { text: name }),
        el('span', { class: 'badge', text: `${dirs.length} 个文件夹 · ${files.length} 个文件${totalBytes ? ` · ${bytes(totalBytes)}` : ''}` }),
      ]),
      el('div', { class: 'dir-preview-actions' }, [
        el('button', {
          type: 'button',
          class: 'compact primary',
          onclick: guard(() => openDir(targetDir)),
        }, [Icons.uiIcon('folderOpen', 13), el('span', { text: '进入此文件夹' })]),
        el('button', {
          type: 'button',
          class: 'compact',
          onclick: guard(() => addToStash(targetDir)),
        }, [Icons.uiIcon('plus', 13), el('span', { text: '加入暂存' })]),
      ]),
    ]))
    view.append(el('p', { class: 'dir-preview-sub', text: `${targetDir}（再次点击左侧该文件夹即可进入）` }))

    if (!entries.length) {
      view.append(el('p', { class: 'empty', text: '此文件夹为空' }))
      return
    }

    const list = el('div', { class: 'filelist dir-preview-list' })
    for (const item of entries) {
      list.append(el('button', {
        type: 'button',
        class: 'srow',
        title: item.path,
        onclick: guard(() => item.isDir ? previewDirInStage(item.path, item.name) : openFile(item.path)),
        ondblclick: item.isDir ? guard(() => openDir(item.path)) : undefined,
      }, [
        el('span', { class: 'si' }, [Icons.fileIcon(item.name, item.isDir, 15)]),
        el('span', { class: 'nm', text: item.name }),
        el('span', { class: 'dt', text: when(item.mtime) }),
        el('span', { class: 'sz', text: item.isDir ? '文件夹' : bytes(item.size) }),
      ]))
    }
    view.append(list)
  }

  async function openDir(target) {
    const row = await call('preview.tree', { path: target })
    state.wholeDisk = false
    state.path = row.path
    state.parent = row.parent
    state.entries = row.entries
    state.dirTotal = row.total || row.entries.length
    state.dirTrunc = !!row.truncated
    state.file = null
    state.previewDir = null
    state.kind = ''
    saveUiState({ lastPath: row.path, lastPreviewDir: '' })
    // 换目录就清空多选：框选的是「这一屏的若干项」，跨目录保留会让人误以为
    // 上一次选中的还在（而且路径已经不在列表里，后续批量操作会很难解释）。
    state.browseSel.clear()
    if ($('browse-sel-bar')) $('browse-sel-bar').hidden = true
    state.filter = 'all'
    clearFilterCache()
    syncActiveTab(row.path)
    say(row.truncated ? `${row.entries.length} 项（共 ${row.total} 项，已截断）` : `${row.entries.length} 项`)
    // 打开目录也要写进「最近」——原来只有 openFile() 记，导致只浏览文件夹、
    // 从不打开文件的人点 ★ 永远是空的（这正是「常用文件夹不生效」的主因）。
    const recentRow = await call('preview.remember', { path: row.path }).catch(() => null)
    if (recentRow) state.recent = recentRow.recent || state.recent
    drawSide(); drawCrumbs(); drawDir()
    // 刷新常用文件夹浮层 + pin 按钮状态
    if ($('fav-pop') && !$('fav-pop').hidden) drawFavPop()
    updatePinBtn()
  }

  // 左栏点文件：双栏时只换右侧预览，左栏目录纹丝不动；单栏走整页切换。
  async function pickFile(target) {
    if (state.layout !== 'double') return openFile(target)
    const row = await call('preview.meta', { path: target })
    if (row.isDir) return openDir(row.path)
    return openFile(row.path)
  }

  async function openPath(target) {
    const row = await call('preview.meta', { path: target })
    if (row.isDir) return openDir(row.path)
    return openFile(row.path)
  }

  async function openFile(target) {
    const row = await call('preview.meta', { path: target })
    if (row.isDir) return openDir(row.path)
    state.previewDir = null
    state.file = row
    saveUiState({ lastPath: row.path, lastPreviewDir: '' })
    // 双栏：左栏是文件夹浏览器，预览文件时不能把它的目录列表清掉。
    // 单栏没有左栏，保持原来「目录视图 → 文件视图」的整页切换。
    const inActiveRecFilter = RECURSIVE_FILTERS.has(state.filter) &&
      state.filterPath === state.path &&
      Array.isArray(state.filterEntries) &&
      state.filterEntries.some(e => e.path.toLowerCase() === row.path.toLowerCase())
    const sameBrowseList = state.layout === 'double' && (inActiveRecFilter || (state.entries.length &&
        dirOf(state.path || '').toLowerCase() === dirOf(row.path).toLowerCase()))
    if (sameBrowseList) {
      // 同一个目录或当前递归分类结果里换文件：只原地切换高亮并保持滚动位置，不重建列表 DOM
    } else {
      state.path = dirOf(row.path)
      state.entries = []
      clearFilterCache()
      state.filter = 'all'
      // 双栏时左栏必须始终有内容，否则从「最近」跳到别处的文件后左栏会变空。
      if (state.layout === 'double') {
        const treeRow = await call('preview.tree', { path: state.path }).catch(() => null)
        if (treeRow) { state.parent = treeRow.parent; state.entries = treeRow.entries }
      }
      syncActiveTab(state.path)
    }
    state.kind = row.kind
    say(`${row.ext || '未知'} · ${bytes(row.size)}`)
    if (sameBrowseList) {
      drawSide({ skipBrowse: true })
      syncBrowseActive({ ensureVisible: true, block: 'nearest' })
    } else {
      drawSide()
    }
    drawCrumbs(); updateFileMeta()
    const recentRow = await call('preview.remember', { path: row.path }).catch(() => null)
    if (recentRow) { state.recent = recentRow.recent; drawSide({ skipBrowse: true }) }
    const view = clear($('view'))
    view.append(el('p', { role: 'status', text: `正在读取 ${row.name}…` }))
    const badge = `${row.ext || '未知'} · ${bytes(row.size)} · ${when(row.mtime)}`
    try {
      await render(row, view, badge)
    } catch (error) {
      clear(view).append(head(row.name, badge), fallback(
        '无法预览这个文件',
        '',
        [error && error.message ? error.message : String(error), '文件本身可能损坏，或格式暂不支持。'],
        row.path,
      ))
    }
  }

  async function render(row, view, badge) {
    switch (row.kind) {
      case 'markdown': return renderText(row, view, badge, true)
      case 'code':
      case 'json':
      case 'text':
      case 'html': return renderText(row, view, badge, false)
      case 'image': return renderImage(row, view, badge)
      case 'office': return renderOffice(row, view, badge)
      case 'pdf': return renderPdf(row, view, badge)
      case 'video':
      case 'audio': return renderMedia(row, view, badge)
      default: return renderBinary(row, view, badge)
    }
  }

  // ---------------------------------------------------------------- 文本 / 代码 / markdown

  async function renderText(row, view, badge, markdown) {
    const data = await call('preview.text', { path: row.path })
    clear(view)
    view.append(head(row.name, badge + (data.truncated ? ' · 已截断' : '')))
    if (markdown) {
      const box = el('div', { class: 'md' })
      renderMarkdown(data.content, box, dirOf(row.path))
      view.append(box)
    } else {
      view.append(codeBlock(data.content))
    }
    if (data.truncated) view.append(el('p', { class: 'note', text: `文件较大，只显示前 ${Math.round((data.limit || 819200) / 1024)} KB 内容。` }))
    view.append(footer(row.path))
  }

  function codeBlock(source) {
    const lines = String(source).split('\n')
    const pre = el('pre', { class: 'body' })
    const limit = Math.min(lines.length, 8000)
    const frag = document.createDocumentFragment()
    for (let i = 0; i < limit; i++) {
      frag.append(el('span', { class: 'ln', text: String(i + 1) }))
      frag.append(document.createTextNode(lines[i] + '\n'))
    }
    pre.append(frag)
    const wrap = el('div')
    wrap.append(pre)
    if (lines.length > limit) wrap.append(el('p', { class: 'note', text: `共 ${lines.length} 行，只显示前 ${limit} 行。` }))
    return wrap
  }

  // ---------------------------------------------------------------- markdown

  function renderMarkdown(source, box, baseDir) {
    const lines = String(source).replace(/\r\n?/g, '\n').split('\n')
    let i = 0
    const pendingImages = []
    while (i < lines.length) {
      const line = lines[i]
      const fence = /^\s*(```+|~~~+)\s*([\w+#-]*)\s*$/.exec(line)
      if (fence) {
        const marker = fence[1][0].repeat(3)
        const body = []
        i++
        while (i < lines.length && !new RegExp('^\\s*' + marker).test(lines[i])) { body.push(lines[i]); i++ }
        i++
        const pre = el('pre')
        pre.append(el('code', { text: body.join('\n') }))
        box.append(pre)
        continue
      }
      const atx = /^(#{1,6})\s+(.*)$/.exec(line)
      if (atx) {
        box.append(el('h' + atx[1].length, {}, inline(atx[2].trim())))
        i++; continue
      }
      if (/^\s{0,3}([-*_])\s*\1\s*\1[\s\S]*$/.test(line)) { box.append(el('hr')); i++; continue }
      if (/^\s*>/.test(line)) {
        const body = []
        while (i < lines.length && /^\s*>/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i++ }
        const quote = el('blockquote')
        renderMarkdown(body.join('\n'), quote, baseDir)
        box.append(quote); continue
      }
      if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1] || '')) {
        const cell = t => t.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(s => s.trim())
        const head = cell(lines[i])
        i += 2
        const table = el('table')
        const thead = el('thead')
        const tr = el('tr')
        for (const h of head) tr.append(el('th', {}, inline(h)))
        thead.append(tr); table.append(thead)
        const tbody = el('tbody')
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          const row = el('tr')
          for (const c of cell(lines[i])) row.append(el('td', {}, inline(c)))
          tbody.append(row); i++
        }
        table.append(tbody); box.append(table)
        continue
      }
      const ul = /^\s*([-*+])\s+(.*)$/.exec(line)
      const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
      if (ul || ol) {
        const ordered = Boolean(ol)
        const list = el(ordered ? 'ol' : 'ul')
        while (i < lines.length) {
          const m = ordered ? /^\s*(\d+)[.)]\s+(.*)$/.exec(lines[i]) : /^\s*([-*+])\s+(.*)$/.exec(lines[i])
          if (!m) break
          let body = m[2]
          const task = /^\[( |x|X)\]\s+(.*)$/.exec(body)
          let item
          if (task) {
            item = el('li', { class: 'task' }, [task[1].toLowerCase() === 'x' ? '☑ ' : '☐ ', ...inline(task[2])])
          } else {
            item = el('li', {}, inline(body))
          }
          list.append(item)
          i++
        }
        box.append(list)
        continue
      }
      if (!line.trim()) { i++; continue }
      const para = []
      while (i < lines.length && lines[i].trim() && !/^(\s*(```+|~~~+)|#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) {
        para.push(lines[i]); i++
      }
      if (!para.length) para.push(lines[i++])
      box.append(el('p', {}, inline(para.join('\n'))))
    }
    // 异步补齐相对路径图片
    for (const job of pendingImages) void job()
    return box

    function inline(text) {
      const nodes = []
      const pattern = /(`[^`]+`)|(!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\))|(\[[^\]]*\]\([^)\s]+\))|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(~~[^~]+~~)/g
      let last = 0, m
      while ((m = pattern.exec(text))) {
        if (m.index > last) nodes.push(document.createTextNode(text.slice(last, m.index)))
        const token = m[0]
        if (m[1]) nodes.push(el('code', { text: token.slice(1, -1) }))
        else if (m[2]) {
          const alt = /^!\[([^\]]*)\]/.exec(token)[1]
          const src = /\(([^)\s]+)/.exec(token)[1]
          const img = el('img', { alt, src: '', title: src })
          nodes.push(img)
          const resolve = async () => {
            const rel = src.replace(/^\.\//, '')
            if (/^[a-z]+:/i.test(rel) || rel.startsWith('//') || rel.startsWith('#')) {
              if (/^data:/i.test(rel)) img.src = rel
              return
            }
            const target = joinPath(baseDir, decodeURI(rel))
            try {
              const data = await loadDataUrl(target)
              img.src = data
            } catch { /* 图片缺失时保留 alt 文本 */ }
          }
          pendingImages.push(resolve)
          if (alt) nodes.push(document.createTextNode(alt))
        } else if (m[3]) {
          const label = /^\[([^\]]*)\]/.exec(token)[1]
          const href = /\(([^)\s]+)/.exec(token)[1]
          const a = el('a', { href: '#', title: href }, label || href)
          a.onclick = event => { event.preventDefault() }
          nodes.push(a)
        } else if (m[4]) nodes.push(el('strong', { text: token.slice(2, -2) }))
        else if (m[5]) nodes.push(el('em', { text: token.slice(1, -1) }))
        else if (m[6]) nodes.push(el('s', { text: token.slice(2, -2) }))
        last = m.index + token.length
      }
      if (last < text.length) nodes.push(document.createTextNode(text.slice(last)))
      return nodes
    }
  }

  function joinPath(dir, name) {
    const parts = String(name).split(/[\\/]/)
    let base = String(dir).replace(/[\\/]+$/, '')
    for (const part of parts) {
      if (!part || part === '.') continue
      if (part === '..') base = dirOf(base)
      else base = base + '\\' + part
    }
    return base
  }

  // ---------------------------------------------------------------- 二进制 → data URL

  const CHUNK = 360 * 1024

  async function loadDataUrl(target) {
    const meta = await call('preview.meta', { path: target })
    if (meta.size > 24 * 1024 * 1024) throw new Error('图片超过 24 MB，不做内联预览')
    const chunks = []
    let offset = 0
    for (let guardCount = 0; guardCount < 200; guardCount++) {
      const row = await call('preview.raw', { path: target, offset, limit: CHUNK })
      chunks.push(row.base64)
      offset += row.length
      if (row.done || !row.length) break
    }
    const base64 = chunks.join('')
    return `data:${meta.mime || 'application/octet-stream'};base64,${base64}`
  }

  // ---------------------------------------------------------------- 各类预览

  async function renderImage(row, view, badge) {
    const url = await loadDataUrl(row.path)
    clear(view)
    view.append(head(row.name, badge))
    const figure = el('div', { class: 'figure' })
    const img = el('img', {
      alt: row.name, src: url, title: '点击放大查看大图',
      class: 'zoomable',
      onclick: () => openLightbox(url, row.name),
    })
    figure.append(img)
    figure.append(el('span', { class: 'meta', text: `${row.ext.toUpperCase()} · ${bytes(row.size)} · 点击图片可放大查看` }))
    view.append(figure)
    view.append(footer(row.path))
  }

  // ---------------------------------------------------------------- 图片放大查看（灯箱）
  // 点击预览区图片 → 全屏灯箱：滚轮缩放、拖动平移、双击 1:1/适应切换、Esc 或点背景关闭。
  let lb = null // { root, img, scale, fit, tx, ty, dragging, sx, sy, ox, oy }
  function ensureLightbox() {
    if (lb) return lb
    const img = el('img', { class: 'lb-img', alt: '' })
    const tip = el('span', { class: 'lb-tip', text: '滚轮缩放 · 拖动平移 · 双击 1:1/适应 · Esc 关闭' })
    const zoomOut = el('button', { class: 'lb-btn', type: 'button', title: '缩小', text: '−' })
    const zoomIn = el('button', { class: 'lb-btn', type: 'button', title: '放大', text: '＋' })
    const fitBtn = el('button', { class: 'lb-btn wide', type: 'button', title: '适应窗口', text: '适应' })
    const realBtn = el('button', { class: 'lb-btn wide', type: 'button', title: '原始大小(1:1)', text: '1:1' })
    const closeBtn = el('button', { class: 'lb-btn wide close', type: 'button', title: '关闭(Esc)', text: '关闭' })
    const bar = el('div', { class: 'lb-bar' }, [zoomOut, zoomIn, fitBtn, realBtn, closeBtn])
    const stage = el('div', { class: 'lb-stage' }, [img])
    const root = el('div', { class: 'lb-overlay', hidden: true }, [stage, bar, tip])
    document.body.append(root)
    const state = { root, img, scale: 1, fit: true, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0 }

    const apply = () => {
      if (state.fit) { img.style.transform = ''; img.style.maxWidth = '96vw'; img.style.maxHeight = '86vh'; img.style.cursor = 'zoom-in' }
      else {
        img.style.maxWidth = 'none'; img.style.maxHeight = 'none'
        img.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`
        img.style.cursor = state.dragging ? 'grabbing' : 'grab'
      }
    }
    const setFit = () => { state.fit = true; state.scale = 1; state.tx = 0; state.ty = 0; apply() }
    const zoomAt = (factor, cx, cy) => {
      if (state.fit) { state.fit = false; state.scale = 1 }
      const next = Math.min(16, Math.max(0.05, state.scale * factor))
      // 以光标为中心缩放：调整平移让命中点保持不动
      const k = next / state.scale
      state.tx = cx - k * (cx - state.tx)
      state.ty = cy - k * (cy - state.ty)
      state.scale = next
      apply()
    }
    const close = () => { root.hidden = true; state.dragging = false }
    state.close = close
    state.setFit = setFit
    state.setReal = () => { state.fit = false; state.scale = 1; state.tx = 0; state.ty = 0; apply() }

    closeBtn.onclick = close
    fitBtn.onclick = setFit
    realBtn.onclick = state.setReal
    zoomIn.onclick = () => zoomAt(1.25, stage.clientWidth / 2, stage.clientHeight / 2)
    zoomOut.onclick = () => zoomAt(0.8, stage.clientWidth / 2, stage.clientHeight / 2)
    root.addEventListener('click', ev => { if (ev.target === root || ev.target === stage) close() })
    img.addEventListener('dblclick', ev => { ev.preventDefault(); if (state.fit) state.setReal(); else setFit() })
    img.addEventListener('mousedown', ev => {
      if (state.fit) return
      ev.preventDefault(); state.dragging = true; state.sx = ev.clientX; state.sy = ev.clientY; state.ox = state.tx; state.oy = state.ty; apply()
    })
    window.addEventListener('mousemove', ev => {
      if (!state.dragging) return
      state.tx = state.ox + (ev.clientX - state.sx); state.ty = state.oy + (ev.clientY - state.sy); apply()
    })
    window.addEventListener('mouseup', () => { if (state.dragging) { state.dragging = false; apply() } })
    stage.addEventListener('wheel', ev => {
      ev.preventDefault(); const r = stage.getBoundingClientRect()
      zoomAt(ev.deltaY < 0 ? 1.15 : 1 / 1.15, ev.clientX - r.left, ev.clientY - r.top)
    }, { passive: false })
    window.addEventListener('keydown', ev => {
      if (root.hidden) return
      if (ev.key === 'Escape') { close() }
      else if (ev.key === '+' || ev.key === '=') { zoomAt(1.25, stage.clientWidth / 2, stage.clientHeight / 2) }
      else if (ev.key === '-') { zoomAt(0.8, stage.clientWidth / 2, stage.clientHeight / 2) }
      else if (ev.key === '0') { setFit() }
    })
    lb = state
    return state
  }
  function openLightbox(url, name) {
    const state = ensureLightbox()
    state.img.src = url
    state.img.alt = name || ''
    state.root.hidden = false
    state.setFit()
  }

  async function renderOffice(row, view, badge) {
    const data = await call('preview.office', { path: row.path })
    clear(view)
    view.append(head(row.name, badge))
    if (data.kind === 'docx') {
      const doc = el('div', { class: 'doc' })
      let empty = true
      for (const block of data.blocks || []) {
        if (block.type === 'heading') {
          empty = false
          const level = Math.min(6, Math.max(1, Number(block.level) || 3))
          doc.append(el('h4', { class: `dh h${level}`, text: block.text }))
        } else if (block.type === 'para') {
          empty = false
          doc.append(el('p', { class: 'para', text: block.text }))
        } else {
          doc.append(el('div', { class: 'gap' }))
        }
      }
      view.append(empty ? el('p', { class: 'note', text: '这个 Word 文档没有可提取的文字（可能全是图片）。' }) : doc)
    } else if (data.kind === 'pptx') {
      const slides = el('div', { class: 'slides' })
      for (const slide of data.slides || []) {
        const box = el('div', { class: 'slide' }, [el('h3', { text: `第 ${slide.index} 页` })])
        if (!slide.lines.length) box.append(el('p', { class: 'note', text: '（本页无文字）' }))
        for (const line of slide.lines) box.append(el('p', { text: line }))
        slides.append(box)
      }
      view.append((data.slides || []).length ? slides : el('p', { class: 'note', text: '这个演示文稿没有可提取的文字。' }))
    } else if (data.kind === 'xlsx') {
      for (const sheet of data.sheets || []) {
        const box = el('div', { class: 'sheet' }, [el('h3', { text: sheet.name })])
        const grid = el('div', { class: 'grid' })
        const table = el('table')
        const rows = sheet.rows || []
        if (rows.length) {
          const width = Math.max(...rows.map(r => r.length))
          const thead = el('thead')
          const tr = el('tr')
          for (let c = 0; c < width; c++) tr.append(el('th', { text: columnName(c) }))
          thead.append(tr); table.append(thead)
          const tbody = el('tbody')
          rows.slice(0, 1200).forEach((cells, index) => {
            const row = el('tr')
            row.append(el('th', { text: String(index + 1) }))
            for (let c = 0; c < width; c++) row.append(el('td', { title: cells[c] ?? '', text: cells[c] ?? '' }))
            tbody.append(row)
          })
          table.append(tbody); grid.append(table); box.append(grid)
          if (rows.length > 1200) box.append(el('p', { class: 'note', text: `共 ${rows.length} 行，只显示前 1200 行。` }))
        } else box.append(el('p', { class: 'note', text: '空工作表' }))
        view.append(box)
      }
      if (!(data.sheets || []).length) view.append(el('p', { class: 'note', text: '没有读到工作表。' }))
    } else if (data.kind === 'zip') {
      view.append(el('p', { class: 'note', text: `压缩包共 ${data.total} 项。` }))
      const pre = el('pre', { class: 'body' })
      pre.append(document.createTextNode((data.names || []).join('\n')))
      view.append(pre)
    }
    view.append(footer(row.path))
  }

  function columnName(index) {
    let n = index, name = ''
    do { name = String.fromCharCode(65 + (n % 26)) + name; n = Math.floor(n / 26) - 1 } while (n >= 0)
    return name
  }

  function renderPdf(row, view, badge) {
    clear(view)
    view.append(head(row.name, badge))
    view.append(fallback('PDF 暂不支持内联预览', '', [
      '插件页面运行在沙箱里，没有 PDF 渲染器，也不允许加载外部对象。',
      '请在系统的文件管理器里双击打开这个 PDF。',
    ], row.path))
    view.append(footer(row.path))
  }

  function renderMedia(row, view, badge) {
    clear(view)
    view.append(head(row.name, badge))
    view.append(fallback(
      row.kind === 'video' ? '视频暂不支持内联播放' : '音频暂不支持内联播放',
      '',
      ['插件页面不允许加载媒体资源。', '请在系统的文件管理器里双击打开。'],
      row.path,
    ))
    view.append(footer(row.path))
  }

  function renderBinary(row, view, badge) {
    clear(view)
    view.append(head(row.name, badge))
    view.append(fallback('这是一个二进制文件', '', [
      `无法按文本预览，大小 ${bytes(row.size)}。`,
      '如果需要查看原始字节，可以先用十六进制工具打开。',
    ], row.path))
    view.append(footer(row.path))
  }

  function footer(path) {
    const box = el('div', { class: 'foot' })
    const copy = el('button', { type: 'button' }, '复制路径')
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(path)
        copy.textContent = '已复制'
        setTimeout(() => { copy.textContent = '复制路径' }, 1200)
      } catch { copy.textContent = '复制失败' }
    }
    box.append(copy)
    return box
  }

  // ---------------------------------------------------------------- 文件夹选择器

  // 「打开文件夹」= 直接弹 Windows 系统原生选择文件夹对话框（后端 pick-folder.ps1），
  // 用户选完就跳过去。宿主单次调用有 15s 超时，所以后端先返回 pending，这里轮询。
  let nativeBusy = false
  // ---------------------------------------------------------- 插件内目录选择器
  // 宿主没有 FishDock.hold 时（官方 v1.2.3 及更早）不能弹原生对话框：它会抢走焦点，
  // 宿主 onBlur 判定用户走开就把设置面板收掉，用户选完回来页面已经没了。
  // 这里改用插件自己画的目录树（走 preview.tree），全程不出窗口，焦点不丢。
  const dirPick = { path: '', sel: '', up: null }

  async function drawDirPick(target) {
    const box = $('dirpick')
    if (!box) return
    box.hidden = false
    // 依次回落到已知路径。启动还没走完时这些可能全空，先补拉一次 roots，
    // 否则会拿空串去问后端（只会得到「缺少路径参数」）。
    let start = target || dirPick.path || state.path || state.home || state.roots[0]?.path || ''
    if (!start) { await ensureRoots(); start = state.path || state.home || state.roots[0]?.path || '' }
    dirPick.path = start
    dirPick.sel = start
    $('dirpick-path').value = start
    if (!start) {
      const note = $('dirpick-note')
      if (note) note.textContent = '没有可用的根目录，请先在「位置」里添加文件夹'
      return
    }
    await loadDirPick(start)
  }

  // 拉一次根目录/最近记录；启动未完成时由 drawDirPick 兜底调用。
  async function ensureRoots() {
    if (state.roots.length) return true
    try {
      const row = await call('preview.roots')
      state.roots = row.roots || []
      state.recent = row.recent || []
      state.home = row.home || ''
      if (row.favorites) state.favorites = row.favorites
      if (row.pinned) state.pinned = row.pinned
    } catch {}
    return state.roots.length > 0
  }

  async function loadDirPick(target) {
    const list = $('dirpick-list')
    const note = $('dirpick-note')
    if (!list) return
    list.replaceChildren()
    let row
    try {
      row = await call('preview.tree', { path: target })
    } catch (error) {
      if (note) note.textContent = '读不到这个目录：' + (error.message || error)
      return
    }
    if (!row || row.error) {
      if (note) note.textContent = (row && row.error) || '读不到这个目录'
      return
    }
    dirPick.path = row.path
    dirPick.up = row.parent || null
    $('dirpick-path').value = row.path
    $('dirpick-title').textContent = '选择文件夹 · ' + row.path
    const crumbs = $('dirpick-crumbs')
    if (crumbs) {
      crumbs.replaceChildren()
      const parts = row.path.split(/[\\/]/).filter(Boolean)
      let acc = /^[A-Za-z]:/.test(row.path) ? '' : '/'
      parts.forEach((part, index) => {
        acc = index === 0 && /^[A-Za-z]:$/.test(part) ? part + '\\' : (acc.endsWith('\\') || acc.endsWith('/') ? acc + part : acc + '\\' + part)
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'ghost tiny'
        button.textContent = part
        button.onclick = () => guard(loadDirPick(acc))()
        crumbs.append(button)
      })
    }
    const dirs = (row.entries || []).filter(entry => entry.isDir)
    if (!dirs.length) {
      const empty = document.createElement('p')
      empty.className = 'note'
      empty.textContent = '这个目录下没有子文件夹'
      list.append(empty)
    }
    for (const entry of dirs) {
      const line = document.createElement('div')
      line.className = 'row'
      line.dataset.path = entry.path
      line.setAttribute('role', 'option')
      const ico = document.createElement('span')
      ico.className = 'dirpick-ico'
      ico.append(Icons.fileIcon(entry.name, true, 16))
      const name = document.createElement('span')
      name.className = 'nm'
      name.textContent = entry.name
      const into = document.createElement('button')
      into.type = 'button'
      into.className = 'ghost tiny'
      into.textContent = '进入'
      into.onclick = event => { event.stopPropagation(); guard(loadDirPick(entry.path))() }
      line.append(ico, name, into)
      line.onclick = () => {
        dirPick.sel = entry.path
        for (const other of list.querySelectorAll('.row')) other.classList.toggle('sel', other === line)
        $('dirpick-path').value = entry.path
      }
      list.append(line)
    }
    if (note) note.textContent = row.truncated ? '目录条目过多，只显示前一部分' : ''
  }

  function closeDirPick() {
    const box = $('dirpick')
    if (box) box.hidden = true
  }

  function wireDirPick() {
    const box = $('dirpick')
    if (!box) return
    $('dirpick-close').onclick = () => closeDirPick()
    $('dirpick-up').onclick = guard(async () => { if (dirPick.up) await loadDirPick(dirPick.up) })
    $('dirpick-ok').onclick = guard(async () => {
      const typed = ($('dirpick-path').value || '').trim()
      const target = typed || dirPick.sel || dirPick.path
      closeDirPick()
      if (target) await openFolderAuto(target)
    })
    $('dirpick-path').onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); guard(loadDirPick(($('dirpick-path').value || '').trim()))() }
    }
    box.onclick = event => { if (event.target === box) closeDirPick() }
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !box.hidden) closeDirPick() })
  }

  // 有宿主 hold 就走原生对话框（体验好），没有就走自绘选择器（不失焦）
  function canHold() { const api = bridge(); return !!(api && typeof api.hold === 'function') }
  function setHold(on) { try { bridge()?.hold?.(!!on) } catch { /* 宿主没注入 hold 时忽略 */ } }
  async function openNativeFolder() {
    if (nativeBusy) return
    nativeBusy = true
    // 只有这一刻才临时锁面板：原生对话框会抢走焦点，宿主 onBlur 会把设置面板收掉，
    // 用户选完文件夹回来页面就没了。所以先 hold(true)，选完在 finally 里放开。
    // 平时浏览、拖放都不锁，用户仍能照常点外面关闭面板。
    setHold(true)
    // 弹系统对话框之前先把当前页面尺寸报给宿主锁定一次，避免对话框关掉后
    // 宿主按旧高度重排、把刚打开的文件夹列表挤变形。这里只锁尺寸，
    // 不动「固定文件夹」那一侧的显示优先级。
    reportHeight()
    const start = state.file ? dirOf(state.file.path) : (state.path || state.home || '')
    try {
      say('请在弹出的系统窗口里选择文件夹…')
      const first = await call('preview.pickFolder', { initial: start, title: '选择要预览的文件夹' })
      if (first && first.error) throw new Error(first.error)
      let done = null
      for (let i = 0; i < 900; i++) {           // 最长等 ~10 分钟，够用户慢慢翻
        await new Promise(r => setTimeout(r, 700))
        const row = await call('preview.pickResult')
        if (row && row.error) throw new Error(row.error)
        if (!row || row.pending) continue
        done = row
        break
      }
      if (!done) { say('选择超时'); return }
      if (done.cancelled) { say('已取消'); return }
      if (done.roots) state.roots = done.roots
      const target = done.picked || (done.roots && done.roots[0] && done.roots[0].path)
      if (target) {
        if ($('jump')) $('jump').hidden = true
        await openFolderAuto(target)
      }
    } catch (error) {
      say('')                      // 别把「请在弹出的…」留在状态行，错误由 #error 显示
      throw error
    } finally {
      nativeBusy = false
      // 选完（或取消/报错）立刻放开临时锁，恢复「点外面能关面板」的正常行为。
      setHold(false)
    }
  }

  // ---------------------------------------------------------------- 分栏宽度

  function applySplitWidth() {
    const w = clampSplitW(state.splitSideW)
    document.documentElement.style.setProperty('--side-w', `${w}px`)
    const split = $('split')
    if (split && state.splitMode === 'horizontal') split.setAttribute('aria-valuenow', String(w))
  }

  function applySplitMode() {
    const ws = $('workspace')
    const split = $('split')
    const btn = $('btn-toggle-split')
    const horiz = state.splitMode === 'horizontal'
    if (ws) ws.dataset.split = state.splitMode
    if (split) {
      split.setAttribute('aria-orientation', horiz ? 'vertical' : 'horizontal')
      split.setAttribute('aria-valuemin', horiz ? String(SPLIT_W_MIN) : String(SIDE_MIN))
      split.setAttribute('aria-valuemax', horiz ? String(SPLIT_W_MAX) : String(SIDE_MAX))
      split.setAttribute('aria-valuenow', horiz ? String(clampSplitW(state.splitSideW)) : String(Math.round(state.sideW) || SIDE_DEFAULT))
    }
    if (btn) {
      btn.classList.toggle('active', horiz)
      const slot = btn.querySelector('.ico-slot')
      const lbl = btn.querySelector('.lbl')
      if (slot) slot.replaceChildren(Icons.uiIcon(horiz ? 'splitH' : 'splitV', 14))
      if (lbl) lbl.textContent = horiz ? '左右分栏' : '上下分栏'
      btn.title = horiz ? '当前为左右分栏（全高预览），点击切回上下分栏' : '当前为上下分栏，点击切为左右分栏（全高预览）'
    }
    applySideHeight()
    applySplitWidth()
  }

  function applyStashCollapsed() {
    const body = $('fm-body')
    const rail = $('stash-rail')
    const inner = $('stash-inner')
    const btn = $('btn-toggle-stash')
    const collapsedOn = !!state.stashCollapsed
    if (body) body.dataset.stashCollapsed = collapsedOn ? 'true' : 'false'
    if (rail) rail.hidden = !collapsedOn
    if (inner) inner.hidden = collapsedOn
    if (btn) {
      btn.classList.toggle('active', !collapsedOn)
      const slot = btn.querySelector('.ico-slot')
      const lbl = btn.querySelector('.lbl')
      if (slot) slot.replaceChildren(Icons.uiIcon(collapsedOn ? 'sidebarExpand' : 'sidebarCollapse', 14))
      if (lbl) lbl.textContent = collapsedOn ? '展开暂存' : '暂存栏'
    }
    if (window.FmPortsUI && typeof window.FmPortsUI.setCompactMode === 'function') {
      window.FmPortsUI.setCompactMode(!collapsedOn)
    }
  }

  // 拖动分隔条调整文件区与预览区尺寸：vertical 改 --side-h，horizontal 改 --side-w。
  function wireSplitter() {
    const split = $('split')
    if (!split) return
    let dragging = false
    let pointerId = null
    let frame = 0
    let startPos = 0
    let startSize = SIDE_DEFAULT

    const isHoriz = () => state.splitMode === 'horizontal'
    const paint = () => {
      frame = 0
      if (isHoriz()) applySplitWidth()
      else applySideHeight()
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }

    const save = () => {
      if (isHoriz()) {
        const w = clampSplitW(state.splitSideW)
        try { localStorage.setItem('fm.splitSideW', String(w)) } catch { /* 忽略 */ }
        saveUiState({ splitSideW: w })
      } else {
        const height = Math.round(state.sideW) || SIDE_DEFAULT
        call('preview.sideWidth', { width: height }).catch(() => null)
      }
    }

    split.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      dragging = true
      pointerId = event.pointerId
      startPos = isHoriz() ? event.clientX : event.clientY
      startSize = isHoriz() ? clampSplitW(state.splitSideW) : state.sideW
      document.body.dataset.resizing = isHoriz() ? 'col' : 'row'
      split.dataset.dragging = 'true'
      try { split.setPointerCapture(pointerId) } catch { /* 指针已释放时忽略 */ }
      event.preventDefault()
    })

    split.addEventListener('pointermove', event => {
      if (!dragging) return
      if (isHoriz()) {
        const next = clampSplitW(startSize + (event.clientX - startPos))
        if (next === state.splitSideW) return
        state.splitSideW = next
      } else {
        const next = Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(startSize + (event.clientY - startPos))))
        if (next === state.sideW) return
        state.sideW = next
      }
      schedule()
    })

    const stop = () => {
      if (!dragging) return
      dragging = false
      delete document.body.dataset.resizing
      delete split.dataset.dragging
      if (pointerId !== null) { try { split.releasePointerCapture(pointerId) } catch { /* 已释放 */ } }
      pointerId = null
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
      paint()
      save()
    }
    split.addEventListener('pointerup', stop)
    split.addEventListener('pointercancel', stop)
    split.addEventListener('lostpointercapture', stop)

    // 双击恢复当前方向默认值。
    split.addEventListener('dblclick', () => {
      if (isHoriz()) { state.splitSideW = SPLIT_W_DEFAULT; applySplitWidth() }
      else { state.sideW = SIDE_DEFAULT; applySideHeight() }
      save()
    })

    // 键盘微调，Home 恢复默认。
    split.addEventListener('keydown', event => {
      const step = event.shiftKey ? 48 : 16
      let next = null
      if (isHoriz()) {
        if (event.key === 'ArrowLeft') next = state.splitSideW - step
        else if (event.key === 'ArrowRight') next = state.splitSideW + step
        else if (event.key === 'Home') next = SPLIT_W_DEFAULT
        if (next === null) return
        event.preventDefault()
        state.splitSideW = clampSplitW(next)
        applySplitWidth()
      } else {
        if (event.key === 'ArrowUp') next = state.sideW - step
        else if (event.key === 'ArrowDown') next = state.sideW + step
        else if (event.key === 'Home') next = SIDE_DEFAULT
        if (next === null) return
        event.preventDefault()
        state.sideW = Math.min(SIDE_MAX, Math.max(SIDE_MIN, next))
        applySideHeight()
      }
      save()
    })
  }


  // ---------------------------------------------------------------- 事件绑定

  $('refresh').onclick = guard(() => state.previewDir ? previewDirInStage(state.previewDir) : (state.file ? openFile(state.file.path) : (state.wholeDisk ? loadWholeDisk() : (state.path ? openDir(state.path) : loadWholeDisk()))))
  $('browse-refresh').onclick = guard(async () => {
    if (state.wholeDisk) {
      await loadWholeDisk()
      return
    }
    if (!state.path) return
    const keepFilter = state.filter
    await openDir(state.path)
    if (keepFilter && keepFilter !== 'all') {
      state.filter = keepFilter
      if (RECURSIVE_FILTERS.has(keepFilter)) void runCategoryFilter(keepFilter)
      else drawBrowse()
    }
  })
  $('browse-up').onclick = () => goUp()
  if ($('browse-head-up')) $('browse-head-up').onclick = () => goUp()
  // 隐藏项开关 + 表头排序 + 视图切换 + 类型筛选 + 顶栏开关
  $('browse-hidden').onclick = () => {
    state.showHidden = !state.showHidden
    if (state.wholeDisk) guard(() => loadWholeDisk())()
    else if (RECURSIVE_FILTERS.has(state.filter)) void runCategoryFilter(state.filter)
    else drawBrowse()
  }
  if ($('btn-view-list')) $('btn-view-list').onclick = () => {
    if (state.viewMode === 'list') return
    state.viewMode = 'list'
    try { localStorage.setItem('fm.viewMode', 'list') } catch {}
    saveUiState({ viewMode: 'list' })
    drawBrowse()
  }
  if ($('btn-view-grid')) $('btn-view-grid').onclick = () => {
    if (state.viewMode === 'grid') return
    state.viewMode = 'grid'
    try { localStorage.setItem('fm.viewMode', 'grid') } catch {}
    saveUiState({ viewMode: 'grid' })
    drawBrowse()
  }
  if ($('browse-filters')) {
    for (const btn of $('browse-filters').querySelectorAll('.filter-pill[data-filter]')) {
      btn.onclick = () => {
        const next = btn.dataset.filter || 'all'
        if (state.filter === next) return
        state.filter = next
        if (RECURSIVE_FILTERS.has(next)) {
          void runCategoryFilter(next)
        } else {
          clearFilterCache()
          drawBrowse()
        }
      }
    }
  }
  const toggleStash = () => {
    state.stashCollapsed = !state.stashCollapsed
    try { localStorage.setItem('fm.stashCollapsed', state.stashCollapsed ? '1' : '0') } catch {}
    saveUiState({ stashCollapsed: state.stashCollapsed })
    applyStashCollapsed()
  }
  if ($('btn-toggle-stash')) $('btn-toggle-stash').onclick = toggleStash
  if ($('btn-collapse-stash')) $('btn-collapse-stash').onclick = () => { if (!state.stashCollapsed) toggleStash() }
  if ($('btn-expand-stash')) $('btn-expand-stash').onclick = () => { if (state.stashCollapsed) toggleStash() }
  if ($('btn-toggle-split')) $('btn-toggle-split').onclick = () => {
    state.splitMode = state.splitMode === 'horizontal' ? 'vertical' : 'horizontal'
    try { localStorage.setItem('fm.splitMode', state.splitMode) } catch {}
    saveUiState({ splitMode: state.splitMode })
    applySplitMode()
  }
  for (const btn of $('browse-head').querySelectorAll('button[data-sort]')) {
    btn.onclick = () => {
      const k = btn.dataset.sort
      if (state.sortKey === k) state.sortDir = -state.sortDir
      else { state.sortKey = k; state.sortDir = 1 }
      if (state.wholeDisk) guard(() => loadWholeDisk())()
      else drawBrowse()
    }
  }
  // 「上一级」：在盘符根目录再退一级时回到全盘索引视图。
  $('up').onclick = () => goUp()
  $('recent-clear').onclick = guard(async () => { const row = await call('preview.forget'); state.recent = row.recent; drawSide() })
  if ($('open')) $('open').onclick = guard(() => openNativeFolder(false))
  if ($('index-rebuild')) $('index-rebuild').onclick = guard(async () => {
    const res = await call('index.rebuild', { force: true })
    if (res && res.status) state.indexStatus = res.status
    drawDriveBar()
    say('已开始后台重建全盘索引…')
  })
  if ($('pick-native')) $('pick-native').onclick = guard(async () => { await openNativeFolder(true); drawSide() })
  if ($('jump-cancel')) $('jump-cancel').onclick = () => { if ($('jump')) $('jump').hidden = true }
  $('fav-open').onclick = guard(async () => {
    const pop = $('fav-pop')
    if (pop.hidden) {
      // 每次打开前从后端刷新最新列表
      const row = await call('preview.favorites')
      state.favorites = row.favorites
      state.pinned = row.pinned
      drawFavPop()
      pop.hidden = false
    } else {
      pop.hidden = true
    }
  })
  $('fav-pin-btn').onclick = guard(togglePin)
  // 点击浮层外关闭（使用 contains 防止点到按钮内部 SVG 时误判）
  document.addEventListener('click', event => {
    const pop = $('fav-pop')
    const btn = $('fav-open')
    if (pop && !pop.hidden && !pop.contains(event.target) && !(btn && btn.contains(event.target))) {
      pop.hidden = true
    }
  })
  if ($('jump-form')) $('jump-form').onsubmit = event => {
    event.preventDefault()
    const value = $('jump-input').value.trim()
    if (!value) return
    if ($('jump')) $('jump').hidden = true
    guard(() => openPath(value))()
  }

  // ---------------------------------------------------------------- 全局文件搜索
  // 固定当前文件夹按钮右侧的搜索框：停止输入 350ms 或回车后，检索所有已添加磁盘/根目录的文件。
  let searchTimer = null
  let searchSeq = 0

  function twoUp(dir) {
    const parts = String(dir || '').split(/[\\/]+/).filter(Boolean)
    if (parts.length <= 2) return parts.join('\\')
    return '…\\' + parts.slice(-2).join('\\')
  }

  function drawSearchResults(query, row) {
    const view = clear($('view'))
    const count = row ? row.results.length : 0
    let headText
    if (row && row.source === 'arke-index') {
      headText = `搜索「${query}」：全盘命中 ${row.total} 项，显示 ${count} 项（方案 A 索引 · ${row.elapsedMs || 0}ms）`
    } else if (row && row.source === 'everything') {
      headText = `搜索「${query}」：找到 ${count} 项（Everything 索引，共匹配 ${row.total} 项）`
      if (row.truncated) headText += `，仅显示前 ${count} 项`
    } else {
      headText = `搜索「${query}」：找到 ${count} 项（扫描 ${row ? row.scanned : 0} 个文件）`
      if (row && row.truncated) headText += row.timedOut ? '，已达时间上限，结果可能不全' : '，已达数量上限，结果可能不全'
    }
    view.append(el('div', { class: 'search-head' }, [el('span', { text: headText })]))
    if (!row || !count) {
      view.append(el('p', { class: 'empty', text: row && row.scanned ? '没有匹配的文件' : '没有可搜索的磁盘或目录' }))
      return
    }
    const list = el('div', { class: 'filelist search-list' })
    for (const item of row.results) {
      list.append(el('button', {
        type: 'button', class: 'srow',
        title: item.path,
        onclick: guard(async () => {
          $('search-input').value = ''
          $('search-clear').hidden = true
          await openPath(item.path)
        }),
      }, [
        el('span', { class: 'si' }, [Icons.fileIcon(item.name, !!item.isDir, 15)]),
        el('span', { class: 'nm', text: item.name }),
        el('span', { class: 'dt', text: twoUp(item.dir) }),
        el('span', { class: 'sz', text: item.isDir ? '文件夹' : bytes(item.size) }),
      ]))
    }
    view.append(list)
  }

  function wireSearch() {
    const box = $('search-input')
    const clearBtn = $('search-clear')
    if (!box) return
    const run = async () => {
      const query = box.value.trim()
      if (clearBtn) clearBtn.hidden = !query
      if (!query) {
        // 清空搜索：恢复全盘或当前目录/文件视图
        if (state.wholeDisk) guard(() => loadWholeDisk())()
        else if (state.file) guard(() => openFile(state.file.path))()
        else if (state.path) guard(() => openDir(state.path))()
        else drawDir()
        return
      }
      if (state.wholeDisk) {
        guard(() => loadWholeDisk())()
        return
      }
      const seq = ++searchSeq
      say('正在搜索…')
      bad('')
      try {
        const row = await call('preview.search', { query })
        if (seq !== searchSeq) return
        say('')
        drawSearchResults(query, row)
      } catch (error) {
        if (seq !== searchSeq) return
        say('')
        bad(error && error.message ? error.message : String(error))
      }
    }
    box.addEventListener('input', () => {
      const query = box.value.trim()
      if (clearBtn) clearBtn.hidden = !query
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null }
      if (!query) { run(); return }
      searchTimer = setTimeout(() => { searchTimer = null; run() }, 350)
    })
    box.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); if (searchTimer) { clearTimeout(searchTimer); searchTimer = null } run() }
      else if (event.key === 'Escape') { box.value = ''; if (clearBtn) clearBtn.hidden = true; run() }
    })
    if (clearBtn) clearBtn.onclick = () => { box.value = ''; clearBtn.hidden = true; run() }
  }

  // ---------------------------------------------------------------- 启动

  async function bootPreview() {
    wireDirPick()
    const row = await call('preview.roots')
    state.roots = row.roots || []
    state.recent = row.recent || []
    state.home = row.home || ''
    state.favorites = row.favorites || []
    state.pinned = row.pinned || []
    // 合并页：预览区固定双栏（左文件夹树 + 右预览），不接受后端 single。
    state.layout = 'double'
    document.body.dataset.layout = 'double'
    if (Number.isFinite(row.sideW)) state.sideW = row.sideW
    // 从后端 prefs.json 恢复完整 UI 状态（解决沙箱 iframe 销毁/重建后收起暂存区与上次页签全部丢失的问题）
    const ui = row.uiState && typeof row.uiState === 'object' ? row.uiState : null
    if (ui) {
      if (typeof ui.stashCollapsed === 'boolean') state.stashCollapsed = ui.stashCollapsed
      if (ui.viewMode === 'list' || ui.viewMode === 'grid') state.viewMode = ui.viewMode
      if (ui.splitMode === 'horizontal' || ui.splitMode === 'vertical') state.splitMode = ui.splitMode
      if (Number.isFinite(ui.splitSideW) && ui.splitSideW > 0) state.splitSideW = clampSplitW(ui.splitSideW)
      if (Number.isFinite(ui.stashW) && ui.stashW > 0) state.stashW = clampFm(ui.stashW)
      applyStashCollapsed()
      applySplitMode()
      applyFmWidth()
      if (ui.portsSubview && window.FmPortsUI && typeof window.FmPortsUI.setInitialSubview === 'function') {
        window.FmPortsUI.setInitialSubview(ui.portsSubview)
      }
      if (ui.agentSubview && window.FmAgentUI && typeof window.FmAgentUI.setInitialSubview === 'function') {
        window.FmAgentUI.setInitialSubview(ui.agentSubview)
      }
      if (ui.activeMode && ui.activeMode !== 'files') {
        switchMode(ui.activeMode, { persist: false })
      }
    }
    drawSide()
    updatePinBtn()
    // 改造 2 + 方案 A：拉取本机所有盘符与全盘索引状态，启动直接落入首个盘符（后台持续维护全盘索引供搜索）
    const [drivesRow, statusRow] = await Promise.all([
      call('index.drives').catch(() => null),
      call('index.status').catch(() => null),
    ])
    if (drivesRow && Array.isArray(drivesRow.drives)) state.drives = drivesRow.drives
    if (statusRow && statusRow.status) state.indexStatus = statusRow.status
    drawDriveBar()
    // 盘符栏支持鼠标滚轮横向滚动，配合下方滑动条体验更顺滑
    const dbar = $('drive-bar')
    if (dbar && !dbar.dataset.wheelBound) {
      dbar.dataset.wheelBound = '1'
      dbar.addEventListener('wheel', ev => {
        if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          dbar.scrollLeft += ev.deltaY
          ev.preventDefault()
        }
      }, { passive: false })
    }
    if (indexPollTimer) clearInterval(indexPollTimer)
    indexPollTimer = setInterval(() => { void pollIndexStatus() }, 2500)

    // 优先恢复上次浏览的文件或目录（ui.lastPath -> recent[0] -> 父目录 -> 首个盘符 -> home），
    // 确保 Atoll 收起后再次进入 filemgr 时回到刚才在 E 盘等位置打开的文件/目录，而不是重置回 C 盘。
    const firstDrive = (state.drives[0] && state.drives[0].root)
      || (state.roots.find(r => /^[A-Za-z]:\\?$/.test(r.path))?.path)
      || state.home
    const last = (ui && ui.lastPath) || state.recent[0] || ''
    const cands = [last, last ? dirOf(last) : '', firstDrive, state.home, state.roots[0]?.path || '']
      .filter((v, i, arr) => v && arr.indexOf(v) === i)

    let opened = false
    for (const target of cands) {
      try {
        await openPath(target)
        opened = true
        break
      } catch { /* 上次路径不可访问时自动回退下一候选 */ }
    }
    if (opened) {
      // 同步高亮对应盘符，并在盘符栏中滚到可见位置
      syncActiveTab(state.path || (state.file && state.file.path) || '')
      const activeChip = $('drive-bar')?.querySelector('.drive-chip.active')
      if (activeChip && typeof activeChip.scrollIntoView === 'function') {
        activeChip.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      }
      // 若上次停留在单击预览某个子文件夹的状态，一并无缝恢复预览区
      const lastPreviewDir = ui && ui.lastPreviewDir
      if (lastPreviewDir && !state.file && state.path) {
        try { await previewDirInStage(lastPreviewDir) } catch { /* 文件夹已不存在则保持当前目录 */ }
      }
    } else {
      clear($('view')).append(el('p', { class: 'note', text: '没有可访问的磁盘。' }))
      say('就绪')
    }
  }


  const fail = message => { const n = $('error'); if (n) n.textContent = message }

  // ================================================================ 文件暂存（原 stash.js 逻辑）


  // 简易文件类型图标：目录 / 图片 / 音视频 / 压缩包 / 文本代码 / 兜底
  const ICONS = [
    [/^(png|jpg|jpeg|gif|webp|svg|bmp|ico)$/, '🖼️'],
    [/^(mp3|wav|flac|ogg|m4a)$/, '🎵'],
    [/^(mp4|mkv|avi|mov|webm)$/, '🎬'],
    [/^(zip|7z|rar|tar|gz)$/, '🗜️'],
    [/^(js|mjs|ts|py|json|md|txt|html|css|c|cpp|h|rs|go|java|sh|yml|yaml|toml)$/, '📄'],
  ]
  const iconOf = item => {
    if (item.kind === 'dir' || item.kind === 'folder') return '📁'
    const ext = extOf(item.name)
    for (const [re, ico] of ICONS) if (re.test(ext)) return ico
    return '📃'
  }
  // DownloadURL 的 mime：按扩展名给个粗略值，宿主资源管理器主要消费文件名与 URL。
  const MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    pdf: 'application/pdf', zip: 'application/zip', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
    mp3: 'audio/mpeg', mp4: 'video/mp4', txt: 'text/plain', md: 'text/markdown',
    json: 'application/json', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html',
  }
  const mimeOf = item => MIME[extOf(item.name)] || 'application/octet-stream'


  // ---------------------------------------------------------------- 桥封装（照抄 page/page.js 的 call()）


  // 允许失败的业务调用（拖入合并时逐条容错用）
  const callSoft = async (method, params = {}) => {
    try { return await call(method, params) } catch (error) { return { ok: false, error: error.message } }
  }

  const toast = message => {
    // 轻量提示：复用页脚，2.6s 后自动恢复
    const foot = $('foot')
    foot.textContent = message
    clearTimeout(toast.t)
    toast.t = setTimeout(() => { foot.textContent = footerText() }, 2600)
  }
  const footerText = () => {
    const n = state.items.length
    const s = state.selected.size
    return n ? `共 ${n} 项${s ? `，已选 ${s} 项` : ''}` : ''
  }

  const reportHeight = () => {
    // 固定双栏：宿主 onLayout 只有 layout==='double' 才会把扩展页放宽（EXT_WIDE_W=1280）。
    const layout = 'double'
    const api = bridge()
    if (api && typeof api.setLayout === 'function') {
      try { api.setLayout(layout) } catch { /* 宿主不可用时忽略 */ }
      return
    }
    try { parent.postMessage({ type: 'atoll:layout', height: document.documentElement.scrollHeight, layout }, '*') } catch { /* 宿主不可用时忽略 */ }
  }

  // ---------------------------------------------------------------- 数据

  const refresh = async () => {
    const row = await call('stash.list')
    state.items = row.items || []
    state.groups = row.groups || []
    // 选中项里已不存在的去掉
    const alive = new Set(state.items.map(i => i.id))
    for (const id of [...state.selected]) if (!alive.has(id)) state.selected.delete(id)
    // 当前视图被删组时回到全部
    if (state.view !== 'all' && state.view !== '' && !state.groups.includes(state.view)) state.view = 'all'
    draw()
  }
  const redraw = () => { draw() }

  const visibleItems = () => state.items.filter(item => {
    if (state.view === 'all') { /* 全部 */ }
    else if (state.view === '') { if (item.group) return false }
    else if (item.group !== state.view) return false
    return true
  })

  const selectedItems = () => state.items.filter(i => state.selected.has(i.id))

  // ---------------------------------------------------------------- 渲染

  const draw = () => {
    drawList()
    drawMoveSelect()
    updateToolbar()
    const total = state.items.length
    const badge = $('stash-count-badge')
    if (badge) badge.textContent = String(total)
    const railCnt = $('stash-rail-count')
    if (railCnt) railCnt.textContent = total > 99 ? '99+' : String(total)
    // 右侧文件列表也要跟着暂存项变化重绘：这样「已暂存」高亮/badge 才能即时反映
    try { drawBrowse() } catch { /* browse 尚未初始化时忽略 */ }
    const foot = $('foot')
    if (!foot.textContent || foot.textContent.startsWith('共 ')) foot.textContent = footerText()
    reportHeight()
  }

  // 折叠状态记忆：key = 分组名（未分组用 ''），收起时记 false。默认展开。
  const collapsed = new Map()
  const isCollapsed = key => collapsed.get(key) === true

  // 把「移动到组」下拉同步成当前分组列表
  const drawMoveSelect = () => {
    const sel = $('move-to'); if (!sel) return
    clear(sel)
    sel.append(el('option', { value: '', text: '（未分组）' }))
    for (const g of state.groups) sel.append(el('option', { value: g, text: g }))
    sel.value = state.view !== 'all' && state.groups.includes(state.view) ? state.view : ''
  }

  // 渲染整张列表：按分组拆成若干个可折叠的 <details>（参考 cost-meter 的「今日」标签）。
  // 每个分组头就是一条标签，带条目计数；点标签收起/展开该组。
  // state.view === 'all' 时显示全部分组；否则只显示选中的那一组（选中组强制展开）。
  const drawList = () => {
    const listEl = $('list')
    const savedStashTop = listEl.scrollTop
    const list = clear(listEl)
    const buckets = []
    const push = (key, label) => {
      if (state.view !== 'all' && String(state.view) !== key) return
      const items = state.items.filter(i => (key === '' ? !i.group : i.group === key))
      buckets.push({ key, label, items })
    }
    if (state.view === 'all' || state.view === '') push('', '未分组')
    for (const g of state.groups) push(g, g)

    const totalShown = buckets.reduce((n, b) => n + b.items.length, 0)
    $('empty').hidden = totalShown > 0 || buckets.length > 0

    const last = { idx: -1 }   // Shift 连选锚点（跨组按全局顺序）
    const flat = []            // 所有可见项顺序，供 Shift 连选
    buckets.forEach(b => b.items.forEach(i => flat.push(i)))

    for (const bucket of buckets) {
      const active = state.view !== 'all' && String(state.view) === bucket.key
      const det = el('details', { class: 'stash-group' + (active ? ' active' : '') })
      det.open = !isCollapsed(bucket.key)
      det.addEventListener('toggle', () => {
        collapsed.set(bucket.key, !det.open)
      })

      const summary = el('summary', {
        class: 'stash-tag' + (active ? ' active' : ''),
        dataset: { group: bucket.key },   // 供拖拽命中：拖到此标签上即高亮该组名并落入该分组
        title: `${bucket.label} · ${bucket.items.length} 项（点箭头/整条折叠；点右侧漏斗图标只在看本组与全部间切换）`,
      })
      // 单击整条标签 = 折叠/展开（summary 默认行为，不拦截）。
      // 切换视图交给独立的漏斗按钮，避免和折叠抢点击。
      const switchView = ev => {
        ev.preventDefault(); ev.stopPropagation()
        if (active) { state.view = 'all' }                    // 已是当前组 → 回到全部
        else { state.view = bucket.key === '' ? '' : bucket.key }  // 切到本组
        guard(draw)()
        drawMoveSelect()
      }
      summary.append(el('span', { class: 'stash-tag-dot' }))
      summary.append(el('span', { class: 'stash-tag-name', text: bucket.label }))
      summary.append(el('span', { class: 'stash-tag-count', text: `(${bucket.items.length})` }))
      // 组内「全选 / 取消」：只作用于本组条目；多组叠加互不影响（不 clear 其它组的选中）。
      // drawList 每次都重建，按钮状态直接从 state.selected 现算，天然同步。
      if (bucket.items.length) {
        const ids = bucket.items.map(i => i.id)
        const allOn = ids.every(id => state.selected.has(id))
        const toggleBucket = ev => {
          ev.preventDefault(); ev.stopPropagation()
          if (allOn) { for (const id of ids) state.selected.delete(id) }
          else { for (const id of ids) state.selected.add(id) }
          guard(draw)()
        }
        summary.append(el('span', {
          class: 'stash-tag-select' + (allOn ? ' all' : ''), role: 'button', tabindex: '0',
          'aria-pressed': String(allOn),
          title: allOn
            ? `取消全选「${bucket.label}」（${bucket.items.length} 项）`
            : `全选「${bucket.label}」（${bucket.items.length} 项，不影响其它分组已选）`,
          onclick: toggleBucket,
          onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') toggleBucket(ev) },
        }, allOn ? '取消' : '全选'))
      }
      // 筛选按钮：切换「只看本组 / 全部」。用文字而不是 ⌕/◉ 图标——
      // 图标在这个尺寸下根本认不出是干什么的（可读优先）。
      summary.append(el('span', {
        class: 'stash-tag-filter' + (active ? ' on' : ''), role: 'button', tabindex: '0',
        title: active ? `正在只看「${bucket.label}」，点击回到全部` : `只看「${bucket.label}」`,
        onclick: switchView,
        onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') switchView(ev) },
      }, active ? '看全部' : '只看'))
      if (bucket.key !== '') {
        summary.append(el('span', {
          class: 'stash-tag-del', role: 'button', tabindex: '0', title: `删除分组「${bucket.label}」（条目回到未分组）`,
          onclick: ev => { ev.preventDefault(); ev.stopPropagation(); guard(() => removeGroup(bucket.key))() },
          onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); guard(() => removeGroup(bucket.key))() } },
        }, '×'))
      }
      det.append(summary)

      if (!bucket.items.length) {
        det.append(el('p', { class: 'stash-group-empty', text: '这个分组还没有文件。' }))
      } else {
        for (const item of bucket.items) det.append(buildRow(item, flat.indexOf(item), flat, last))
      }
      list.append(det)
    }
    list.scrollTop = savedStashTop
  }

  // 构造单个暂存条目微卡片
  const buildRow = (item, idx, flat, last) => {
    const isDir = item.kind === 'dir' || item.kind === 'folder'
    const cat = Icons.fileCategory(item.name, isDir)
    const row = el('div', {
      class: 'row stash-card' + (state.selected.has(item.id) ? ' selected' : '') + (item.missing ? ' missing' : ''),
      role: 'option', 'aria-selected': String(state.selected.has(item.id)), draggable: 'true',
      dataset: { id: item.id }, title: item.path,
    })
    const icoWrap = el('span', { class: `ico ico-badge cat-${cat}` }, [Icons.fileIcon(item.name, isDir, 16)])
    const info = el('div', { class: 'stash-card-info' }, [
      el('span', { class: 'nm', text: item.name + (isDir ? '/' : '') }),
      el('span', { class: 'stash-card-sub' }, [
        item.missing
          ? el('span', { class: 'miss', text: '文件缺失' })
          : el('span', { class: 'note', text: isDir ? '文件夹' : (bytes(item.size) || extOf(item.name).toUpperCase() || '文件') }),
      ]),
    ])
    const actions = el('div', { class: 'stash-card-actions' }, [
      el('span', {
        class: 'stash-act-btn stash-preview-btn', role: 'button', tabindex: '0',
        title: '在右侧预览区打开', 'aria-label': '预览',
        onclick: ev => { ev.stopPropagation(); guard(() => previewStashItem(item))() },
        onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); guard(() => previewStashItem(item))() } },
      }, [Icons.uiIcon('eye', 13)]),
      el('span', {
        class: 'stash-act-btn', role: 'button', tabindex: '0',
        title: '复制完整路径', 'aria-label': '复制路径',
        onclick: ev => {
          ev.stopPropagation()
          guard(async () => { await call('stash.copy', { mode: 'path', ids: [item.id] }); toast('已复制路径') })()
        },
        onkeydown: ev => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault(); ev.stopPropagation()
            guard(async () => { await call('stash.copy', { mode: 'path', ids: [item.id] }); toast('已复制路径') })()
          }
        },
      }, [Icons.uiIcon('copy', 13)]),
      el('span', {
        class: 'stash-act-btn danger', role: 'button', tabindex: '0',
        title: '从暂存移除', 'aria-label': '移除',
        onclick: ev => {
          ev.stopPropagation()
          guard(async () => { await call('stash.remove', { ids: [item.id] }); state.selected.delete(item.id); await refresh() })()
        },
        onkeydown: ev => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault(); ev.stopPropagation()
            guard(async () => { await call('stash.remove', { ids: [item.id] }); state.selected.delete(item.id); await refresh() })()
          }
        },
      }, [Icons.uiIcon('close', 13)]),
    ])
    row.append(icoWrap, info, actions)

    row.onclick = event => {
      if (event.shiftKey && last.idx >= 0) {
        const [a, b] = [Math.min(last.idx, idx), Math.max(last.idx, idx)]
        state.selected.clear()
        for (let i = a; i <= b; i++) state.selected.add(flat[i].id)
      } else if (event.ctrlKey || event.metaKey) {
        state.selected.has(item.id) ? state.selected.delete(item.id) : state.selected.add(item.id)
        last.idx = idx
      } else {
        state.selected.clear()
        state.selected.add(item.id)
        last.idx = idx
      }
      draw()
    }
    row.ondblclick = guard(() => previewStashItem(item))
    row.addEventListener('mousedown', () => prefetchDragOut(item))
    row.addEventListener('pointerdown', () => prefetchDragOut(item))
    row.addEventListener('dragstart', event => startDragOut(event, item))
    row.addEventListener('dragend', () => endDragOut(item))
    return row
  }

  // 删除一个分组（条目回到未分组）
  const removeGroup = async name => {
    // 宿主 WebView2 里 window.confirm 会被拦掉（永远返回 false），
    // 导致点分组标签右侧的 × 完全没反应。这里不再确认：
    // 删除只是把条目放回「未分组」，不会丢文件，可以重新建组。
    await call('stash.group.remove', { name })
    collapsed.delete(name)
    if (state.view === name) state.view = 'all'
    say(`已删除分组「${name}」`)
    await refresh()
  }

  const updateToolbar = () => {
    const has = state.selected.size > 0
    for (const id of ['btn-copy-path', 'btn-copy-file', 'btn-remove']) $(id).disabled = !has
  }

  // ---------------------------------------------------------------- 拖出（DownloadURL 必须同步 setData）

  const prefetchDragOut = item => {
    if (state.dragCache.has(item.id)) return
    callSoft('stash.dragOut', { id: item.id }).then(row => {
      if (row && row.ok && row.url) state.dragCache.set(item.id, { url: row.url, name: row.name || item.name, mime: row.mime || mimeOf(item) })
      else toast('拖出失败：' + ((row && row.error) || '无法生成下载链接'))
    })
  }
  const startDragOut = (event, item) => {
    const cached = state.dragCache.get(item.id)
    event.dataTransfer.effectAllowed = 'copy'
    if (cached) {
      // 硬要求：dragstart 里同步 setData，URL 必须来自 mousedown 阶段预取的缓存
      event.dataTransfer.setData('DownloadURL', `${cached.mime}:${cached.name}:${cached.url}`)
      event.dataTransfer.setData('text/plain', item.path)
      event.dataTransfer.setData('text/uri-list', cached.url)
    } else {
      // 缓存没来得及：退化为只带纯文本路径
      event.dataTransfer.setData('text/plain', item.path)
      toast('正在准备拖出，请重新拖一次')
    }
  }
  const endDragOut = item => {
    state.dragCache.delete(item.id)
    callSoft('stash.closeDragOut', { id: item.id })
  }

  // ---------------------------------------------------------------- 拖入（宿主转发 fish:drag）

  window.addEventListener('message', event => {
    const data = event.data
    if (!data || (data.type !== 'atoll:drag' && data.type !== 'fish:drag')) return
    const stash = $('stash')
    if (data.phase === 'enter' || data.phase === 'over') {
      stash.classList.add('drag-over')
      $('drop-overlay').hidden = false
      return
    }
    if (data.phase === 'leave') {
      stash.classList.remove('drag-over')
      $('drop-overlay').hidden = true
      return
    }
    if (data.phase === 'drop') {
      stash.classList.remove('drag-over')
      $('drop-overlay').hidden = true
      const paths = Array.isArray(data.paths) ? data.paths : []
      if (!paths.length) return
      guard(async () => {
        const group = state.view === 'all' ? '' : state.view
        // 逐条加入，方便把失败的单独进 toast
        const results = await Promise.all(paths.map(p => callSoft('stash.add', { paths: [p], group })))
        let added = 0
        for (const r of results) {
          if (r && r.ok) added++
          else toast('加入暂存失败：' + ((r && r.error) || '未知错误'))
        }
        if (added) { say(`已加入 ${added} 项`); await refresh() }
        else fail('没有文件被加入暂存')
      })()
    }
  })

  // ---------------------------------------------------------------- 工具条动作

  const addPaths = async paths => {
    const group = state.view === 'all' ? '' : state.view
    const results = await Promise.all(paths.map(p => callSoft('stash.add', { paths: [p], group })))
    let added = 0
    for (const r of results) {
      if (r && r.ok) added++
      else toast('加入暂存失败：' + ((r && r.error) || '未知错误'))
    }
    if (added) { say(`已加入 ${added} 项`); await refresh() }
  }

  $('btn-add-files').onclick = guard(pickFilesToStash)
  $('btn-copy-path').onclick = guard(async () => {
    const items = selectedItems()
    await call('stash.copy', { mode: 'path', ids: items.map(i => i.id) })
    toast(`已复制 ${items.length} 条路径`)
  })
  $('btn-copy-file').onclick = guard(async () => {
    const items = selectedItems()
    await call('stash.copy', { mode: 'file', ids: items.map(i => i.id) })
    toast(`已复制 ${items.length} 个文件，可到资源管理器粘贴`)
  })
  $('btn-remove').onclick = guard(async () => {
    const items = selectedItems()
    await call('stash.remove', { ids: items.map(i => i.id) })
    state.selected.clear()
    say(`已移除 ${items.length} 项`)
    await refresh()
  })
  $('btn-select-all').onclick = () => {
    // 只切换「当前可见」条目，不再粗暴 clear —— 以免和分组标签上的组内全选互相冲突。
    const ids = visibleItems().map(i => i.id)
    if (!ids.length) return
    const all = ids.every(id => state.selected.has(id))
    if (all) for (const id of ids) state.selected.delete(id)
    else for (const id of ids) state.selected.add(id)
    draw()
  }

  // 分组操作
  // 新建组：不用 window.prompt —— WebView2 内嵌页面可能禁用/屏蔽 prompt（返回 null 或抛异常），
  // 那样 (prompt()||'').trim() 得到空串就会静默什么都不做，用户看到「点了没反应」。
  // 改成在工具条里就地展开一个输入框，回车/点确定创建，Esc/失焦取消。
  const openGroupInput = () => {
    const input = $('group-new-input')
    const okBtn = $('btn-group-new-ok')
    if (!input) return
    input.hidden = false
    if (okBtn) okBtn.hidden = false
    input.value = ''
    input.focus()
  }
  const closeGroupInput = () => {
    const input = $('group-new-input')
    const okBtn = $('btn-group-new-ok')
    if (input) { input.hidden = true; input.value = '' }
    if (okBtn) okBtn.hidden = true
  }
  const commitGroupInput = guard(async () => {
    const input = $('group-new-input')
    if (!input) return
    const name = (input.value || '').trim()
    if (!name) { closeGroupInput(); return }
    if (state.groups.includes(name)) { fail('分组已存在'); closeGroupInput(); return }
    closeGroupInput()
    await call('stash.group.add', { name })
    state.view = 'all'
    say(`已创建分组「${name}」`)
    await refresh()
  })
  $('btn-group-new').onclick = () => openGroupInput()
  if ($('btn-group-new-ok')) $('btn-group-new-ok').onclick = commitGroupInput
  if ($('group-new-input')) {
    const input = $('group-new-input')
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); commitGroupInput() }
      else if (event.key === 'Escape') { event.preventDefault(); closeGroupInput() }
    })
    // 失焦时：如果填了名字就提交，没填就收起（避免点「确定」时先触发 blur 导致重复）
    input.addEventListener('blur', () => {
      if (!(input.value || '').trim()) closeGroupInput()
    })
  }
  $('move-to').onchange = guard(async event => {
    const target = event.target.value
    const items = selectedItems()
    if (!items.length) { toast('先选中条目再移动'); return }
    await call('stash.move', { ids: items.map(i => i.id), group: target })
    say(`已移动 ${items.length} 项到「${target || '未分组'}」`)
    await refresh()
  })

  // ---------------------------------------------------------------- 启动

  // 互关联①：文件列表项 → 加入暂存。当前分组作为落点，加完刷新暂存列表。
  async function addToStash(target) {
    const group = state.view === 'all' ? '' : state.view
    const row = await callSoft('stash.add', { paths: [target], group })
    if (row && row.ok) {
      const added = Array.isArray(row.items) ? row.items.length : 1
      if (added) { say('已加入暂存'); await refresh() } else { toast('已在暂存中，或文件无法加入') }
    } else {
      fail('加入暂存失败：' + ((row && row.error) || '未知错误'))
    }
  }

  // 批量加入（框选后拖进暂存区走这一条）。
  // 后端 stash.add 本来就吃 paths 数组，所以只是把多行一次性递过去；
  // 逐个报告"加了几项/几项重复"，比只弹一个含糊的 toast 更好懂。
  // 通过系统「选择文件」对话框往暂存区添加文件：后端 pick-files.ps1 弹窗，这里轮询结果。
  async function pickFilesToStash() {
    const first = await call('stash.pickFiles', { title: '添加文件' })
    if (first && first.error) throw new Error(first.error)
    let done = null
    for (let i = 0; i < 900; i++) {           // 最长等 ~10 分钟，够用户慢慢翻
      await new Promise(r => setTimeout(r, 700))
      const row = await call('stash.pickResult')
      if (row && row.error) throw new Error(row.error)
      if (!row || row.pending) continue
      done = row
      break
    }
    if (!done || done.cancelled) return
    const paths = done.paths || []
    if (paths.length) await addManyToStash(paths)
  }

  async function addManyToStash(paths, group) {
    const list = (paths || []).filter(Boolean)
    if (!list.length) return
    // 显式传入的分组（拖到某个分组标签上）优先；未指定时回退到当前视图分组。
    const targetGroup = group === undefined ? (state.view === 'all' ? '' : state.view) : group
    const row = await callSoft('stash.add', { paths: list, group: targetGroup })
    if (row && row.ok) {
      const added = Array.isArray(row.items) ? row.items.length : 0
      const dup = list.length - added
      const head = added ? `已加入暂存 ${added} 项` : '这些都已经在暂存里了'
      say(dup > 0 && added > 0 ? `${head}，${dup} 项重复已跳过` : head)
      if (added) await refresh()
    } else {
      fail('加入暂存失败：' + ((row && row.error) || '未知错误'))
    }
  }

  // ================================================================ 框选 + 拖到暂存区

  // 指针状态机（对标 Arke marquee.rs）：
  // 1. 起点存为内容坐标（含 scrollTop/scrollLeft），支持框选拖出再缩回实时取消、滚轮/边缘自动滚动不丢项；
  // 2. 起手一次性缓存所有行的内容坐标盒，框选过程 0 次 getBoundingClientRect，rAF 合帧 + GPU translate3d，稳跑 120fps+；
  // 3. 支持 Ctrl 反转框选（Arke #1950）、Shift 区间连选、Ctrl+A 全选、Esc 取消本次框选；
  // 4. 在已选行上拖离列表自动无缝切为搬运拖拽到暂存区，纯点击绝不提前 capture，不干扰单击预览文件夹。
  function wireBrowseSelect() {
    const list = $('browse-list')
    const rubber = $('rubber')
    const stashCol = $('stash-col')
    const foot = $('browse-foot')
    if (!list || !rubber) return

    const THRESHOLD = 4
    const EDGE_ZONE = 38
    const MAX_SCROLL_PX = 22
    let mode = 'idle'
    let startClientX = 0, startClientY = 0
    let startContentX = 0, startContentY = 0
    let curClientX = 0, curClientY = 0
    let listBox = null            // 框选期间缓存的 #browse-list 视口矩形
    let rowCache = []             // [{ path, node, left, top, right, bottom }] 内容坐标
    let startRow = null
    let anchorPath = null         // Shift 区间连选锚点
    let pendingCollapsePath = null // 点在已多选项上时，若原地松手（未拖拽）则收拢为单选该项
    let baseSel = new Set()       // 框选/拖拽起点时的已选集合
    let toggleMode = false        // 按住 Ctrl 框选：反转扫到的项（Arke #1950）
    let shiftAddMode = false      // 按住 Shift 框选：累加
    let dragPaths = []
    let moved = false
    let suppressClick = false
    let ghost = null
    let dropGroup = undefined
    let rafId = 0
    let activePointerId = null

    // 底部轻量多选批量操作胶囊（仅在多选 >= 2 或框选完成后出现，不占平常空间）
    let selBar = $('browse-sel-bar')
    if (!selBar && foot) {
      selBar = el('span', { id: 'browse-sel-bar', class: 'browse-sel-bar', hidden: true }, [
        el('span', { id: 'browse-sel-count', class: 'browse-sel-count' }),
        el('button', {
          type: 'button', class: 'ghost tiny browse-sel-stash',
          title: '把当前框选的全部文件/文件夹批量加入左侧暂存栏',
          onclick: guard(async () => {
            const paths = Array.from(state.browseSel)
            if (!paths.length) return
            await addManyToStash(paths)
          }),
        }, [Icons.uiIcon('plus', 11), el('span', { text: '暂存已选' })]),
        el('button', {
          type: 'button', class: 'ghost tiny',
          title: '清除多选 (Esc)',
          text: '取消',
          onclick: () => {
            state.browseSel.clear()
    if ($('browse-sel-bar')) $('browse-sel-bar').hidden = true
            syncSelectionDom()
          },
        }),
      ])
      foot.append(selBar)
    }

    const getRows = () => Array.from(list.querySelectorAll('.row[data-path]'))

    const updateSelBar = () => {
      if (!selBar) return
      const n = state.browseSel.size
      if (n <= 1 && mode !== 'box') {
        selBar.hidden = true
        return
      }
      selBar.hidden = n === 0
      const cnt = $('browse-sel-count')
      if (cnt) cnt.textContent = `已选 ${n} 项`
    }

    // 仅 diff 真正发生变化的 DOM 节点，避免每帧无谓重绘全部行
    const syncSelectionDom = (nodes) => {
      const iter = nodes || getRows()
      for (const node of iter) {
        const p = node.dataset.path
        const want = state.browseSel.has(p)
        const has = node.classList.contains('sel')
        if (want !== has) {
          node.classList.toggle('sel', want)
          node.setAttribute('aria-selected', want ? 'true' : 'false')
        }
      }
      updateSelBar()
    }

    // 一次性缓存当前列表所有行的内容坐标（仅在进入框选时执行一次，零回流！）
    const buildRowCache = () => {
      listBox = list.getBoundingClientRect()
      const sl = list.scrollLeft
      const st = list.scrollTop
      rowCache = []
      for (const node of getRows()) {
        const r = node.getBoundingClientRect()
        rowCache.push({
          path: node.dataset.path,
          node,
          left: r.left - listBox.left + sl,
          top: r.top - listBox.top + st,
          right: r.right - listBox.left + sl,
          bottom: r.bottom - listBox.top + st,
        })
      }
    }

    const computeAndPaintBox = () => {
      if (mode !== 'box' || !listBox) return

      // 1. 边缘平滑自动滚动（对标 Arke marquee.rs：越靠近/超出边缘滚得越快）
      let dyScroll = 0
      if (curClientY < listBox.top + EDGE_ZONE) {
        const dist = (listBox.top + EDGE_ZONE) - curClientY
        dyScroll = -Math.min(MAX_SCROLL_PX, Math.max(2, dist * 0.36))
      } else if (curClientY > listBox.bottom - EDGE_ZONE) {
        const dist = curClientY - (listBox.bottom - EDGE_ZONE)
        dyScroll = Math.min(MAX_SCROLL_PX, Math.max(2, dist * 0.36))
      }
      if (dyScroll !== 0) {
        const prevTop = list.scrollTop
        list.scrollTop = prevTop + dyScroll
      }

      // 2. 计算内容坐标系下的精确选框（拖出再缩回立刻取消选中，滚出屏幕的项依然准确计算）
      const sl = list.scrollLeft
      const st = list.scrollTop
      const curContentX = Math.max(0, Math.min(list.scrollWidth, curClientX - listBox.left + sl))
      const curContentY = Math.max(0, Math.min(list.scrollHeight, curClientY - listBox.top + st))

      const cLeft = Math.min(startContentX, curContentX)
      const cRight = Math.max(startContentX, curContentX)
      const cTop = Math.min(startContentY, curContentY)
      const cBottom = Math.max(startContentY, curContentY)

      // 3. 把选框裁剪在 #browse-list 可视区域内并用 GPU translate3d 绘制（绝不溢出列表边界）
      const vLeft = Math.max(listBox.left, Math.min(listBox.right, listBox.left + cLeft - sl))
      const vRight = Math.max(listBox.left, Math.min(listBox.right, listBox.left + cRight - sl))
      const vTop = Math.max(listBox.top, Math.min(listBox.bottom, listBox.top + cTop - st))
      const vBottom = Math.max(listBox.top, Math.min(listBox.bottom, listBox.top + cBottom - st))
      const vW = Math.max(0, vRight - vLeft)
      const vH = Math.max(0, vBottom - vTop)

      rubber.style.transform = `translate3d(${Math.round(vLeft)}px, ${Math.round(vTop)}px, 0)`
      rubber.style.width = `${Math.round(vW)}px`
      rubber.style.height = `${Math.round(vH)}px`

      // 4. 纯数值相交判定（零 DOM 读操作）+ 支持 Ctrl 反转 / Shift 累加 / 普通替换
      const nextSel = toggleMode || shiftAddMode ? new Set(baseSel) : new Set()
      for (let i = 0; i < rowCache.length; i++) {
        const it = rowCache[i]
        const hit = !(it.right < cLeft || it.left > cRight || it.bottom < cTop || it.top > cBottom)
        if (!hit) continue
        if (toggleMode) {
          if (baseSel.has(it.path)) nextSel.delete(it.path)
          else nextSel.add(it.path)
        } else {
          nextSel.add(it.path)
        }
      }
      state.browseSel = nextSel
      for (let i = 0; i < rowCache.length; i++) {
        const it = rowCache[i]
        const want = nextSel.has(it.path)
        const has = it.node.classList.contains('sel')
        if (want !== has) {
          it.node.classList.toggle('sel', want)
          it.node.setAttribute('aria-selected', want ? 'true' : 'false')
        }
      }
      updateSelBar()
    }

    const startRaf = () => {
      if (rafId) return
      const tick = () => {
        rafId = 0
        if (mode !== 'box') return
        computeAndPaintBox()
        // 当鼠标持续按住且处在边缘自动滚动热区时持续驱动下一帧
        if (listBox && (curClientY < listBox.top + EDGE_ZONE || curClientY > listBox.bottom - EDGE_ZONE)) {
          rafId = requestAnimationFrame(tick)
        }
      }
      rafId = requestAnimationFrame(tick)
    }

    const reset = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
      if (activePointerId !== null) {
        try { list.releasePointerCapture(activePointerId) } catch { /* ignore */ }
        activePointerId = null
      }
      mode = 'idle'
      dragPaths = []
      startRow = null
      pendingCollapsePath = null
      rowCache = []
      listBox = null
      rubber.classList.remove('on')
      rubber.style.transform = ''
      rubber.style.width = ''
      rubber.style.height = ''
      delete document.body.dataset.boxing
      delete document.body.dataset.dragging
      if (ghost) { ghost.remove(); ghost = null }
      for (const node of list.querySelectorAll('.row.drag-src')) node.classList.remove('drag-src')
      if (stashCol) stashCol.classList.remove('drop-target')
      dropGroup = undefined
      for (const node of document.querySelectorAll('.stash-tag.drop-hover')) node.classList.remove('drop-hover')
      updateSelBar()
    }

    list.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      const target = event.target
      if (target.closest('.add')) return
      if (target.closest('#browse-head')) return

      mode = 'pending'
      moved = false
      startClientX = curClientX = event.clientX
      startClientY = curClientY = event.clientY
      startRow = target.closest('.row[data-path]')
      pendingCollapsePath = null

      const ctrl = event.ctrlKey || event.metaKey
      const shift = event.shiftKey
      toggleMode = ctrl
      shiftAddMode = shift && !ctrl

      // 记录按下前的选择基准（Ctrl 反转框选时以按下前为准，避免先翻转起点行再被框选二次翻转）
      baseSel = new Set(state.browseSel)

      if (startRow) {
        const path = startRow.dataset.path
        if (shift && anchorPath) {
          // Shift 区间连选：从锚点行到当前行全部选中
          const all = getRows()
          const aIdx = all.findIndex(n => n.dataset.path === anchorPath)
          const bIdx = all.findIndex(n => n.dataset.path === path)
          if (aIdx >= 0 && bIdx >= 0) {
            const [lo, hi] = aIdx <= bIdx ? [aIdx, bIdx] : [bIdx, aIdx]
            const next = ctrl ? new Set(state.browseSel) : new Set()
            for (let i = lo; i <= hi; i++) next.add(all[i].dataset.path)
            state.browseSel = next
            syncSelectionDom(all)
            suppressClick = true
            setTimeout(() => { suppressClick = false }, 0)
            baseSel = new Set(state.browseSel)
            return
          }
        }
        if (ctrl) {
          if (state.browseSel.has(path)) state.browseSel.delete(path)
          else state.browseSel.add(path)
          anchorPath = path
          syncSelectionDom()
          // Ctrl 单击只切换选中态，不误触发进目录/打开文件
          suppressClick = true
          setTimeout(() => { suppressClick = false }, 0)
        } else {
          if (!state.browseSel.has(path)) {
            state.browseSel = new Set([path])
            syncSelectionDom()
          } else if (state.browseSel.size > 1) {
            // 先保留多选以支持直接拖走；若原地松手未拖拽，则在 finish() 里立刻取消其余框选、收拢为单选此项
            pendingCollapsePath = path
          }
          anchorPath = path
        }
      } else if (!ctrl && !shift) {
        state.browseSel = new Set()
        baseSel = new Set()
        syncSelectionDom()
      }
      // 纯点击不立刻 setPointerCapture，确保行的 click（单击文件夹预览）100% 正常触发
    })

    // 框选期间滚轮滚动列表时，实时重算选框与相交行
    list.addEventListener('scroll', () => {
      if (mode === 'box') startRaf()
    }, { passive: true })

    list.addEventListener('pointermove', event => {
      if (mode === 'idle') return
      curClientX = event.clientX
      curClientY = event.clientY
      const dx = curClientX - startClientX
      const dy = curClientY - startClientY

      if (!moved) {
        if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return
        moved = true
        buildRowCache()
        startContentX = startClientX - listBox.left + list.scrollLeft
        startContentY = startClientY - listBox.top + list.scrollTop
        mode = 'box'
        document.body.dataset.boxing = 'true'
        rubber.classList.add('on')
        activePointerId = event.pointerId
        try { list.setPointerCapture(event.pointerId) } catch { /* ignore */ }
      }

      // 若起手落在已选行且指针移出列表区域 → 无缝切换为搬运到暂存区
      const inside = listBox && (
        curClientX >= listBox.left && curClientX <= listBox.right &&
        curClientY >= listBox.top && curClientY <= listBox.bottom
      )
      if (mode === 'box' && !inside && startRow && (baseSel.size || state.browseSel.size)) {
        const carry = baseSel.size ? baseSel : state.browseSel
        if (carry.size) {
          mode = 'drag'
          if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
          state.browseSel = new Set(carry)
          syncSelectionDom()
          dragPaths = Array.from(state.browseSel)
          delete document.body.dataset.boxing
          rubber.classList.remove('on')
          rubber.style.transform = ''
          rubber.style.width = ''
          rubber.style.height = ''
          document.body.dataset.dragging = 'true'
          for (const node of getRows()) {
            if (state.browseSel.has(node.dataset.path)) node.classList.add('drag-src')
          }
          ghost = el('div', { class: 'drag-ghost', text: dragPaths.length > 1 ? `搬运 ${dragPaths.length} 项` : '搬运到暂存区' })
          document.body.append(ghost)
        }
      }

      if (mode === 'box') {
        startRaf()
      } else if (mode === 'drag' && ghost) {
        ghost.style.transform = `translate3d(${Math.round(curClientX + 14)}px, ${Math.round(curClientY + 14)}px, 0)`
        const under = document.elementFromPoint(curClientX, curClientY)
        const over = stashCol && under?.closest('#stash-col')
        if (stashCol) stashCol.classList.toggle('drop-target', !!over)
        const hitTag = under && under.closest('.stash-tag[data-group]')
        dropGroup = hitTag ? hitTag.dataset.group : undefined
        for (const node of document.querySelectorAll('.stash-tag.drop-hover')) node.classList.remove('drop-hover')
        if (hitTag) hitTag.classList.add('drop-hover')
      }
      event.preventDefault()
    })

    const finish = async event => {
      if (mode === 'idle') return
      const was = mode
      const wasMoved = moved
      const collapseTo = pendingCollapsePath
      const paths = dragPaths.slice()
      const group = dropGroup
      const dropped = was === 'drag' && !!(
        stashCol && document.elementFromPoint(event.clientX, event.clientY)?.closest('#stash-col')
      )
      if (was === 'box') computeAndPaintBox()
      if (!wasMoved && collapseTo) {
        // 原地单击了已框选中的某一项：取消多选框选状态，只保留当前单击项
        state.browseSel = new Set([collapseTo])
        syncSelectionDom()
      }
      if (wasMoved) {
        suppressClick = true
        setTimeout(() => { suppressClick = false }, 0)
      }
      reset()
      if (dropped && paths.length) await addManyToStash(paths, group)
    }

    list.addEventListener('pointerup', event => { void finish(event) })
    list.addEventListener('pointercancel', () => { reset() })

    // Esc 取消正在进行的框选或清空多选；Ctrl+A 全选当前列表（输入框聚焦时不劫持）
    document.addEventListener('keydown', event => {
      if (activeMode !== 'files') return
      const tag = (document.activeElement && document.activeElement.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (event.key === 'Escape') {
        if (mode === 'box') {
          state.browseSel = new Set(baseSel)
          reset()
          syncSelectionDom()
          event.preventDefault()
        } else if (state.browseSel.size > 0) {
          state.browseSel.clear()
    if ($('browse-sel-bar')) $('browse-sel-bar').hidden = true
          syncSelectionDom()
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        const all = getRows()
        if (!all.length) return
        event.preventDefault()
        state.browseSel = new Set(all.map(n => n.dataset.path))
        syncSelectionDom(all)
      }
    })

    list.addEventListener('click', event => {
      if (!suppressClick) return
      suppressClick = false
      event.preventDefault()
      event.stopPropagation()
    }, true)
  }
  // 互关联②：暂存项 → 在右侧预览区打开。目录则打开该目录，文件则预览。
  async function previewStashItem(item) {
    if (item.missing) { toast('文件缺失，无法预览'); return }
    try {
      if (activeMode !== 'files') switchMode('files')
      await openPath(item.path)
    } catch (error) {
      fail('预览失败：' + (error && error.message ? error.message : String(error)))
    }
  }

  async function bootStash() {
    say('正在加载…')
    await refresh()
    say('就绪')
  }


  // ================================================================ 外层分隔条（暂存栏 | 预览区）
  // 与内层 #split 同一套「起点 + 位移」算法：宽度 = 起点宽 + (当前X - 起点X)。
  // 用 --stash-w 控制左栏宽度并持久化到 localStorage（外层不做后端命令，简单可靠）。

  const FM_MIN = 200, FM_MAX = 640, FM_DEFAULT = 300
  const clampFm = n => (!Number.isFinite(n) ? FM_DEFAULT : Math.min(FM_MAX, Math.max(FM_MIN, n)))
  const applyFmWidth = () => {
    document.documentElement.style.setProperty('--stash-w', state.stashW + 'px')
    const sp = $('fmsplit'); if (sp) sp.setAttribute('aria-valuenow', String(state.stashW))
  }
  const saveFm = () => {
    try { localStorage.setItem('fm.stashW', String(state.stashW)) } catch { /* 存储不可用时忽略 */ }
    saveUiState({ stashW: state.stashW })
  }

  function wireFmSplit() {
    try {
      const saved = Number(localStorage.getItem('fm.stashW'))
      if (Number.isFinite(saved) && saved > 0) state.stashW = clampFm(saved)
    } catch { /* 忽略 */ }
    applyFmWidth()
    const split = $('fmsplit')
    if (!split) return
    let dragging = false, startX = 0, startW = 0
    const down = event => {
      if (event.button !== undefined && event.button !== 0) return
      dragging = true; startX = event.clientX; startW = state.stashW
      split.setPointerCapture?.(event.pointerId)
      split.dataset.dragging = 'true'; document.body.dataset.resizing = 'true'
      event.preventDefault()
    }
    const move = event => {
      if (!dragging) return
      state.stashW = clampFm(startW + (event.clientX - startX))
      applyFmWidth()
    }
    const stop = () => {
      if (!dragging) return
      dragging = false; delete split.dataset.dragging; delete document.body.dataset.resizing
      saveFm()
    }
    split.addEventListener('pointerdown', down)
    split.addEventListener('pointermove', move)
    split.addEventListener('pointerup', stop)
    split.addEventListener('pointercancel', stop)
    split.addEventListener('lostpointercapture', stop)
    split.addEventListener('dblclick', () => { state.stashW = FM_DEFAULT; applyFmWidth(); saveFm() })
    split.addEventListener('keydown', event => {
      const step = event.shiftKey ? 48 : 16
      let next = null
      if (event.key === 'ArrowLeft') next = state.stashW - step
      else if (event.key === 'ArrowRight') next = state.stashW + step
      else if (event.key === 'Home') next = FM_DEFAULT
      if (next === null) return
      event.preventDefault()
      state.stashW = clampFm(next); applyFmWidth(); saveFm()
    })
  }

  // ================================================================ 外观设置（对标官方插件 atoll.clash / atoll.magpie）
  // 统一词汇与坐标：背景图片（自动压缩至 ≤ 1.5 MiB）+ 底图遮挡 + 分区域液态玻璃（跟随/关闭/轻透/均衡/全透微模糊/自定义）+ 字体颜色（跟随/自定义/深色单独设置）。
  const GLASS_PRESETS = { follow: '跟随', off: '关闭', light: '轻透', balanced: '均衡', clear: '全透微模糊', custom: '自定义' }
  const GLASS_REGIONS = [
    ['main', '主面与卡片', '暂存栏、预览工作区与内容卡片'],
    ['overlay', '浮层与弹窗', '常用文件夹浮层与目录选择器（高磨砂隔离）'],
    ['control', '控件与胶囊', '按钮、输入框、标签页与下拉'],
  ]
  const WALL_MAX_DATA = 1536 * 1024
  const WALL_FITS = { cover: '铺满裁切', contain: '完整显示' }
  const DEFAULT_WALL = { fit: 'cover', scale: 100, x: 0, y: 0 }
  const clampLookNum = (v, lo, hi, fb) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fb }
  const wallOf = raw => {
    const w = raw && typeof raw === 'object' ? raw : {}
    return {
      fit: w.fit === 'contain' ? 'contain' : 'cover',
      scale: clampLookNum(w.scale, 50, 300, 100),
      x: clampLookNum(w.x, -100, 100, 0),
      y: clampLookNum(w.y, -100, 100, 0),
    }
  }
  const fmtSignedPct = n => (n > 0 ? `+${n}%` : `${n}%`)
  let look = null, lookErr = '', lookSeq = 0, lookZonesOpen = false, lookOpen = false, lookWallMock = true
  let wallNatural = { w: 0, h: 0 }, wallWheelTimer = null
  let dockTheme = null
  try { dockTheme = bridge()?.theme?.current?.() ?? null } catch { dockTheme = null }

  function viewportAspect() {
    const vw = Math.max(320, document.documentElement?.clientWidth || 1280)
    const vh = Math.max(320, document.documentElement?.clientHeight || 900)
    return { vw, vh, ratio: vw / vh }
  }

  function syncWallFit() {
    const w = wallOf(look?.wall)
    const { vw, vh, ratio: boxRatio } = viewportAspect()
    const nw = wallNatural.w, nh = wallNatural.h
    let fitClass = 'fit-w'
    if (nw > 0 && nh > 0) {
      const imgRatio = nw / nh
      if (w.fit === 'contain') fitClass = imgRatio >= boxRatio ? 'fit-w' : 'fit-h'
      else fitClass = imgRatio >= boxRatio ? 'fit-h' : 'fit-w'
    }
    const bgImg = $('fm-wall-img')
    if (bgImg) {
      bgImg.classList.toggle('fit-w', fitClass === 'fit-w')
      bgImg.classList.toggle('fit-h', fitClass === 'fit-h')
    }
    const pane = $('look-pane')
    if (pane) {
      const stage = pane.querySelector('.wall-preview-stage')
      if (stage) stage.style.aspectRatio = `${vw} / ${vh}`
      const pImg = pane.querySelector('.wall-preview-img')
      if (pImg) {
        pImg.classList.toggle('fit-w', fitClass === 'fit-w')
        pImg.classList.toggle('fit-h', fitClass === 'fit-h')
      }
    }
  }

  function applyWallTransform(rawWall) {
    const w = wallOf(rawWall)
    const style = document.documentElement?.style
    if (style) {
      style.setProperty('--g-wall-scale', (w.scale / 100).toFixed(3))
      style.setProperty('--g-wall-x', `${w.x}%`)
      style.setProperty('--g-wall-y', `${w.y}%`)
    }
    syncWallFit()
  }

  function syncWallControls(rawWall) {
    const pane = $('look-pane')
    if (!pane) return
    const w = wallOf(rawWall)
    const map = { 'wall-scale': [w.scale, `${w.scale}%`], 'wall-x': [w.x, fmtSignedPct(w.x)], 'wall-y': [w.y, fmtSignedPct(w.y)] }
    for (const [k, [val, label]] of Object.entries(map)) {
      const inp = pane.querySelector(`input[data-look-key="${k}"]`)
      if (inp) {
        inp.value = String(val)
        const out = inp.parentElement?.querySelector('output')
        if (out) out.textContent = label
      }
    }
    const hud = pane.querySelector('.wall-preview-hud')
    if (hud) hud.textContent = `${w.scale}% · X ${fmtSignedPct(w.x)} · Y ${fmtSignedPct(w.y)}`
    const resetBtn = pane.querySelector('[data-wall-reset="1"]')
    if (resetBtn) resetBtn.disabled = (w.fit === 'cover' && w.scale === 100 && w.x === 0 && w.y === 0)
  }

  const bgWallImgEl = $('fm-wall-img')
  if (bgWallImgEl) {
    bgWallImgEl.onload = () => {
      if (bgWallImgEl.naturalWidth > 0 && bgWallImgEl.naturalHeight > 0) {
        wallNatural = { w: bgWallImgEl.naturalWidth, h: bgWallImgEl.naturalHeight }
        syncWallFit()
      }
    }
  }

  function resolvedDockGlass() {
    const ds = document.documentElement?.dataset
    const g = dockTheme?.appearance?.glass
    const enabled = !!(g?.enabled || dockTheme?.dockMode === 'glass' || ds?.dockGlass === '1')
    if (!enabled) return { enabled: false, main: { fill: 100, blur: 0 }, overlay: { fill: 100, blur: 0 }, control: { fill: 100, blur: 0 } }
    return {
      enabled: true,
      main: { fill: clampLookNum(g?.cardOp ?? g?.surfaceOp, 0, 100, 32), blur: clampLookNum(g?.cardBlur ?? g?.surfaceBlur, 0, 40, 18) },
      overlay: { fill: clampLookNum(g?.overlayOp, 0, 100, 84), blur: clampLookNum(g?.overlayBlur, 0, 40, 22) },
      control: { fill: clampLookNum(g?.controlOp, 0, 100, 26), blur: clampLookNum(g?.controlBlur, 0, 40, 10) },
    }
  }

  function activeFontPair(a) {
    if (!a || a.fontFollow) return { text: '', dim: '' }
    const isDark = document.documentElement?.dataset?.dockTheme !== 'light'
    return (a.fontDarkOn && isDark) ? (a.fontDark || {}) : (a.font || {})
  }

  function applyLook() {
    const a = look
    if (!a) return
    const docEl = document.documentElement, style = docEl?.style
    const hasWall = !!a.wallpaper
    const wall = wallOf(a.wall)
    if (style) {
      style.setProperty('--g-veil', `${a.veil}%`)
      style.setProperty('--g-wall', hasWall ? `url("${a.wallpaper}")` : 'none')
    }
    document.body?.toggleAttribute?.('data-has-wall', hasWall)
    const wallLayer = $('fm-wall-layer')
    const wallImg = $('fm-wall-img')
    if (wallLayer && wallImg) {
      wallLayer.hidden = !hasWall
      if (hasWall) {
        if (wallImg.getAttribute('src') !== a.wallpaper) {
          wallNatural = { w: 0, h: 0 }
          wallImg.src = a.wallpaper
        } else if (wallImg.naturalWidth > 0 && wallImg.naturalHeight > 0) {
          wallNatural = { w: wallImg.naturalWidth, h: wallImg.naturalHeight }
        }
      } else {
        wallNatural = { w: 0, h: 0 }
        wallImg.removeAttribute('src')
      }
    }
    applyWallTransform(wall)
    const following = a.glass?.preset === 'follow'
    const dockG = following ? resolvedDockGlass() : null
    const effMain = following ? dockG.main : a.glass.main
    const glassActive = following
      ? dockG.enabled
      : GLASS_REGIONS.some(([id]) => (a.glass[id]?.fill ?? 100) < 100 || (a.glass[id]?.blur ?? 0) > 0)
    const isClear = glassActive && effMain.fill <= 15
    const isDark = docEl?.dataset?.dockTheme !== 'light'
    const fb = document.body?.style
    if (fb) {
      if (a.fontFollow) {
        fb.removeProperty('--dock-text')
        fb.removeProperty('--dock-muted')
      } else {
        const pair = activeFontPair(a)
        const effText = pair.text || (isClear ? (isDark ? '#f8fafc' : '#0f172a') : '')
        const effDim = pair.dim || (isClear ? (isDark ? '#cbd5e1' : '#475569') : '')
        for (const [k, v] of [['--dock-text', effText], ['--dock-muted', effDim]]) {
          if (v) fb.setProperty(k, v)
          else fb.removeProperty(k)
        }
      }
    }
    if (docEl?.dataset) {
      if (following && dockG.enabled && !a.wallpaper) docEl.dataset.followDockGlass = '1'
      else delete docEl.dataset.followDockGlass
      if (glassActive) docEl.dataset.fmGlass = '1'
      else delete docEl.dataset.fmGlass
      if (isClear && isDark) docEl.dataset.fmClear = '1'
      else delete docEl.dataset.fmClear
    }
    if (style) {
      for (const [id] of GLASS_REGIONS) {
        const region = following ? dockG[id] : a.glass[id]
        const blur = region.blur
        style.setProperty(`--g-${id}-fill`, `${region.fill}%`)
        style.setProperty(`--g-${id}-blur`, `${blur}px`)
        style.setProperty(`--g-${id}-filter`, blur > 0 ? `blur(${blur}px) saturate(135%)` : 'none')
      }
      const mainFill = (following ? dockG.main : a.glass.main).fill
      const ctrlFill = (following ? dockG.control : a.glass.control).fill
      style.setProperty('--g-inner-fill', `${Math.round(mainFill * 0.35)}%`)
      style.setProperty('--g-card-item-fill', `${Math.round(ctrlFill * 0.45)}%`)
    }
  }

  function paintLookPresets() {
    const pane = $('look-pane')
    if (!pane || !look) return
    for (const b of pane.querySelectorAll('[data-look-preset]')) {
      const id = b.dataset.lookPreset
      const on = look.glass.preset === id
      b.setAttribute('aria-pressed', String(on))
      if (id === 'custom') b.disabled = look.glass.preset !== 'custom'
    }
  }

  async function loadLook() {
    const seq = ++lookSeq
    try {
      const row = await call('appearance.get')
      if (seq !== lookSeq) return
      look = row.appearance
      lookErr = ''
      applyLook()
      if (lookOpen) drawLookPane()
    } catch (e) {
      if (seq !== lookSeq) return
      lookErr = text(e)
      if (lookOpen) drawLookPane()
    }
  }

  async function commitLook(change) {
    if (!look) return false
    const seq = ++lookSeq
    try {
      const row = await call('appearance.save', change)
      if (seq !== lookSeq) return false
      look = row.appearance
      lookErr = ''
      applyLook()
      paintLookPresets()
      return true
    } catch (e) {
      if (seq === lookSeq) { lookErr = text(e); if (lookOpen) drawLookPane() }
      return false
    }
  }

  async function setWallpaper(body) {
    const seq = ++lookSeq
    try {
      const row = await call('appearance.wallpaper', body)
      if (seq !== lookSeq) return false
      look = row.appearance
      lookErr = ''
      applyLook()
      if (lookOpen) drawLookPane()
      say(body.remove ? '背景图片已移除' : '背景图片已更新')
      return true
    } catch (e) {
      lookErr = text(e)
      if (lookOpen) drawLookPane()
      return false
    }
  }

  function loadImageFile(file) {
    if (typeof createImageBitmap === 'function') return createImageBitmap(file)
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error('图片读取失败'))
      reader.onload = () => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = () => reject(new Error('图片解码失败'))
        img.src = String(reader.result || '')
      }
      reader.readAsDataURL(file)
    })
  }

  async function shrinkWallpaper(file) {
    const img = await loadImageFile(file)
    try {
      const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight
      if (!w0 || !h0) throw new Error('图片尺寸无效')
      let scale = Math.min(1, 3840 / Math.max(w0, h0))
      for (let round = 0; round < 8; round++) {
        const w = Math.max(320, Math.round(w0 * scale)), h = Math.max(320, Math.round(h0 * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w; canvas.height = h
        const g = canvas.getContext('2d')
        if (!g) return ''
        g.drawImage(img, 0, 0, w, h)
        for (const q of [0.92, 0.86, 0.8, 0.72, 0.64, 0.56]) {
          const url = canvas.toDataURL('image/jpeg', q)
          if (url.length <= WALL_MAX_DATA) return url
        }
        scale *= 0.75
      }
      return ''
    } finally { img.close?.() }
  }

  function readWallpaperFile(file) {
    if (!file) return false
    const okType = /^image\//.test(file.type || '') || (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name || ''))
    if (!okType) {
      lookErr = '请选择 PNG、JPEG、GIF 或 WebP 格式的图片'
      drawLookPane()
      return false
    }
    void (async () => {
      let data
      try { data = await shrinkWallpaper(file) } catch {
        lookErr = '背景图片解码失败：请确认文件未损坏，并选择 PNG、JPEG、GIF 或 WebP 图片'
        drawLookPane()
        return
      }
      if (!data) {
        lookErr = '背景图片压缩后仍超过 1.5 MiB 传输上限，请换一张更轻的图片'
        drawLookPane()
        return
      }
      await setWallpaper({ data })
    })()
    return true
  }

  function buildLookRange(key, region, value, min, max, unit, label, opts = {}) {
    const fmt = v => (opts.signed ? fmtSignedPct(v) : (unit === '%' ? `${v}%` : `${v}px`))
    const out = el('output', { class: 'look-out', text: fmt(value) })
    const input = el('input', {
      class: 'look-range', type: 'range', min: String(min), max: String(max), step: '1', value: String(value),
      'aria-label': label,
      disabled: !!opts.disabled,
      dataset: region ? { lookKey: key, region } : { lookKey: key },
    })
    input.oninput = () => {
      const v = Number(input.value), style = document.documentElement?.style
      if (key === 'veil') {
        if (look) look.veil = v
        style?.setProperty('--g-veil', `${v}%`)
      } else if (key.startsWith('wall-')) {
        if (look) {
          look.wall = wallOf(look.wall)
          if (key === 'wall-scale') look.wall.scale = v
          else if (key === 'wall-x') look.wall.x = v
          else if (key === 'wall-y') look.wall.y = v
          applyWallTransform(look.wall)
          const hud = $('look-pane')?.querySelector('.wall-preview-hud')
          if (hud) hud.textContent = `${look.wall.scale}% · X ${fmtSignedPct(look.wall.x)} · Y ${fmtSignedPct(look.wall.y)}`
          const resetBtn = $('look-pane')?.querySelector('[data-wall-reset="1"]')
          if (resetBtn) resetBtn.disabled = (look.wall.fit === 'cover' && look.wall.scale === 100 && look.wall.x === 0 && look.wall.y === 0)
        }
      } else if (key.endsWith('-fill')) {
        style?.setProperty(`--g-${region}-fill`, `${v}%`)
        if (region === 'main') style?.setProperty('--g-inner-fill', `${Math.round(v * 0.35)}%`)
        if (region === 'control') style?.setProperty('--g-card-item-fill', `${Math.round(v * 0.45)}%`)
        if (v < 100) document.documentElement.dataset.fmGlass = '1'
      } else {
        style?.setProperty(`--g-${region}-blur`, `${v}px`)
        style?.setProperty(`--g-${region}-filter`, v > 0 ? `blur(${v}px) saturate(135%)` : 'none')
        if (v > 0) document.documentElement.dataset.fmGlass = '1'
      }
      out.textContent = fmt(v)
    }
    input.onchange = () => {
      if (key === 'veil') {
        void commitLook({ veil: Number(input.value) })
        return
      }
      if (key.startsWith('wall-')) {
        const w = wallOf(look?.wall)
        if (key === 'wall-scale') w.scale = Number(input.value)
        else if (key === 'wall-x') w.x = Number(input.value)
        else if (key === 'wall-y') w.y = Number(input.value)
        void commitLook({ wall: w })
        return
      }
      const pane = $('look-pane')
      const change = { glass: {} }
      for (const sl of pane.querySelectorAll('input[data-look-key][data-region]')) {
        const k = sl.dataset.lookKey, v = Number(sl.value)
        const id = sl.dataset.region
        change.glass[id] = change.glass[id] || { ...(look?.glass?.[id] || { fill: 100, blur: 0 }) }
        change.glass[id][k.endsWith('-fill') ? 'fill' : 'blur'] = v
      }
      const wasFollow = look?.glass?.preset === 'follow'
      void commitLook(change).then(ok => { if (ok && wasFollow) drawLookPane() })
    }
    return el('label', { class: 'look-slider' + (opts.disabled ? ' is-disabled' : '') }, [
      el('span', { text: label }),
      input,
      out,
    ])
  }

  function buildWallPreview(a, wallInput) {
    const { vw, vh } = viewportAspect()
    const w = wallOf(a.wall)
    const stage = el('div', {
      class: 'wall-preview-stage' + (a.wallpaper ? ' has-wall' : ' is-empty'),
      style: `aspect-ratio:${vw} / ${vh}`,
      tabindex: '0',
      role: a.wallpaper ? 'application' : 'button',
      'aria-label': a.wallpaper ? '背景图片预览画布：拖动调整位置，滚轮缩放大小，双击复位' : '点击或拖入图片设置背景',
    })

    // 预览区直接支持拖入本地图片文件替换背景
    stage.addEventListener('dragover', ev => {
      if (ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files')) {
        ev.preventDefault()
        stage.classList.add('is-file-drop')
      }
    })
    stage.addEventListener('dragleave', () => stage.classList.remove('is-file-drop'))
    stage.addEventListener('drop', ev => {
      stage.classList.remove('is-file-drop')
      const file = ev.dataTransfer?.files?.[0]
      if (!file) return
      ev.preventDefault()
      ev.stopPropagation()
      readWallpaperFile(file)
    })

    if (!a.wallpaper) {
      stage.onclick = () => wallInput.click()
      stage.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); wallInput.click() } }
      stage.append(
        el('div', { class: 'wall-preview-empty' }, [
          el('span', { class: 'wall-preview-empty-ico' }, [Icons.uiIcon('image', 28)]),
          el('strong', { text: '点击或拖入图片预览背景' }),
          el('span', { class: 'muted small', text: '支持 PNG / JPEG / GIF / WebP，选图后可直接拖动位置与滚轮缩放' }),
        ]),
      )
      return stage
    }

    const pImg = el('img', { class: 'wall-preview-img', src: a.wallpaper, alt: '背景图片实时预览', draggable: 'false' })
    pImg.onload = () => {
      if (pImg.naturalWidth > 0 && pImg.naturalHeight > 0) {
        wallNatural = { w: pImg.naturalWidth, h: pImg.naturalHeight }
        syncWallFit()
      }
    }
    const veilEl = el('div', { class: 'wall-preview-veil', 'aria-hidden': 'true' })
    const mockEl = el('div', {
      class: 'wall-preview-mock' + (state.stashCollapsed ? ' is-collapsed' : '') + (state.splitMode === 'horizontal' ? ' is-horiz' : ''),
      hidden: !lookWallMock,
      'aria-hidden': 'true',
    }, [
      el('div', { class: 'mock-head' }),
      el('div', { class: 'mock-body' }, [
        el('div', { class: 'mock-stash' }),
        el('div', { class: 'mock-main' }, [
          el('div', { class: 'mock-browse' }),
          el('div', { class: 'mock-stage' }),
        ]),
      ]),
    ])
    const guidesEl = el('div', { class: 'wall-preview-guides', 'aria-hidden': 'true' }, [
      el('span', { class: 'guide-x' }),
      el('span', { class: 'guide-y' }),
    ])
    const hudEl = el('span', {
      class: 'wall-preview-hud',
      text: `${w.scale}% · X ${fmtSignedPct(w.x)} · Y ${fmtSignedPct(w.y)}`,
    })
    stage.append(pImg, veilEl, mockEl, guidesEl, hudEl)

    // 拖动调整位置：1:1 跟随预览框百分比位移，自动轻吸中线，松手持久化
    let dragging = false, pointerId = null, startX = 0, startY = 0, origX = 0, origY = 0, moved = false
    stage.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return
      dragging = true
      moved = false
      pointerId = ev.pointerId
      startX = ev.clientX
      startY = ev.clientY
      const cur = wallOf(look?.wall)
      origX = cur.x
      origY = cur.y
      stage.dataset.dragging = '1'
      try { stage.setPointerCapture(pointerId) } catch { /* 忽略 */ }
      ev.preventDefault()
    })
    stage.addEventListener('pointermove', ev => {
      if (!dragging || !look) return
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const dxPct = ((ev.clientX - startX) / rect.width) * 100
      const dyPct = ((ev.clientY - startY) / rect.height) * 100
      let nx = Math.round(Math.min(100, Math.max(-100, origX + dxPct)))
      let ny = Math.round(Math.min(100, Math.max(-100, origY + dyPct)))
      const snapX = !ev.shiftKey && Math.abs(nx) <= 2
      const snapY = !ev.shiftKey && Math.abs(ny) <= 2
      if (snapX) nx = 0
      if (snapY) ny = 0
      stage.dataset.snapX = snapX ? '1' : '0'
      stage.dataset.snapY = snapY ? '1' : '0'
      const cur = wallOf(look.wall)
      if (nx === cur.x && ny === cur.y) return
      moved = true
      look.wall = { ...cur, x: nx, y: ny }
      applyWallTransform(look.wall)
      syncWallControls(look.wall)
    })
    const stopDrag = () => {
      if (!dragging) return
      dragging = false
      delete stage.dataset.dragging
      delete stage.dataset.snapX
      delete stage.dataset.snapY
      if (pointerId !== null) { try { stage.releasePointerCapture(pointerId) } catch { /* 忽略 */ } }
      pointerId = null
      if (moved && look) void commitLook({ wall: wallOf(look.wall) })
    }
    stage.addEventListener('pointerup', stopDrag)
    stage.addEventListener('pointercancel', stopDrag)
    stage.addEventListener('lostpointercapture', stopDrag)

    // 滚轮缩放大小（±5%，Shift 加速 ±10%），防抖持久化
    stage.addEventListener('wheel', ev => {
      if (!look) return
      ev.preventDefault()
      const step = ev.shiftKey ? 10 : 5
      const delta = ev.deltaY < 0 ? step : -step
      const cur = wallOf(look.wall)
      const nextScale = clampLookNum(cur.scale + delta, 50, 300, cur.scale)
      if (nextScale === cur.scale) return
      look.wall = { ...cur, scale: nextScale }
      applyWallTransform(look.wall)
      syncWallControls(look.wall)
      clearTimeout(wallWheelTimer)
      wallWheelTimer = setTimeout(() => {
        wallWheelTimer = null
        if (look) void commitLook({ wall: wallOf(look.wall) })
      }, 240)
    }, { passive: false })

    // 双击复位位置与大小
    stage.addEventListener('dblclick', () => {
      if (!look) return
      const cur = wallOf(look.wall)
      look.wall = { ...cur, scale: 100, x: 0, y: 0 }
      applyWallTransform(look.wall)
      syncWallControls(look.wall)
      void commitLook({ wall: look.wall })
    })

    // 键盘方向键微调位置，+/- 缩放，0 复位
    stage.addEventListener('keydown', ev => {
      if (!look) return
      const step = ev.shiftKey ? 10 : 2
      const cur = wallOf(look.wall)
      let next = null
      if (ev.key === 'ArrowLeft') next = { ...cur, x: clampLookNum(cur.x - step, -100, 100, cur.x) }
      else if (ev.key === 'ArrowRight') next = { ...cur, x: clampLookNum(cur.x + step, -100, 100, cur.x) }
      else if (ev.key === 'ArrowUp') next = { ...cur, y: clampLookNum(cur.y - step, -100, 100, cur.y) }
      else if (ev.key === 'ArrowDown') next = { ...cur, y: clampLookNum(cur.y + step, -100, 100, cur.y) }
      else if (ev.key === '+' || ev.key === '=') next = { ...cur, scale: clampLookNum(cur.scale + 5, 50, 300, cur.scale) }
      else if (ev.key === '-' || ev.key === '_') next = { ...cur, scale: clampLookNum(cur.scale - 5, 50, 300, cur.scale) }
      else if (ev.key === '0' || ev.key === 'Home') next = { ...cur, scale: 100, x: 0, y: 0 }
      if (!next) return
      ev.preventDefault()
      look.wall = next
      applyWallTransform(next)
      syncWallControls(next)
      clearTimeout(wallWheelTimer)
      wallWheelTimer = setTimeout(() => {
        wallWheelTimer = null
        if (look) void commitLook({ wall: wallOf(look.wall) })
      }, 240)
    })

    return stage
  }

  function buildFontRow(group, key, label, value) {
    const v = typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value) ? value : ''
    const hexEl = el('code', { class: 'fc-hex', text: v || '跟随主题' })
    const picker = el('input', { type: 'color', class: 'fc-input', value: v || '#f5f5f7', 'aria-label': label })
    picker.oninput = () => {
      const isDark = document.documentElement?.dataset?.dockTheme !== 'light'
      const activeGroup = look?.fontDarkOn && isDark ? 'fontDark' : 'font'
      if (!look?.fontFollow && group === activeGroup) {
        document.body?.style?.setProperty?.(key === 'text' ? '--dock-text' : '--dock-muted', picker.value)
      }
      hexEl.textContent = picker.value
    }
    picker.onchange = () => { void commitLook({ [group]: { [key]: picker.value } }).then(() => drawLookPane()) }
    const right = [picker, hexEl]
    if (v) {
      right.push(el('button', {
        type: 'button', class: 'ghost tiny fc-clear', text: '清除',
        onclick: () => { void commitLook({ [group]: { [key]: '' } }).then(() => drawLookPane()) },
      }))
    }
    return el('div', { class: 'fc-row' }, [
      el('span', { class: 'fc-name', text: label }),
      el('span', { class: 'fc-right' }, right),
    ])
  }

  function drawLookPane() {
    const pane = $('look-pane')
    if (!pane) return
    clear(pane)
    const header = el('div', { class: 'look-header' }, [
      el('div', { class: 'look-header-text' }, [
        el('h2', { text: '外观' }),
        el('p', { class: 'muted', text: '只影响文件管理面板自己的画面，调整后实时生效并自动保存。' }),
      ]),
      el('button', {
        type: 'button', class: 'compact',
        onclick: () => toggleLookPane(false),
      }, [Icons.uiIcon('arrowLeft', 14), el('span', { text: '返回工作台' })]),
    ])
    pane.append(header)

    if (lookErr) {
      pane.append(el('div', { class: 'look-banner bad', role: 'alert' }, [
        el('span', { text: lookErr }),
        !look ? el('button', { type: 'button', class: 'compact', text: '重试读取', onclick: () => { void loadLook() } }) : null,
      ].filter(Boolean)))
    }
    if (!look) {
      if (!lookErr) pane.append(el('p', { class: 'muted', role: 'status', text: '正在读取外观设置…' }))
      return
    }

    const a = look
    const active = a.glass.preset

    // 卡片 1：背景图片（左侧实时交互预览 + 右侧适配/缩放/位置/遮挡调节）
    const wall = wallOf(a.wall)
    const wallInput = el('input', { type: 'file', id: 'look-wall-file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true })
    wallInput.onchange = () => { if (readWallpaperFile(wallInput.files?.[0])) wallInput.value = '' }
    const hasWall = !!a.wallpaper
    const isDefaultWallPos = wall.fit === 'cover' && wall.scale === 100 && wall.x === 0 && wall.y === 0
    const wallActions = el('div', { class: 'look-wall-row' }, [
      el('button', { type: 'button', class: 'compact primary', text: hasWall ? '更换图片' : '选择图片', onclick: () => wallInput.click() }),
      hasWall ? el('button', {
        type: 'button', class: 'compact', text: '重置大小与位置', disabled: isDefaultWallPos,
        dataset: { wallReset: '1' },
        onclick: () => {
          look.wall = { ...DEFAULT_WALL }
          applyWallTransform(look.wall)
          void commitLook({ wall: { ...DEFAULT_WALL } }).then(() => drawLookPane())
        },
      }) : null,
      hasWall ? el('button', {
        type: 'button', class: 'compact' + (lookWallMock ? ' active' : ''),
        'aria-pressed': String(lookWallMock),
        title: '在预览框中叠加半透明工作台轮廓，方便对齐主体构图',
        text: lookWallMock ? '隐藏界面参考' : '显示界面参考',
        onclick: () => {
          lookWallMock = !lookWallMock
          drawLookPane()
        },
      }) : null,
      hasWall ? el('button', { type: 'button', class: 'compact danger-ghost', text: '移除', onclick: () => { void setWallpaper({ remove: true }) } }) : null,
      wallInput,
    ].filter(Boolean))

    const wallFitSeg = el('div', { class: 'segmented', role: 'group', 'aria-label': '背景适配方式' },
      Object.entries(WALL_FITS).map(([id, label]) => el('button', {
        type: 'button',
        'aria-pressed': String(wall.fit === id),
        disabled: !hasWall,
        onclick: () => {
          if (!hasWall || wall.fit === id) return
          const next = { ...wallOf(look.wall), fit: id }
          look.wall = next
          applyWallTransform(next)
          void commitLook({ wall: next }).then(() => drawLookPane())
        },
      }, label)))

    const wallControls = el('div', { class: 'wall-controls' }, [
      wallActions,
      el('div', { class: 'fc-row' }, [el('span', { class: 'fc-name', text: '适配方式' }), wallFitSeg]),
      buildLookRange('wall-scale', null, wall.scale, 50, 300, '%', '缩放大小', { disabled: !hasWall }),
      buildLookRange('wall-x', null, wall.x, -100, 100, '%', '水平位置', { disabled: !hasWall, signed: true }),
      buildLookRange('wall-y', null, wall.y, -100, 100, '%', '垂直位置', { disabled: !hasWall, signed: true }),
      buildLookRange('veil', null, a.veil, 0, 95, '%', '底图遮挡'),
      el('p', { class: 'muted small wall-tip', text: hasWall ? '提示：可直接在左侧预览画布中按住拖动调整位置、滚动鼠标滚轮缩放、双击复位；按住 Shift 拖动可关闭中线吸附。' : '铺在整张页面之后；配合液态玻璃，卡片空隙与半透明层能透出壁纸。大图会自动压缩后再保存。' }),
    ])

    const wallPreview = buildWallPreview(a, wallInput)
    const wallCard = el('section', { class: 'look-card look-card-wide' }, [
      el('h3', { text: '背景图片与构图预览' }),
      el('div', { class: 'wall-editor' }, [
        el('div', { class: 'wall-preview-wrap' }, [wallPreview]),
        wallControls,
      ]),
    ])

    // 卡片 2：液态玻璃
    const presetSeg = el('div', { class: 'segmented look-presets', role: 'group', 'aria-label': '液态玻璃预设' },
      Object.entries(GLASS_PRESETS).map(([id, label]) => el('button', {
        type: 'button',
        dataset: { lookPreset: id },
        'aria-pressed': String(active === id),
        disabled: id === 'custom' && active !== 'custom',
        title: id === 'custom' && active !== 'custom' ? '拖动下面的滑块即成为自定义' : '',
        onclick: () => {
          if (id === 'custom') return
          void commitLook({ glass: { preset: id } }).then(ok => { if (ok) drawLookPane() })
        },
      }, label)))
    const showZones = active === 'custom' || lookZonesOpen
    const effectiveGlass = active === 'follow' ? resolvedDockGlass() : a.glass
    const zoneToggle = el('div', { class: 'look-region look-zone-toggle' }, [
      el('div', { class: 'look-region-head' }, [
        el('strong', { text: '微调各区' }),
        el('span', { class: 'muted small', text: '日常直接点上方预设即可；按需展开三大分区' }),
      ]),
      el('button', {
        type: 'button', class: 'compact', 'aria-expanded': String(showZones),
        text: showZones ? '收起微调' : '微调各区',
        onclick: () => { lookZonesOpen = !lookZonesOpen; drawLookPane() },
      }),
    ])
    const regionNodes = showZones ? GLASS_REGIONS.map(([id, label, hint]) => {
      const r = effectiveGlass[id] || a.glass[id]
      return el('div', { class: 'look-region', dataset: { region: id } }, [
        el('div', { class: 'look-region-head' }, [
          el('strong', { text: label }),
          el('span', { class: 'muted small', text: hint }),
        ]),
        buildLookRange(`${id}-fill`, id, r.fill, 0, 100, '%', '不透明度'),
        buildLookRange(`${id}-blur`, id, r.blur, 0, 40, 'px', '模糊'),
      ])
    }) : []
    const glassCard = el('section', { class: 'look-card' }, [
      el('h3', { text: '液态玻璃' }),
      el('p', { class: 'muted small', text: '支持一键「跟随」Atoll 宿主玻璃，或按区域单独微调；不透明度 100% 且模糊 0 就是纯实底。' }),
      presetSeg,
      active === 'follow' ? el('p', { class: 'fc-hint', text: '当前跟随 Atoll 宿主玻璃设置；展开微调拖动滑块将切换为自定义。' }) : null,
      zoneToggle,
      ...regionNodes,
    ].filter(Boolean))

    // 卡片 3：字体颜色
    const fontModeSeg = el('div', { class: 'segmented', role: 'group', 'aria-label': '字体颜色模式' }, [
      el('button', {
        type: 'button', 'aria-pressed': String(!!a.fontFollow), text: '跟随',
        onclick: () => { void commitLook({ fontFollow: true }).then(() => drawLookPane()) },
      }),
      el('button', {
        type: 'button', 'aria-pressed': String(!a.fontFollow), text: '自定义',
        onclick: () => { void commitLook({ fontFollow: false }).then(() => drawLookPane()) },
      }),
    ])
    const fontNodes = [
      el('div', { class: 'fc-row' }, [el('span', { class: 'fc-name', text: '颜色模式' }), fontModeSeg]),
    ]
    if (a.fontFollow) {
      fontNodes.push(el('p', { class: 'fc-hint', text: '当前跟随 Atoll 宿主字体颜色设置。' }))
    } else {
      fontNodes.push(el('div', { class: 'fc-row' }, [
        el('span', { class: 'fc-name', text: '深色单独设置' }),
        el('div', { class: 'segmented', role: 'group', 'aria-label': '深色单独设置' }, [
          el('button', {
            type: 'button', 'aria-pressed': String(!a.fontDarkOn), text: '关闭',
            onclick: () => { void commitLook({ fontDarkOn: false }).then(() => drawLookPane()) },
          }),
          el('button', {
            type: 'button', 'aria-pressed': String(!!a.fontDarkOn), text: '开启',
            onclick: () => { void commitLook({ fontDarkOn: true }).then(() => drawLookPane()) },
          }),
        ]),
      ]))
      fontNodes.push(buildFontRow('font', 'text', '正文', a.font?.text))
      fontNodes.push(buildFontRow('font', 'dim', '次要文字', a.font?.dim))
      if (a.fontDarkOn) {
        fontNodes.push(el('p', { class: 'fc-split-head', text: '深色' }))
        fontNodes.push(buildFontRow('fontDark', 'text', '正文', a.fontDark?.text))
        fontNodes.push(buildFontRow('fontDark', 'dim', '次要文字', a.fontDark?.dim))
      }
    }
    const fontCard = el('section', { class: 'look-card' }, [
      el('h3', { text: '字体颜色' }),
      el('p', { class: 'muted small', text: '支持「跟随」Atoll 主题，或自定义浅色/深色两套配色；只影响文件管理面板自己的文字。' }),
      ...fontNodes,
    ])

    pane.append(el('div', { class: 'look-grid' }, [wallCard, glassCard, fontCard]))
    syncWallFit()
  }

  function toggleLookPane(force) {
    const next = typeof force === 'boolean' ? force : !lookOpen
    lookOpen = next
    const body = $('fm-body'), pane = $('look-pane'), btn = $('btn-toggle-look')
    if (body) body.hidden = next
    if (pane) pane.hidden = !next
    if (btn) {
      btn.classList.toggle('active', next)
      btn.setAttribute('aria-pressed', String(next))
    }
    if (next) {
      drawLookPane()
      if (!look) void loadLook()
    }
  }

  if ($('btn-toggle-look')) $('btn-toggle-look').onclick = () => toggleLookPane()

  // ================================================================ 顶栏三标签切换（文件浏览 | 本机端口 | Agent 产物）
  let activeMode = 'files'

  async function pickFolderViaDialog(initial, title) {
    setHold(true)
    reportHeight()
    try {
      const start = await call('preview.pickFolder', { path: initial || '', title: title || '选择文件夹' })
      if (!start || !start.pending) return null
      for (let i = 0; i < 180; i++) {
        await new Promise(r => setTimeout(r, 500))
        const res = await call('preview.pickResult', {})
        if (!res.pending) return res.cancelled ? null : (res.path || null)
      }
    } catch (e) {
      bad(e && e.message ? e.message : String(e))
    } finally {
      setHold(false)
    }
    return null
  }

  async function pickFileViaDialog(title) {
    setHold(true)
    reportHeight()
    try {
      const start = await call('stash.pickFiles', { title: title || '选择可执行文件' })
      if (!start || !start.pending) return null
      for (let i = 0; i < 180; i++) {
        await new Promise(r => setTimeout(r, 500))
        const res = await call('stash.pickResult', {})
        if (!res.pending) {
          if (res.cancelled || !Array.isArray(res.paths) || !res.paths.length) return null
          return res.paths[0]
        }
      }
    } catch (e) {
      bad(e && e.message ? e.message : String(e))
    } finally {
      setHold(false)
    }
    return null
  }

  async function copyPlainText(str, okMsg) {
    const val = String(str || '')
    if (!val) return
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(val)
      } else {
        const ta = document.createElement('textarea')
        ta.value = val
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
      }
      bad('')
      say(okMsg || '已复制')
    } catch (e) {
      bad('复制失败：' + (e && e.message ? e.message : String(e)))
    }
  }

  function switchMode(mode, opts = {}) {
    if (mode === 'ports') mode = 'github'
    if (!['files', 'github', 'agents'].includes(mode)) return
    if (lookOpen) toggleLookPane(false)
    if (activeMode === 'github' && mode !== 'github' && window.FmPortsUI) window.FmPortsUI.deactivate()
    if (activeMode === 'agents' && mode !== 'agents' && window.FmAgentUI) window.FmAgentUI.deactivate()
    activeMode = mode
    if (opts.persist !== false) saveUiState({ activeMode: mode })

    const filesView = $('files-view')
    const portsPane = $('ports-pane')
    const agentsPane = $('agents-pane')
    if (filesView) filesView.hidden = mode !== 'files'
    if (portsPane) portsPane.hidden = mode !== 'github'
    if (agentsPane) agentsPane.hidden = mode !== 'agents'

    const splitBtn = $('btn-toggle-split')
    if (splitBtn) splitBtn.hidden = mode !== 'files'

    const tabsRoot = $('fm-mode-tabs')
    if (tabsRoot) {
      for (const btn of tabsRoot.querySelectorAll('.fm-mode-tab')) {
        const on = btn.dataset.mode === mode
        btn.classList.toggle('active', on)
        btn.setAttribute('aria-selected', String(on))
      }
    }

    if (mode === 'github' && window.FmPortsUI) window.FmPortsUI.activate()
    else if (mode === 'agents' && window.FmAgentUI) window.FmAgentUI.activate()
  }

  const hostFacade = {
    call, el, clear, bytes, when, Icons,
    ok: msg => { bad(''); say(msg || '就绪') },
    bad,
    switchMode,
    openInFiles: async targetPath => {
      if (!targetPath) return
      switchMode('files')
      try {
        await openPath(targetPath)
      } catch (e) {
        bad(e && e.message ? e.message : String(e))
      }
    },
    addToStash: async paths => {
      if (!Array.isArray(paths) || !paths.length) return
      try {
        await call('stash.add', { paths })
        await refresh()
        bad('')
        say(`已加入暂存栏（${paths.length} 项）`)
      } catch (e) {
        bad(e && e.message ? e.message : String(e))
      }
    },
    copyText: copyPlainText,
    pickFolderDialog: pickFolderViaDialog,
    pickFileDialog: pickFileViaDialog,
    saveUiState,
    isStashCollapsed: () => !!state.stashCollapsed,
  }
  window.FmHost = hostFacade
  if (window.FmPortsUI && $('ports-pane')) window.FmPortsUI.init($('ports-pane'), hostFacade)
  if (window.FmAgentUI && $('agents-pane')) window.FmAgentUI.init($('agents-pane'), hostFacade)
  if ($('fm-mode-tabs')) {
    for (const btn of $('fm-mode-tabs').querySelectorAll('.fm-mode-tab')) {
      btn.onclick = () => switchMode(btn.dataset.mode)
    }
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && lookOpen && ($('dirpick')?.hidden !== false)) {
      toggleLookPane(false)
    }
  })

  // 监听宿主主题与玻璃参数变化（对齐官方 atoll.clash）
  try {
    const api = bridge()
    if (api && api.theme && typeof api.theme.onChange === 'function') {
      api.theme.onChange(t => {
        dockTheme = t
        applyLook()
        if (lookOpen && (look?.glass?.preset === 'follow' || look?.fontFollow || look?.fontDarkOn)) drawLookPane()
      })
    }
  } catch { /* 忽略 */ }
  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      new MutationObserver(() => { applyLook() }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-dock-theme', 'data-dock-glass', 'data-dock-mode'],
      })
    } catch { /* 忽略 */ }
  }

  // ================================================================ 启动（两套都启动）

  try {
    const api = bridge()
    if (api && typeof api.setLayout === 'function') {
      api.setLayout('double')
    }
  } catch { /* 宿主不支持 layout hook 时保持静态样式 */ }
  new ResizeObserver(() => { reportHeight(); syncWallFit() }).observe(document.documentElement)
  // 两套 boot 只读数据、不互斥；不能用 guard（它会因共享 state.busy 把第二个启动挡掉）。
  const bootSafe = fn => Promise.resolve().then(fn).catch(error => bad(error && error.message ? error.message : String(error)))
  // 恢复方向 A 本地 UI 偏好（视图模式、分栏排布、左栏宽度、暂存折叠态）
  try {
    const vm = localStorage.getItem('fm.viewMode')
    if (vm === 'grid' || vm === 'list') state.viewMode = vm
    const sm = localStorage.getItem('fm.splitMode')
    if (sm === 'horizontal' || sm === 'vertical') state.splitMode = sm
    const sw = Number(localStorage.getItem('fm.splitSideW'))
    if (Number.isFinite(sw) && sw > 0) state.splitSideW = clampSplitW(sw)
    state.stashCollapsed = localStorage.getItem('fm.stashCollapsed') === '1'
  } catch { /* 存储不可用时走默认值 */ }
  hydrateUiIcons()
  applyStashCollapsed()
  applySplitMode()
  // 启动首帧先按默认「跟随」应用宿主玻璃，避免 loadLook 返回前闪一下实底
  look = {
    schema: 1, wallpaper: '', wall: { ...DEFAULT_WALL }, veil: 40,
    font: { text: '', dim: '' }, fontDark: { text: '', dim: '' },
    fontDarkOn: false, fontFollow: true,
    glass: { preset: 'follow', main: { fill: 100, blur: 0 }, overlay: { fill: 100, blur: 0 }, control: { fill: 100, blur: 0 } },
  }
  applyLook()
  // ── 文件暂存栏「子灵动岛」图标开关 ──────────────────────────────────
  function wireSubislandSwitch() {
    const btn = $('btn-toggle-subisland')
    if (!btn) return
    let enabled = false
    const paintBtn = on => {
      enabled = !!on
      const tip = enabled ? '子灵动岛：已开启（点击关闭）' : '子灵动岛：已关闭（点击开启）'
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false')
      btn.setAttribute('data-tip', tip)
      btn.setAttribute('aria-label', tip)
    }
    const loadState = async () => {
      try {
        const r = await call('subisland.get')
        if (r && typeof r.enabled === 'boolean') paintBtn(r.enabled)
      } catch { /* 保持默认态 */ }
    }
    btn.addEventListener('click', async () => {
      const next = !enabled
      btn.disabled = true
      try {
        const r = await call('subisland.set', { enabled: next })
        paintBtn(r && typeof r.enabled === 'boolean' ? r.enabled : next)
        bad('')
        say(enabled ? '已开启子灵动岛（返回主岛顶部后显示）' : '已关闭子灵动岛')
      } catch (e) {
        bad(e && e.message ? e.message : String(e))
      } finally {
        btn.disabled = false
      }
    })
    paintBtn(false)
    void loadState()
  }

  wireFmSplit()
  wireSplitter()
  wireBrowseSelect()
  wireSearch()
  wireSubislandSwitch()
  drawSide()
  void loadLook()
  bootSafe(bootPreview)
  bootSafe(bootStash)
})()
