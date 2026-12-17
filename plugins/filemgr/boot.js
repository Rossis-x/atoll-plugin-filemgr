// 单入口双形态引导：当 page.html 被宿主外部浮窗以 36x36 小球尺寸打开时，
// 立即切换为子灵动岛 DOM 与样式，从而避免在 Atoll 主侧边栏多出一个「文件暂存」主页。
// 零 innerHTML，严格遵守 CSP。
(() => {
  'use strict'
  const w = window.innerWidth || 0
  const h = window.innerHeight || 0
  // 子灵动岛初始窗口严格为 36x36（BALL_FRAME）；主设置页可见时 >= 500x400、parked 隐藏时为 0x0。
  const isSubisland = w > 0 && w <= 180 && h > 0 && h <= 180
  if (!isSubisland) {
    window.__FM_SUBISLAND__ = false
    return
  }

  window.__FM_SUBISLAND__ = true
  document.documentElement.dataset.fmSubisland = '1'
  document.title = '文件暂存'

  // 停用主页面样式表，只保留 subisland.css，确保透明背景与像素级外观与原 panel.html 完全一致
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const href = String(link.getAttribute('href') || '')
    if (!href.endsWith('subisland.css')) link.disabled = true
  }

  // 清空主管理页 DOM 节点（保留 script 节点），构建子灵动岛 DOM（纯 createElement）
  const body = document.body
  body.removeAttribute('data-layout')
  for (const child of [...body.children]) {
    if (child.tagName !== 'SCRIPT') child.remove()
  }

  const pill = document.createElement('div')
  pill.id = 'pill'

  const balln = document.createElement('span')
  balln.id = 'balln'

  const bar = document.createElement('div')
  bar.id = 'bar'

  const head = document.createElement('div')
  head.id = 'head'

  const title = document.createElement('span')
  title.id = 'title'
  title.textContent = '文件暂存'

  const mkBtn = (id, text, tip) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'btn'
    b.id = id
    b.textContent = text
    b.title = tip
    return b
  }
  head.append(
    title,
    mkBtn('more', '＋', '打开管理'),
    mkBtn('clear', '×', '移除全部'),
    mkBtn('close', '–', '收起'),
  )

  const chips = document.createElement('div')
  chips.id = 'chips'

  const empty = document.createElement('div')
  empty.id = 'empty'
  empty.textContent = '拖文件到主岛即可暂存'

  bar.append(head, chips, empty)
  pill.append(balln, bar)
  body.append(pill)
})()
