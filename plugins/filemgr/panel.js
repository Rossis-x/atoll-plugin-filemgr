// 文件暂存的「子灵动岛」外部窗口页：单窗口多形态（球↔条）。
// 窗口几何由宿主补间；外观严格通过 Atoll 官方 `window.Atoll.theme` Hook（atoll:theme）实时跟随主岛：
//   - Atoll 3.0.2+ 首次就绪即下发只读主题快照（mode / dockMode / colors / appearance / islandTopLook / islandLook），
//     并在外观切换与拖动滑条预览期间实时广播 `plugin:theme-changed` → `atoll:theme`。
//   - 绝不读取宿主磁盘配置或硬编码本地透明参数。
;(function () {
  if (document.body && document.body.dataset && document.body.dataset.fmDual === '1' && !window.__FM_SUBISLAND__) return
  const $ = s => document.querySelector(s)
  const FD = window.Atoll || window.FishDock
  const call = (m, p) => (FD && typeof FD.call === 'function') ? FD.call(m, p) : Promise.reject(new Error('no bridge'))

  // ---- 官方 Atoll.theme Hook 外观跟随 -----------------------------------------
  // bridge.js 收到 atoll:theme 时已自动向 :root 写入 data-dock-theme / data-dock-mode / data-dock-glass
  // 以及 --dock-bg / --dock-text / --dock-muted / --dock-accent / --dock-line / --dock-glass-* 变量；
  // 此处通过 onChange Hook 精确同步主岛胶囊参数（islandTopLook / islandLook）与玻璃折光/边框细节。
  if (FD && FD.theme && typeof FD.theme.follow === 'function') {
    try { FD.theme.follow(true) } catch (_) {}
  }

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

  function clearPillOverrides(st) {
    for (const k of ['--pill-bg', '--pill-border', '--pill-blur', '--pill-shadow', '--pill-ctrl-bg', '--pill-ctrl-border', '--pill-ctrl-blur']) {
      st.removeProperty(k)
    }
  }

  function applyTheme(theme) {
    const st = document.documentElement.style
    clearPillOverrides(st)
    if (!theme || typeof theme !== 'object') return

    const colors = (theme.colors && typeof theme.colors === 'object') ? theme.colors : {}
    const app = (theme.appearance && typeof theme.appearance === 'object') ? theme.appearance : null
    const isLight = theme.mode === 'light'
    const modeKey = isLight ? 'light' : 'dark'
    const glass = app && app.glass && typeof app.glass === 'object' ? app.glass : null
    const isGlass = !!(glass && glass.enabled) || theme.dockMode === 'glass'

    // Atoll 3.0.2+ 在 appearance 下透传只读胶囊自定义外观：islandTopLook（顶部灵动岛）优先，其次 islandLook
    const customCapsules = (app && (app.islandTopLook || app.islandLook)) || null
    const mine = customCapsules && typeof customCapsules === 'object' && customCapsules[modeKey] && typeof customCapsules[modeKey] === 'object'
      ? customCapsules[modeKey]
      : null

    // 控件层：玻璃态用宿主 --dock-glass-control 与精确模糊变量（blur=0 时为 none，遵守 §2.3 约束 1）
    if (isGlass) {
      const cBlur = clampNum(glass && glass.controlBlur, 0, 40, 0)
      st.setProperty('--pill-ctrl-blur', cBlur > 0 ? `blur(${cBlur}px) saturate(150%)` : 'none')
    } else {
      st.setProperty('--pill-ctrl-blur', 'none')
    }

    // 表面层：若主岛胶囊存在自定义设置（bare / bg / op / blur / edge），则精确映射；
    // 否则完全交由宿主 --dock-bg / --dock-glass-surface 及实时滑条模糊变量驱动。
    if (mine) {
      if (mine.bare === true) {
        st.setProperty('--pill-bg', 'transparent')
        st.setProperty('--pill-border', 'transparent')
        st.setProperty('--pill-blur', 'none')
        st.setProperty('--pill-shadow', 'none')
        return
      }
      const baseRgb = parseRgb(mine.bg) || parseRgb(colors['--dock-bg']) || (isLight ? [243, 243, 243] : [20, 22, 28])
      const opPct = mine.op !== undefined ? clampNum(mine.op, 0, 100, isGlass ? clampNum(glass && glass.surfaceOp, 0, 100, 32) : 94) : (isGlass ? clampNum(glass && glass.surfaceOp, 0, 100, 32) : 94)
      const blurPx = mine.blur !== undefined ? clampNum(mine.blur, 0, 60, isGlass ? clampNum(glass && glass.surfaceBlur, 0, 32, 0) : 0) : (isGlass ? clampNum(glass && glass.surfaceBlur, 0, 32, 0) : 0)
      st.setProperty('--pill-bg', opPct <= 0 ? 'transparent' : rgba(baseRgb, opPct / 100))
      st.setProperty('--pill-blur', blurPx > 0 ? `blur(${blurPx}px) saturate(180%) brightness(1.06)` : 'none')
      if (mine.edge === 'none') {
        st.setProperty('--pill-border', 'transparent')
        st.setProperty('--pill-shadow', 'none')
      } else if (mine.edge === 'ring') {
        const accent = colors['--dock-accent'] || (isLight ? '#005fb8' : '#5e9bff')
        st.setProperty('--pill-border', accent)
        st.setProperty('--pill-shadow', `0 0 0 1px ${accent}`)
      }
      return
    }

    if (isGlass) {
      const sOp = clampNum(glass && glass.surfaceOp, 0, 100, 32)
      const sBlur = clampNum(glass && glass.surfaceBlur, 0, 32, 0)
      // 遵守 liquid-glass-hooks.md §2.3：blur=0 时严禁残留写死模糊；op=0 全透时保留高光边框与柔光
      st.setProperty('--pill-bg', sOp <= 0 ? 'transparent' : (colors['--dock-glass-surface'] || rgba(isLight ? [246, 247, 250] : [24, 26, 36], sOp / 100)))
      st.setProperty('--pill-blur', sBlur > 0 ? `blur(${sBlur}px) saturate(180%) brightness(1.06)` : 'none')
      if (app && app.glassTinted && colors['--dock-accent']) {
        const accRgb = parseRgb(colors['--dock-accent'])
        if (accRgb) {
          st.setProperty('--pill-border', rgba(accRgb, isLight ? 0.34 : 0.28))
        }
      }
    } else {
      st.setProperty('--pill-blur', 'none')
      st.setProperty('--pill-shadow', 'none')
    }
  }

  let offTheme = null
  if (FD && FD.theme && typeof FD.theme.onChange === 'function') {
    try {
      offTheme = FD.theme.onChange(applyTheme)
    } catch (_) {}
  }
  window.addEventListener('pagehide', () => {
    if (typeof offTheme === 'function') { try { offTheme() } catch (_) {} offTheme = null }
  }, { once: true })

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
    try { const r = await call('stash.list', {}); items = (r && r.items) || [] } catch (_) { items = [] }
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
