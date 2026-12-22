// 文件管理插件内联 SVG 图标库（零外链、零 innerHTML，纯 DOM createElementNS）。
(() => {
  'use strict'

  const NS = 'http://www.w3.org/2000/svg'

  function makeSvg(size, cls, nodes, viewBox = '0 0 24 24') {
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', viewBox)
    svg.setAttribute('width', String(size))
    svg.setAttribute('height', String(size))
    svg.setAttribute('fill', 'none')
    svg.setAttribute('aria-hidden', 'true')
    if (cls) svg.setAttribute('class', cls)
    for (const [tag, attrs] of nodes) {
      const node = document.createElementNS(NS, tag)
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
      svg.appendChild(node)
    }
    return svg
  }

  const EXT_MAP = {
    image: new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'tif', 'tiff', 'heic', 'heif', 'jfif', 'psd', 'ai', 'eps', 'tga', 'dds', 'raw', 'dng', 'cr2', 'nef', 'exr']),
    code: new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'pyw', 'ipynb', 'rs', 'go', 'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'hh', 'java', 'kt', 'kts', 'cs', 'fs', 'php', 'rb', 'swift', 'm', 'mm', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'bat', 'cmd', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'vue', 'svelte', 'astro', 'sql', 'lua', 'r', 'dart', 'zig', 'nim', 'pl', 'scala', 'groovy', 'gradle', 'cmake', 'proto', 'graphql', 'gql', 'glsl', 'hlsl', 'wgsl']),
    markdown: new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx']),
    word: new Set(['doc', 'docx', 'docm', 'rtf', 'odt', 'wps']),
    excel: new Set(['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'tsv', 'ods', 'et']),
    ppt: new Set(['ppt', 'pptx', 'pptm', 'odp', 'key', 'dps']),
    pdf: new Set(['pdf', 'epub', 'mobi', 'azw3', 'djvu', 'ofd', 'xps']),
    archive: new Set(['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'tbz2', 'txz', 'zst', 'cab', 'iso', 'dmg', 'apk', 'ipa', 'jar', 'war', 'ear', 'crx', 'xpi', 'vsix', 'atoll-plugin', 'fish-plugin']),
    audio: new Set(['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'wma', 'opus']),
    video: new Set(['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv', 'm4v']),
    config: new Set(['json', 'jsonc', 'json5', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'plist', 'properties', 'lock']),
    text: new Set(['txt', 'text', 'log', 'nfo', 'srt', 'vtt', 'ass', 'lrc', 'readme', 'license']),
  }

  function extOf(name) {
    const s = String(name || '')
    const i = s.lastIndexOf('.')
    return i > 0 ? s.slice(i + 1).toLowerCase() : ''
  }

  function fileCategory(name, isDir) {
    if (isDir) return 'dir'
    const ext = extOf(name)
    if (!ext) return 'file'
    for (const [cat, set] of Object.entries(EXT_MAP)) {
      if (set.has(ext)) return cat
    }
    return 'file'
  }

  function filterBucket(entry) {
    if (!entry) return 'other'
    if (entry.isDir) return 'dir'
    const cat = fileCategory(entry.name, false)
    if (cat === 'image') return 'image'
    if (cat === 'markdown' || cat === 'word' || cat === 'excel' || cat === 'ppt' || cat === 'pdf' || cat === 'text') return 'doc'
    if (cat === 'code' || cat === 'config') return 'code'
    if (cat === 'archive') return 'archive'
    return 'other'
  }

  function isPreviewableImage(name) {
    const ext = extOf(name)
    return ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'gif' || ext === 'webp' || ext === 'bmp' || ext === 'avif' || ext === 'ico' || ext === 'svg'
  }

  const DOC_SHELL = (fill, stroke, extra = []) => [
    ['path', { d: 'M6 3.5h7.6L18.5 8.4V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z', fill, stroke, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }],
    ['path', { d: 'M13.5 3.5V8.5h5', stroke, 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ...extra,
  ]

  const FILE_SHAPES = {
    dir: [
      ['path', { d: 'M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z', fill: 'rgba(245,184,65,0.22)', stroke: '#f5b841', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }],
      ['path', { d: 'M3.5 9.5h17', stroke: 'rgba(245,184,65,0.55)', 'stroke-width': 1.2 }],
    ],
    parent: [
      ['path', { d: 'M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z', fill: 'rgba(148,163,184,0.16)', stroke: '#94a3b8', 'stroke-width': 1.5, 'stroke-linejoin': 'round' }],
      ['path', { d: 'M12 15.5v-4.5m0 0-2 2m2-2 2 2', stroke: '#f5b841', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
    image: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5, fill: 'rgba(56,189,248,0.18)', stroke: '#38bdf8', 'stroke-width': 1.5 }],
      ['circle', { cx: 9, cy: 9.5, r: 1.5, fill: '#38bdf8' }],
      ['path', { d: 'm5.5 17 4.2-4.2 2.8 2.8 2.5-2.5 3.5 3.9', stroke: '#38bdf8', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
    code: DOC_SHELL('rgba(167,139,250,0.18)', '#a78bfa', [
      ['path', { d: 'm10 12.2-2 2 2 2m4-4 2 2-2 2', stroke: '#a78bfa', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ]),
    markdown: DOC_SHELL('rgba(96,165,250,0.18)', '#60a5fa', [
      ['path', { d: 'M8 16.5v-4.2l2 2.2 2-2.2v4.2m3.5-4.2v4.2m0 0-1.5-1.5m1.5 1.5 1.5-1.5', stroke: '#60a5fa', 'stroke-width': 1.45, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ]),
    word: DOC_SHELL('rgba(59,130,246,0.18)', '#3b82f6', [
      ['path', { d: 'M8 12h8M8 15h8M8 18h5', stroke: '#3b82f6', 'stroke-width': 1.5, 'stroke-linecap': 'round' }],
    ]),
    excel: DOC_SHELL('rgba(52,211,153,0.18)', '#34d399', [
      ['rect', { x: 7.5, y: 11.5, width: 9, height: 6, rx: 1, stroke: '#34d399', 'stroke-width': 1.3 }],
      ['path', { d: 'M7.5 14.5h9M11.5 11.5v6', stroke: '#34d399', 'stroke-width': 1.2 }],
    ]),
    ppt: DOC_SHELL('rgba(251,146,60,0.18)', '#fb923c', [
      ['rect', { x: 7.5, y: 11.5, width: 9, height: 5.5, rx: 1, stroke: '#fb923c', 'stroke-width': 1.4 }],
      ['path', { d: 'M12 17v2', stroke: '#fb923c', 'stroke-width': 1.4, 'stroke-linecap': 'round' }],
    ]),
    pdf: DOC_SHELL('rgba(248,113,113,0.18)', '#f87171', [
      ['path', { d: 'M8 13.5h8M8 16.5h5.5', stroke: '#f87171', 'stroke-width': 1.5, 'stroke-linecap': 'round' }],
      ['circle', { cx: 15.2, cy: 16.5, r: 1, fill: '#f87171' }],
    ]),
    archive: [
      ['rect', { x: 4, y: 4.5, width: 16, height: 15, rx: 2.5, fill: 'rgba(251,191,36,0.18)', stroke: '#fbbf24', 'stroke-width': 1.5 }],
      ['path', { d: 'M12 4.5v15', stroke: '#fbbf24', 'stroke-width': 1.4, 'stroke-dasharray': '2 2' }],
      ['rect', { x: 10.2, y: 9.5, width: 3.6, height: 4.5, rx: 1, fill: '#fbbf24' }],
    ],
    audio: [
      ['rect', { x: 4, y: 4.5, width: 16, height: 15, rx: 2.5, fill: 'rgba(244,114,182,0.18)', stroke: '#f472b6', 'stroke-width': 1.5 }],
      ['path', { d: 'M10.5 15.5V9.5l5-1.2v6', stroke: '#f472b6', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
      ['circle', { cx: 9.2, cy: 15.8, r: 1.4, fill: '#f472b6' }],
      ['circle', { cx: 14.2, cy: 14.6, r: 1.4, fill: '#f472b6' }],
    ],
    video: [
      ['rect', { x: 3.5, y: 5, width: 17, height: 14, rx: 2.5, fill: 'rgba(251,113,133,0.18)', stroke: '#fb7185', 'stroke-width': 1.5 }],
      ['polygon', { points: '10,9 16,12 10,15', fill: '#fb7185' }],
    ],
    config: DOC_SHELL('rgba(45,212,191,0.18)', '#2dd4bf', [
      ['path', { d: 'M9.5 11.8c-1 0-1 .8-1 1.6s-.8 1.1-.8 1.1.8.3.8 1.1 0 1.6 1 1.6M14.5 11.8c1 0 1 .8 1 1.6s.8 1.1.8 1.1-.8.3-.8 1.1 0 1.6-1 1.6', stroke: '#2dd4bf', 'stroke-width': 1.4, 'stroke-linecap': 'round' }],
    ]),
    text: DOC_SHELL('rgba(148,163,184,0.15)', '#94a3b8', [
      ['path', { d: 'M8 12.2h8M8 15h8M8 17.8h5', stroke: '#94a3b8', 'stroke-width': 1.4, 'stroke-linecap': 'round' }],
    ]),
    file: DOC_SHELL('rgba(156,163,175,0.14)', '#9ca3af', []),
  }

  function fileIcon(name, isDir, size = 16, opts = {}) {
    const cat = opts.parent ? 'parent' : fileCategory(name, isDir)
    const nodes = FILE_SHAPES[cat] || FILE_SHAPES.file
    return makeSvg(size, `fm-ico fm-ico-${cat}`, nodes)
  }

  const S = { stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
  const UI_SHAPES = {
    folderOpen: [
      ['path', { d: 'M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5V11', ...S }],
      ['path', { d: 'M3 11.5h15.5a1.5 1.5 0 0 1 1.45 1.88l-1.15 4.5A1.5 1.5 0 0 1 17.35 19H4.5A1.5 1.5 0 0 1 3 17.5v-10Z', ...S }],
    ],
    arrowUp: [
      ['path', { d: 'M12 19V5m0 0-5.5 5.5M12 5l5.5 5.5', ...S }],
    ],
    arrowLeft: [
      ['path', { d: 'M19 12H5m0 0 5.5-5.5M5 12l5.5 5.5', ...S }],
    ],
    palette: [
      ['path', { d: 'M12 3.5a8.5 8.5 0 1 0 0 17h1.4a2.1 2.1 0 0 0 1.5-3.55 1.8 1.8 0 0 1 1.3-3.05h1.3A3 3 0 0 0 20.5 11C20.5 6.8 16.7 3.5 12 3.5Z', ...S }],
      ['circle', { cx: 7.8, cy: 10.5, r: 1, fill: 'currentColor' }],
      ['circle', { cx: 10.8, cy: 7.6, r: 1, fill: 'currentColor' }],
      ['circle', { cx: 14.8, cy: 8.2, r: 1, fill: 'currentColor' }],
    ],
    image: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5, ...S }],
      ['circle', { cx: 8.8, cy: 9.2, r: 1.5, fill: 'currentColor' }],
      ['path', { d: 'M4.5 17.5 9.8 12.2l3.4 3.4 2.4-2.4 3.9 4.3', ...S }],
    ],
    refresh: [
      ['path', { d: 'M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5', ...S }],
    ],
    star: [
      ['path', { d: 'm12 3.8 2.45 4.96 5.47.8-3.96 3.86.94 5.45L12 16.3l-4.9 2.57.94-5.45-3.96-3.86 5.47-.8L12 3.8Z', ...S }],
    ],
    pin: [
      ['path', { d: 'M15 4.5 19.5 9l-2 2-1.2-.6-3.3 3.3.8 2.8-1.5 1.5-3.3-3.3L5 19l4.3-4.3-3.3-3.3 1.5-1.5 2.8.8 3.3-3.3-.6-1.2 2-1.7Z', ...S }],
    ],
    search: [
      ['circle', { cx: 11, cy: 11, r: 6.5, ...S }],
      ['path', { d: 'm16 16 4.5 4.5', ...S }],
    ],
    plus: [
      ['path', { d: 'M12 5v14M5 12h14', ...S }],
    ],
    copy: [
      ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2, ...S }],
      ['path', { d: 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1', ...S }],
    ],
    fileCopy: [
      ['path', { d: 'M8 4.5h6.5L18.5 8.5V16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 16V6A1.5 1.5 0 0 1 8 4.5Z', ...S }],
      ['path', { d: 'M4.5 9.5v9A1.5 1.5 0 0 0 6 20h7.5', ...S }],
    ],
    trash: [
      ['path', { d: 'M4.5 7h15M9.5 4h5M7 7l.8 11.5A1.5 1.5 0 0 0 9.3 20h5.4a1.5 1.5 0 0 0 1.5-1.5L17 7', ...S }],
    ],
    checkAll: [
      ['path', { d: 'm4.5 12.5 4 4 9.5-9.5M9.5 16.5l1.5 1.5 8.5-8.5', ...S }],
    ],
    eye: [
      ['path', { d: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z', ...S }],
      ['circle', { cx: 12, cy: 12, r: 2.6, ...S }],
    ],
    eyeOff: [
      ['path', { d: 'M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.3 3.3M6.5 6.8C4.2 8.4 2.5 12 2.5 12s3.5 6 9.5 6c1.8 0 3.4-.5 4.8-1.2M9.5 5.4A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.5 3.4', ...S }],
    ],
    list: [
      ['path', { d: 'M8.5 6.5h11M8.5 12h11M8.5 17.5h11', ...S }],
      ['circle', { cx: 4.8, cy: 6.5, r: 1, fill: 'currentColor' }],
      ['circle', { cx: 4.8, cy: 12, r: 1, fill: 'currentColor' }],
      ['circle', { cx: 4.8, cy: 17.5, r: 1, fill: 'currentColor' }],
    ],
    grid: [
      ['rect', { x: 4, y: 4, width: 6.5, height: 6.5, rx: 1.5, ...S }],
      ['rect', { x: 13.5, y: 4, width: 6.5, height: 6.5, rx: 1.5, ...S }],
      ['rect', { x: 4, y: 13.5, width: 6.5, height: 6.5, rx: 1.5, ...S }],
      ['rect', { x: 13.5, y: 13.5, width: 6.5, height: 6.5, rx: 1.5, ...S }],
    ],
    splitV: [
      ['rect', { x: 3.5, y: 4, width: 17, height: 16, rx: 2.5, ...S }],
      ['path', { d: 'M3.5 12h17', ...S }],
    ],
    splitH: [
      ['rect', { x: 3.5, y: 4, width: 17, height: 16, rx: 2.5, ...S }],
      ['path', { d: 'M12 4v16', ...S }],
    ],
    sidebarCollapse: [
      ['rect', { x: 3.5, y: 4, width: 17, height: 16, rx: 2.5, ...S }],
      ['path', { d: 'M9.5 4v16M15.5 9.5 13 12l2.5 2.5', ...S }],
    ],
    sidebarExpand: [
      ['rect', { x: 3.5, y: 4, width: 17, height: 16, rx: 2.5, ...S }],
      ['path', { d: 'M9.5 4v16M13 9.5 15.5 12 13 14.5', ...S }],
    ],
    close: [
      ['path', { d: 'M6 6l12 12M18 6 6 18', ...S }],
    ],
    chevronRight: [
      ['path', { d: 'm9.5 6.5 5.5 5.5-5.5 5.5', ...S }],
    ],
    tray: [
      ['path', { d: 'M4 13.5V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6.5M3.5 13.5h5.2l1.3 2.5h4l1.3-2.5h5.2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-3.5Z', ...S }],
    ],
    subisland: [
      ['circle', { cx: 12.5, cy: 12.5, r: 5, fill: 'currentColor', 'fill-opacity': 0.16, ...S }],
      ['circle', { cx: 5.2, cy: 7.5, r: 2.1, fill: 'currentColor' }],
      ['path', { d: 'M7.8 6.4A8.2 8.2 0 0 1 20 15.2', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', opacity: 0.65 }],
    ],
    network: [
      ['circle', { cx: 12, cy: 5.5, r: 2.2, ...S }],
      ['circle', { cx: 5.5, cy: 17.5, r: 2.2, ...S }],
      ['circle', { cx: 18.5, cy: 17.5, r: 2.2, ...S }],
      ['path', { d: 'M12 7.7v3.8M12 11.5 6.8 15.6M12 11.5l5.2 4.1', ...S }],
    ],
    bot: [
      ['rect', { x: 4.5, y: 7, width: 15, height: 11.5, rx: 3, ...S }],
      ['path', { d: 'M12 4v3M9 12.5h.01M15 12.5h.01M9.5 15.5h5', ...S }],
    ],
    terminal: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5, ...S }],
      ['path', { d: 'm7.5 9.5 3 2.5-3 2.5M12.5 14.5h4', ...S }],
    ],
    broom: [
      ['path', { d: 'M15.5 4.5 19.5 8.5M14 6l-5.5 5.5c-1.5 1.5-2.5 4-3 6.5 2.5-.5 5-1.5 6.5-3L17.5 9.5', ...S }],
      ['path', { d: 'm8.5 11.5 4 4', ...S }],
    ],
    shield: [
      ['path', { d: 'M12 3.5 5.5 6.2v5.4c0 4.2 2.8 7.5 6.5 8.9 3.7-1.4 6.5-4.7 6.5-8.9V6.2L12 3.5Z', ...S }],
      ['path', { d: 'm9.5 12 1.8 1.8 3.5-3.6', ...S }],
    ],
    externalLink: [
      ['path', { d: 'M14 4.5h5.5V10M19.5 4.5 11 13M18 13.5v4a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4', ...S }],
    ],
    archive: [
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 4, rx: 1, ...S }],
      ['path', { d: 'M5 8.5v9.5a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V8.5M10 12.5h4', ...S }],
    ],
    stop: [
      ['circle', { cx: 12, cy: 12, r: 8.5, ...S }],
      ['rect', { x: 9, y: 9, width: 6, height: 6, rx: 1, fill: 'currentColor' }],
    ],
    starFill: [
      ['path', { d: 'm12 3.5 2.6 5.3 5.9.8-4.2 4.1 1 5.8L12 16.7 6.7 19.5l1-5.8-4.2-4.1 5.9-.8L12 3.5Z', fill: '#f5b841', stroke: '#f5b841', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }],
    ],
    folderJump: [
      ['path', { d: 'M3.5 7A1.5 1.5 0 0 1 5 5.5h4l1.7 2H19a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5V7Z', ...S }],
      ['path', { d: 'm10.5 13 3.5-3.5m0 0h-2.5m2.5 0v2.5', ...S }],
    ],
    play: [
      ['polygon', { points: '7,5.5 19,12 7,18.5', fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linejoin': 'round' }],
    ],
    edit: [
      ['path', { d: 'M15.2 4.8a2.1 2.1 0 0 1 3 3L8.8 17.2 4.5 18.5l1.3-4.3 9.4-9.4Z', ...S }],
    ],
    upgrade: [
      ['circle', { cx: 12, cy: 12, r: 8.5, ...S }],
      ['path', { d: 'M12 15.5V8.5m0 0-3 3m3-3 3 3', ...S }],
    ],
    radar: [
      ['circle', { cx: 12, cy: 12, r: 8.5, ...S }],
      ['circle', { cx: 12, cy: 12, r: 4, ...S }],
      ['path', { d: 'M12 12 18 6', ...S }],
    ],
    github: [
      ['path', { d: 'M9 19c-4 1.2-4-2-5.5-2.5m11 5v-3.2a2.8 2.8 0 0 0-.8-2.2c2.7-.3 5.5-1.3 5.5-5.9a4.6 4.6 0 0 0-1.2-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.3 1.2a11.3 11.3 0 0 0-6 0C6.3 3.5 5.3 3.8 5.3 3.8a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 10.2c0 4.6 2.8 5.6 5.5 5.9a2.8 2.8 0 0 0-.8 2.2v3.2', ...S }],
    ],
    hardDrive: [
      ['path', { d: 'M21 12H3', ...S }],
      ['path', { d: 'M5.6 5.5 3 12v5.5A1.5 1.5 0 0 0 4.5 19h15a1.5 1.5 0 0 0 1.5-1.5V12l-2.6-6.5A1.5 1.5 0 0 0 17 4.5H7a1.5 1.5 0 0 0-1.4 1Z', ...S }],
      ['circle', { cx: 6.8, cy: 15.5, r: 0.9, fill: 'currentColor' }],
      ['circle', { cx: 10.2, cy: 15.5, r: 0.9, fill: 'currentColor' }],
    ],
    zap: [
      ['path', { d: 'M13 3 4.5 13.5H12l-1 7.5 8.5-10.5H12l1-7.5Z', ...S }],
    ],
    brand: [
      ['path', { d: 'M3.5 7A2 2 0 0 1 5.5 5h4.1l1.9 2.2H18.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7Z', fill: 'rgba(94,155,255,0.22)', stroke: 'var(--dock-accent,#5e9bff)', 'stroke-width': 1.7, 'stroke-linejoin': 'round' }],
      ['path', { d: 'M8 13h8M8 16h5', stroke: 'var(--dock-accent,#5e9bff)', 'stroke-width': 1.6, 'stroke-linecap': 'round' }],
    ],
  }

  function uiIcon(name, size = 14) {
    const nodes = UI_SHAPES[name] || UI_SHAPES.chevronRight
    return makeSvg(size, `fm-ui-ico fm-ui-${name}`, nodes)
  }

  window.FmIcons = Object.freeze({
    fileIcon,
    uiIcon,
    fileCategory,
    filterBucket,
    isPreviewableImage,
  })
})()
