// 文件管理插件外观存取：独立落在插件 config/appearance.json，不与 prefs.json 互相干扰。
// 读永不抛错（缺失/损坏均回落默认外观），写走宿主原子 storage.write。
import { normalize, patch, isWallpaper, WALLPAPER_LIMIT, DEFAULT_WALL_TRANSFORM } from './appearance.mjs'

export const STORAGE_CATEGORY = 'config'
export const STORAGE_NAME = 'appearance.json'

async function readRaw(storage) {
  try {
    const stored = await storage.read(STORAGE_CATEGORY, STORAGE_NAME)
    if (stored == null) return null
    const text = typeof stored === 'string' ? stored : Buffer.isBuffer(stored) ? stored.toString('utf8') : String(stored)
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

async function writeRaw(storage, value) {
  try {
    await storage.write(STORAGE_CATEGORY, STORAGE_NAME, JSON.stringify(value))
  } catch (error) {
    const err = new Error('保存外观设置失败，请检查插件存储目录权限')
    err.code = 'APPEARANCE_SAVE_FAILED'
    err.cause = error
    throw err
  }
}

export async function readAppearance(storage) {
  return normalize(await readRaw(storage))
}

export async function savePatch(storage, change) {
  const next = patch(await readAppearance(storage), change)
  await writeRaw(storage, next)
  return next
}

export async function saveWallpaper(storage, { data, remove } = {}) {
  const current = await readAppearance(storage)
  if (remove === true) {
    const next = { ...current, wallpaper: '', wall: { ...DEFAULT_WALL_TRANSFORM } }
    await writeRaw(storage, next)
    return next
  }
  if (typeof data === 'string' && data.length > 0 && !isWallpaper(data)) {
    const err = new Error('背景图片格式无效或超过 2 MiB 上限，请选择 PNG、JPEG、GIF 或 WebP 图片')
    err.code = 'APPEARANCE_WALLPAPER_INVALID'
    throw err
  }
  const next = { ...current, wallpaper: data || '', wall: { ...DEFAULT_WALL_TRANSFORM } }
  await writeRaw(storage, next)
  return next
}

export { WALLPAPER_LIMIT }
