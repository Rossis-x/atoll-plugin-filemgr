// 文件暂存的「岛子面板」页：单窗口多形态（球↔条）。窗口几何由宿主补间，
// 这里让 #pill 铺满窗口并按当前宽度连续改圆角 —— 视觉上小球平滑长成长条，
// 外观实时同步主岛的透明/液态玻璃配置（优先消费宿主桥 theme，外部窗口由后端 dock.look 补齐）。
;(function () {
  const $ = s => document.querySelector(s)
  const FD = window.Atoll || window.FishDock
  if (FD && FD.theme && typeof FD.theme.follow === 'function') {
    try { FD.theme.follow(true) } catch (_) {}
  }
  const call = (m, p) => (FD && typeof FD.call === 'function') ? FD.call(m, p) : Promise.reject(new Error('no bridge'))

  // ---- 动态跟随主岛外观（不写死本地透明/颜色参数）----------------------------
  const lightMql = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null
  let bridgeTheme = null
  let hostLook = null
  let lastLookSig = ''

  const clampNum = (v, lo, hi, fb) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb
  }

  function parseRgb(color) {
    if (typeof color !== 'string') return null
    const s = color.trim()
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s)
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1]
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
    }
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s)
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
    return null
  }

  function rgba(rgb, alpha) {
    const a = Math.max(0, Math.min(1, Number(alpha)))
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Number(a.toFixed(3))})`
  }

  function applyHostAppearance() {
    const docEl = document.documentElement
    const st = docEl.style
    const sysLight = !!(lightMql && lightMql.matches)

    // 1. 解析模式：优先宿主桥下发，其次宿主 config.json 的 dockLook
    const dl = hostLook && hostLook.dockLook
    const rawMode = (bridgeTheme && bridgeTheme.dockMode) || (dl && dl.mode) || (bridgeTheme && bridgeTheme.mode) || 'auto'
    const isLight = rawMode === 'light' || ((rawMode === 'auto' || rawMode === 'glass') && (bridgeTheme ? bridgeTheme.mode === 'light' : sysLight))
    const isGlass = rawMode === 'glass' || !!(bridgeTheme && bridgeTheme.appearance && bridgeTheme.appearance.glass && bridgeTheme.appearance.glass.enabled)

    docEl.dataset.dockTheme = isLight ? 'light' : 'dark'
    docEl.dataset.dockMode = rawMode
    docEl.dataset.dockGlass = isGlass ? '1' : '0'

    // 2. 颜色：优先宿主桥 / dockLook 配置，仅在未指定时按深浅模式兜底
    const colors = (bridgeTheme && bridgeTheme.colors) || {}
    const textCol = (dl && dl.textColor) || colors['--dock-text'] || (isLight ? '#1b1d22' : '#e8eaf0')
    const mutedCol = (dl && dl.mutedColor) || colors['--dock-muted'] || (isLight ? '#5c6472' : '#9aa0ab')
    const accentCol = (dl && dl.accent) || colors['--dock-accent'] || (isLight ? '#005fb8' : '#6ea8e8')
    st.setProperty('--dock-text', textCol)
    st.setProperty('--dock-muted', mutedCol)
    st.setProperty('--dock-accent', accentCol)

    // 3. 主岛胶囊自定义外观（若主岛单独设了 islandTopLook / islandLook 则优先读取）
    const modeKey = isLight ? 'light' : 'dark'
    const customIsland = hostLook && ((hostLook.display === 'island' ? hostLook.islandTopLook : hostLook.islandLook) || hostLook.islandTopLook || hostLook.islandLook)
    const mine = customIsland && customIsland[modeKey] && typeof customIsland[modeKey] === 'object' ? customIsland[modeKey] : null

    // 4. 基底色、透明度、模糊度完全按主岛配置计算
    const g = (bridgeTheme && bridgeTheme.appearance && bridgeTheme.appearance.glass) || (dl && dl.glass) || null
    const baseRgb = parseRgb(mine && mine.bg) || parseRgb(colors['--dock-bg']) || (isLight ? [246, 247, 250] : [20, 22, 28])
    const ctrlRgb = parseRgb(colors['--dock-control']) || (isLight ? [232, 236, 244] : [42, 46, 62])

    let surfAlpha = 0.94
    let surfBlur = 0
    let ctrlAlpha = isLight ? 0.08 : 0.12
    let ctrlBlur = 0

    if (mine && mine.bare) {
      surfAlpha = 0
      surfBlur = 0
    } else if (isGlass) {
      const opPct = mine && mine.alpha !== undefined ? clampNum(mine.alpha, 0, 100, 50) : clampNum(g && g.surfaceOp, 0, 100, 50)
      surfAlpha = opPct / 100
      surfBlur = mine && mine.blur !== undefined ? clampNum(mine.blur, 0, 40, 12) : clampNum(g && g.surfaceBlur, 0, 40, 12)
      ctrlAlpha = clampNum(g && g.controlOp, 0, 100, 32) / 100
      ctrlBlur = clampNum(g && g.controlBlur, 0, 40, 8)
    } else if (mine && mine.alpha !== undefined) {
      surfAlpha = clampNum(mine.alpha, 0, 100, 94) / 100
      surfBlur = clampNum(mine.blur, 0, 40, 0)
    }

    const borderCol = isGlass
      ? (isLight ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.16)')
      : (colors['--dock-line'] || (isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.10)'))
    const ctrlBorder = isGlass
      ? (isLight ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.14)')
      : 'transparent'
    const shadow = isGlass
      ? (isLight ? 'inset 0 1px 0 rgba(255, 255, 255, 0.55)' : 'inset 0 1px 0 rgba(255, 255, 255, 0.18)')
      : 'none'
    const hoverAlpha = Math.min(1, ctrlAlpha + 0.12)

    st.setProperty('--pill-bg', surfAlpha <= 0 ? 'transparent' : rgba(baseRgb, surfAlpha))
    st.setProperty('--pill-border', (mine && mine.bare) ? 'transparent' : borderCol)
    st.setProperty('--pill-blur', surfBlur > 0 ? `blur(${surfBlur}px) saturate(1.45)` : 'none')
    st.setProperty('--pill-shadow', shadow)
    st.setProperty('--pill-ctrl-bg', rgba(ctrlRgb, ctrlAlpha))
    st.setProperty('--pill-ctrl-hover', rgba(ctrlRgb, hoverAlpha))
    st.setProperty('--pill-ctrl-border', ctrlBorder)
    st.setProperty('--pill-ctrl-blur', ctrlBlur > 0 ? `blur(${ctrlBlur}px) saturate(1.35)` : 'none')
  }

  async function syncHostLook() {
    try {
      const r = await call('appearance.hostLook', {})
      if (!r || !r.ok) return
      const sig = JSON.stringify([r.mtime, r.display, r.dockLook, r.islandTopLook, r.islandLook])
      if (sig === lastLookSig) return
      lastLookSig = sig
      hostLook = r
      applyHostAppearance()
    } catch (_) {}
  }

  if (FD && FD.theme && typeof FD.theme.onChange === 'function') {
    try {
      FD.theme.onChange(t => {
        bridgeTheme = t
        applyHostAppearance()
      })
    } catch (_) {}
  }
  if (lightMql && typeof lightMql.addEventListener === 'function') {
    lightMql.addEventListener('change', () => applyHostAppearance())
  }

  // ---- 暂存内容与球↔条交互 --------------------------------------------------
  const ICON = it => {
    const name = (it.name || String(it.path || '').split(/[\\/]/).pop() || '').toLowerCase()
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
    const k = it.kind || ''
    if (k === 'dir' || it.isDir) return '📁'
    if (k === 'image') return '🖼️'
    if (k === 'video') return '🎬'
    if (k === 'audio') return '🎵'
    if (k === 'pdf') return '📕'
    if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return '🗜️'
    if (k === 'office' || ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'rtf', 'odt'].includes(ext)) return '📄'
    if (k === 'code' || ['js', 'ts', 'py', 'c', 'cpp', 'h', 'java', 'rs', 'go', 'css', 'html', 'json'].includes(ext)) return '💻'
    if (k === 'text' || k === 'markdown' || ext === 'md') return '📝'
    return '📎'
  }
  const nameOf = it => it.name || String(it.path || '').split(/[\\/]/).pop() || '文件'
  let items = []

  const pill = $('#pill')
  // 球↔条的连续过渡：宽度从 36 到 180 之间，圆角由 18(正圆) 连续降到 12(圆角条)
  const BALL_MAX = 180, BALL_MIN = 36, R_BALL = 18, R_BAR = 12
  function shape() {
    const w = window.innerWidth || 1
    const t = Math.max(0, Math.min(1, (BALL_MAX - w) / (BALL_MAX - BALL_MIN)))
    pill.style.borderRadius = (R_BAR + t * (R_BALL - R_BAR)) + 'px'
    document.body.classList.toggle('ball', w < BALL_MAX)
  }

  async function refresh() {
    await Promise.all([
      (async () => {
        try { const r = await call('stash.list', {}); items = (r && r.items) || [] } catch (_) { items = [] }
      })(),
      syncHostLook(),
    ])
    paint(); measure()
  }

  let lastH = 0, measureTimer = 0
  function measure() {
    clearTimeout(measureTimer)
    measureTimer = setTimeout(() => {
      if (document.body.classList.contains('ball')) return      // 球态/过渡态不报高度
      const chips = $('#chips'), head = $('#head')
      if (!chips) return
      let chipsH = 0
      if (chips.children.length) {
        let minT = Infinity, maxB = -Infinity
        for (const c of chips.children) {
          const r = c.getBoundingClientRect()
          if (r.top < minT) minT = r.top
          if (r.bottom > maxB) maxB = r.bottom
        }
        chipsH = maxB - minT
      }
      const headH = head ? head.offsetHeight : 24
      const h = Math.ceil(headH + 4 + chipsH + 20)
      if (Math.abs(h - lastH) >= 6) { lastH = h; call('stash.resize', { height: h }).catch(() => {}) }
    }, 80)
  }

  function paint() {
    const bn = $('#balln'); if (bn) bn.textContent = items.length > 99 ? '99+' : (items.length ? String(items.length) : '')
    const chips = $('#chips'); chips.replaceChildren()
    for (const it of items) {
      const chip = document.createElement('div'); chip.className = 'chip' + (it.missing ? ' missing' : '')
      const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = ICON(it)
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = nameOf(it); nm.title = it.path || ''
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '×'; x.title = '移除'
      x.addEventListener('click', async e => { e.stopPropagation(); try { await call('stash.remove', { ids: [it.id] }); await refresh() } catch (_) {} })
      chip.append(ic, nm, x); chips.append(chip)
    }
    const em = $('#empty'); if (em) em.style.display = items.length ? 'none' : 'block'
    shape()
  }

  function closeWin() { try { if (FD && typeof FD.call === 'function') FD.call('stash.hideBar', {}) } catch (_) {} }

  // 球态点整块 → 展开长条；条态点击空白不触发（只按钮响应）。
  pill.addEventListener('click', e => {
    if (!document.body.classList.contains('ball')) return
    if (e.target.closest('button')) return
    try { if (FD && typeof FD.call === 'function') FD.call('stash.showBar', {}) } catch (_) {}
  })
  const moreBtn = $('#more'); if (moreBtn) moreBtn.addEventListener('click', e => {
    e.stopPropagation()
    try { if (FD && typeof FD.call === 'function') FD.call('stash.openManager', {}) } catch (_) {}
  })
  const closeBtn = $('#close'); if (closeBtn) closeBtn.addEventListener('click', e => { e.stopPropagation(); closeWin() })
  const clearBtn = $('#clear'); if (clearBtn) clearBtn.addEventListener('click', async e => {
    e.stopPropagation()
    try { const ids = items.map(i => i.id); if (ids.length) await call('stash.remove', { ids }); await refresh() } catch (_) {}
  })

  // 宿主补间会连续触发 resize：形状每帧即时更新（radius 连续），重排内容稍防抖。
  let paintTimer = 0
  window.addEventListener('resize', () => {
    shape()
    clearTimeout(paintTimer)
    paintTimer = setTimeout(() => { paint(); measure() }, 120)
  })
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeWin() })
  window.addEventListener('dragenter', () => document.body.classList.add('dragover'))
  window.addEventListener('dragleave', () => document.body.classList.remove('dragover'))
  document.addEventListener('dragover', e => e.preventDefault())
  document.addEventListener('drop', e => e.preventDefault())
  if (FD && FD.fileDrop && typeof FD.fileDrop.onEvent === 'function') {
    try {
      FD.fileDrop.onEvent(ev => {
        if (!ev) return
        if (ev.phase === 'enter') document.body.classList.add('dragover')
        else if (ev.phase === 'leave') document.body.classList.remove('dragover')
        else if (ev.phase === 'drop') { document.body.classList.remove('dragover'); refresh() }
      })
    } catch (_) {}
  }
  shape()
  refresh()
  setInterval(refresh, 1500)
})()
