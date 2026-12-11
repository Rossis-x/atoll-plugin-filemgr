// 文件管理插件的外观模型：背景图片 + 分区域液态玻璃 + 字体颜色。
// 与 Atoll 官方插件（atoll.clash / atoll.magpie）保持同一套词汇、预设坐标与校验规则：
//   fill  0–100：区域底色不透明百分比（100 = 完全不透明）
//   blur  0–40 px：区域背景模糊半径（0 = 不模糊）
//   regions：main（主面与卡片）/ overlay（浮层与弹窗）/ control（控件与胶囊）

export const GLASS_REGIONS = ['main', 'overlay', 'control']

export const GLASS_PRESETS = Object.freeze({
  follow: null,
  off: { main: [100, 0], overlay: [100, 0], control: [100, 0] },
  light: { main: [82, 12], overlay: [84, 16], control: [86, 10] },
  balanced: { main: [60, 22], overlay: [62, 26], control: [72, 14] },
  clear: { main: [0, 8], overlay: [84, 24], control: [14, 6] },
  custom: null,
})

export const WALL_FITS = ['cover', 'contain']
export const DEFAULT_WALL_TRANSFORM = Object.freeze({
  fit: 'cover',
  scale: 100,
  x: 0,
  y: 0,
})

// 默认跟随 Atoll 宿主玻璃与主题字体设置，用户点任意预设或滑块后即时切换。
export const DEFAULT_APPEARANCE = Object.freeze({
  schema: 1,
  wallpaper: '',
  wall: DEFAULT_WALL_TRANSFORM,
  veil: 40,
  font: { text: '', dim: '' },
  fontDark: { text: '', dim: '' },
  fontDarkOn: false,
  fontFollow: true,
  glass: {
    preset: 'follow',
    main: { fill: 100, blur: 0 },
    overlay: { fill: 100, blur: 0 },
    control: { fill: 100, blur: 0 },
  },
})

export const WALLPAPER_LIMIT = 2 * 1024 * 1024
const WALLPAPER_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const WALLPAPER_MAX_BYTES_TEXT = Math.ceil(WALLPAPER_LIMIT * 4 / 3) + 64

const HEX = /^#[0-9a-fA-F]{6}$/
export const FONT_KEYS = ['text', 'dim']

export function isColor(value) {
  return typeof value === 'string' && HEX.test(value.trim())
}

export function colorPair(raw) {
  const out = { text: '', dim: '' }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of FONT_KEYS) if (isColor(raw[key])) out[key] = raw[key].trim().toLowerCase()
  return out
}

const clamp = (value, low, high, fallback) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(high, Math.max(low, Math.round(n)))
}

export function regionOf(value, fallback) {
  const base = fallback || { fill: 100, blur: 0 }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...base }
  return {
    fill: clamp(value.fill, 0, 100, base.fill),
    blur: clamp(value.blur, 0, 40, base.blur),
  }
}

export function wallOf(value, fallback) {
  const base = fallback || DEFAULT_WALL_TRANSFORM
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...base }
  const fit = WALL_FITS.includes(value.fit) ? value.fit : base.fit
  return {
    fit,
    scale: clamp(value.scale, 50, 300, base.scale),
    x: clamp(value.x, -100, 100, base.x),
    y: clamp(value.y, -100, 100, base.y),
  }
}

export function isWallpaper(value) {
  if (typeof value !== 'string' || !value) return false
  if (value.length > WALLPAPER_MAX_BYTES_TEXT) return false
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match) return false
  if (!WALLPAPER_TYPES.includes(match[1])) return false
  return match[2].length > 0
}

export function presetOf(glass) {
  for (const [name, shape] of Object.entries(GLASS_PRESETS)) {
    if (!shape) continue
    if (GLASS_REGIONS.every(r => glass[r].fill === shape[r][0] && glass[r].blur === shape[r][1])) return name
  }
  return 'custom'
}

export function normalize(raw) {
  const out = {
    schema: 1,
    wallpaper: '',
    wall: { ...DEFAULT_WALL_TRANSFORM },
    veil: 40,
    font: { text: '', dim: '' },
    fontDark: { text: '', dim: '' },
    fontDarkOn: false,
    fontFollow: true,
    glass: {
      preset: 'follow',
      main: { ...DEFAULT_APPEARANCE.glass.main },
      overlay: { ...DEFAULT_APPEARANCE.glass.overlay },
      control: { ...DEFAULT_APPEARANCE.glass.control },
    },
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  if (isWallpaper(raw.wallpaper)) out.wallpaper = raw.wallpaper
  out.wall = wallOf(raw.wall, out.wall)
  out.font = colorPair(raw.font)
  out.fontDark = colorPair(raw.fontDark)
  out.fontDarkOn = raw.fontDarkOn === true
  out.fontFollow = raw.fontFollow !== false
  out.veil = clamp(raw.veil, 0, 95, 40)
  const glass = raw.glass && typeof raw.glass === 'object' && !Array.isArray(raw.glass) ? raw.glass : {}
  for (const region of GLASS_REGIONS) out.glass[region] = regionOf(glass[region], out.glass[region])
  const named = GLASS_PRESETS[glass.preset]
  if (glass.preset === 'follow' || glass.preset === undefined) {
    out.glass.preset = glass.preset === 'follow' ? 'follow' : (raw.glass ? presetOf(out.glass) : 'follow')
  } else if (named && GLASS_REGIONS.every(r => out.glass[r].fill === named[r][0] && out.glass[r].blur === named[r][1])) {
    out.glass.preset = glass.preset
  } else {
    out.glass.preset = presetOf(out.glass)
  }
  return out
}

export function patch(appearance, change) {
  const next = normalize(appearance)
  if (!change || typeof change !== 'object' || Array.isArray(change)) return next
  if (change.veil !== undefined) next.veil = clamp(change.veil, 0, 95, next.veil)
  if (change.wall !== undefined && change.wall && typeof change.wall === 'object' && !Array.isArray(change.wall)) {
    next.wall = wallOf({ ...next.wall, ...change.wall }, next.wall)
  }
  if (change.font !== undefined) next.font = colorPair({ ...next.font, ...(change.font && typeof change.font === 'object' ? change.font : {}) })
  if (change.fontDark !== undefined) next.fontDark = colorPair({ ...next.fontDark, ...(change.fontDark && typeof change.fontDark === 'object' ? change.fontDark : {}) })
  if (change.fontDarkOn !== undefined) next.fontDarkOn = change.fontDarkOn === true
  if (change.fontFollow !== undefined) next.fontFollow = change.fontFollow === true
  const g = change.glass && typeof change.glass === 'object' && !Array.isArray(change.glass) ? change.glass : null
  if (g) {
    const hasRegion = GLASS_REGIONS.some(r => g[r] !== undefined)
    if (g.preset === 'follow' && !hasRegion) {
      next.glass.preset = 'follow'
      return next
    }
    const named = typeof g.preset === 'string' ? GLASS_PRESETS[g.preset] : null
    if (named) {
      for (const region of GLASS_REGIONS) {
        if (g[region] === undefined) next.glass[region] = { fill: named[region][0], blur: named[region][1] }
      }
    }
    for (const region of GLASS_REGIONS) {
      if (g[region] !== undefined) next.glass[region] = regionOf(g[region], next.glass[region])
    }
    next.glass.preset = presetOf(next.glass)
  }
  return next
}
