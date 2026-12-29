import { create } from 'qrcode/lib/core/qrcode.js'
import type { PosterContent, PosterSummary } from './poster'
import { illustrations, type PosterArtwork } from './posterArt'
import { drawHangzhou } from './posterScene'

type Context = CanvasRenderingContext2D
const inks = {
  lake: { headline: '#093e34', accent: '#167058', stroke: '#badc68' },
  sunset: { headline: '#512d25', accent: '#8e4229', stroke: '#ffab56' },
  night: { headline: '#fff9de', accent: '#cbebeb', stroke: '#589889' },
}
const headings = { event: '活动邀请', topic: '社区话题', note: '社区动态', listing: '成员橱窗' }
const actions = {
  event: '扫码查看活动',
  topic: '扫码参与讨论',
  note: '扫码查看动态',
  listing: '扫码逛小橱窗',
}

function font(ctx: Context, size: number, bold = false) {
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif'
}

function brand(ctx: Context, ink: string, tag: string) {
  const x = 74,
    y = 60,
    side = 86,
    r = 22
  ctx.fillStyle = '#13513e'
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + side, y, x + side, y + side, r)
  ctx.arcTo(x + side, y + side, x, y + side, r)
  ctx.arcTo(x, y + side, x, y, r)
  ctx.arcTo(x, y, x + side, y, r)
  ctx.closePath()
  ctx.fill()
  font(ctx, 48, true)
  ctx.fillStyle = '#d5f693'
  ctx.fillText('D', 83, 107)
  ctx.fillStyle = '#ffffff'
  ctx.fillText('N', 113, 107)
  ctx.fillStyle = ink
  font(ctx, 47, true)
  ctx.fillText('营里见', 182, 105)
  font(ctx, 30, true)
  ctx.fillText('杭州创营 OPC 社区', 354, 109)
  if (!tag) return
  font(ctx, 34, true)
  ctx.fillRect(914 - ctx.measureText(tag).width, 102, 64, 2)
  ctx.textAlign = 'right'
  ctx.fillText(tag, 1006, 104)
  ctx.textAlign = 'left'
}

// Width comes from the platform font. Avoid hanging punctuation or an isolated final glyph.
function lines(ctx: Context, text: string, width: number) {
  const rows: string[] = []
  let line = ''
  for (const char of text) {
    if (line && ctx.measureText(line + char).width > width) {
      let next = ''
      if (/^[，。、？！：；”’）】,.:;!?)]$/.test(char)) {
        const parts = Array.from(line)
        next = parts.pop() || ''
        line = parts.join('')
      }
      rows.push(line.trim())
      line = next
    }
    line += char
  }
  if (line.trim()) rows.push(line.trim())
  return rows
}

// For two lines, prefer a natural pause (or a word boundary) near the middle.
// Otherwise balance by measured width rather than stranding one trailing word.
function balance(ctx: Context, text: string, width: number, rows: string[], size: number) {
  if (rows.length < 2) return rows
  const total = ctx.measureText(text).width
  if (rows.length === 2) {
    let best = total * 0.42
    let pair: string[] | undefined
    const punctuation = /[，、。？！：；,!?;:—\s]/gu
    while (punctuation.exec(text)) {
      const split = punctuation.lastIndex
      const left = text.slice(0, split).trim()
      const right = text.slice(split).trim()
      const a = ctx.measureText(left).width
      const b = ctx.measureText(right).width
      if (a <= width && b <= width && Math.abs(a - b) < best) {
        pair = [left, right]
        best = Math.abs(a - b)
      }
    }
    if (pair) return pair
  }
  const even = lines(ctx, text, Math.min(width, total / rows.length + 0.72 * size))
  return even.length === rows.length ? even : rows
}

function fitTitle(ctx: Context, text: string, width: number, height: number, max: number) {
  for (let size = max; size >= 24; size -= 2) {
    font(ctx, size, true)
    const rows = lines(ctx, text, width)
    if (rows.length * size * 1.16 > height) continue
    return { rows: balance(ctx, text, width, rows, size), size }
  }
  throw new Error('标题过长，请关闭摘要后重试')
}

function title(ctx: Context, content: PosterContent) {
  const { headline, accent, stroke } = inks[content.theme]
  const summary = content.summary
  const { size, rows } = summary
    ? fitTitle(ctx, summary.title, 686, 268, 110)
    : { size: 110, rows: ['在杭州，', '遇见新伙伴。'] }
  const height = size * 1.16
  const y = 328 - ((rows.length - 1) * height) / 2
  font(ctx, size, true)
  if (!summary) {
    ctx.lineWidth = 14
    ctx.lineCap = 'round'
    ctx.strokeStyle = stroke
    ctx.beginPath()
    ctx.moveTo(308, 452)
    ctx.quadraticCurveTo(471, 430, 622, 447)
    ctx.stroke()
  }
  ctx.fillStyle = headline
  rows.forEach((line, index) => ctx.fillText(line, 70, y + index * height))
  const detail = summary?.detail ?? '一起工作，分享灵感，也分享生活。'
  ctx.fillStyle = accent
  for (let s = 39; s >= 26; s--) {
    font(ctx, s, true)
    if (ctx.measureText(detail).width <= 690) break
  }
  ctx.fillText(detail, 78, 511)
}

// Text and QR sit on opaque paper, outside the 3:2 illustration. Even transparent
// photos, white screenshots and very tall portraits leave both areas legible.
function drawIllustrated(ctx: Context, content: PosterContent, art: PosterArtwork, image: HTMLImageElement) {
  const palette = illustrations.find((item) => item.key === art.key)
  const { paper, ink, accent } = palette ?? { paper: '#edf5ec', ink: '#103e32', accent: '#17684d' }
  const summary = content.summary
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, 1080, 1090)
  ctx.save()
  ctx.translate(0, -20)
  brand(ctx, ink, summary ? headings[summary.kind] : '社区邀请函')
  ctx.restore()
  const { size, rows } = fitTitle(ctx, summary?.title ?? '在杭州，遇见新伙伴。', 940, 148, 92)
  const y = 210 - (rows.length - 1) * size * 0.58
  ctx.fillStyle = ink
  rows.forEach((line, index) => ctx.fillText(line, 70, y + index * size * 1.16))
  const detail = summary?.detail ?? '一起工作，分享灵感，也分享生活。'
  ctx.fillStyle = accent
  for (let s = 40; s >= 26; s -= 2) {
    font(ctx, s, true)
    if (ctx.measureText(detail).width <= 930) break
  }
  ctx.fillText(detail, 76, 313)
  drawPicture(ctx, art, image, 370, 720)
}

function drawPicture(ctx: Context, art: PosterArtwork, image: HTMLImageElement, top: number, height: number) {
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (!w || !h) throw new Error('图片无法读取')
  if (art.fit === 'contain') {
    const scale = Math.min(1080 / w, height / h)
    ctx.drawImage(image, (1080 - w * scale) / 2, top + (height - h * scale) / 2, w * scale, h * scale)
  } else {
    const scale = Math.max(1080 / w, height / h)
    const sw = Math.min(w, 1080 / scale)
    const sh = Math.min(h, height / scale)
    ctx.drawImage(image, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, top, 1080, height)
  }
}

type Story = Extract<PosterSummary, { kind: 'event' | 'topic' }>
const papers = { lake: '#eff8ef', sunset: '#fff2e1', night: '#142948' }

// Measure before laying out the illustration. Longer addresses and introductions
// borrow space from the picture, never from the code or the title.
function layout(ctx: Context, s: Story, compact = false) {
  const event = s.kind === 'event'
  const heading = fitTitle(ctx, s.title, 940, compact ? 171 : 202, event ? 90 : 98)
  const bodySize = compact ? 35 : event ? 41 : 48
  font(ctx, bodySize)
  const bodyWidth = event ? 940 : 898
  const body = balance(ctx, s.intro, bodyWidth, lines(ctx, s.intro, bodyWidth), bodySize)
  const placeSize = compact ? 33 : 42
  font(ctx, placeSize)
  const place = event ? balance(ctx, s.location, 872, lines(ctx, s.location, 872), placeSize) : []
  const titleHeight = heading.size * 1.16
  const bodyHeight = bodySize * 1.43
  const placeHeight = placeSize * 1.3
  const titleY = 146
  const infoY = titleY + titleHeight * heading.rows.length + (event ? 26 : 0)
  const bodyY = infoY + (event ? 64 : 0) + place.length * placeHeight + (body.length ? 31 : 0)
  const height = bodyY + body.length * bodyHeight + 52
  if (height > 774 && !compact) return layout(ctx, s, true)
  return {
    top: Math.floor(1090 - height),
    heading,
    body,
    place,
    bodySize,
    placeSize,
    titleHeight,
    bodyHeight,
    placeHeight,
    titleY,
    infoY,
    bodyY,
  }
}

function box(ctx: Context, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function infoIcon(ctx: Context, y: number, pin: boolean, ink: string) {
  ctx.save()
  ctx.translate(92, y)
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = ctx.fillStyle = ink
  ctx.lineWidth = 4
  if (pin) {
    ctx.beginPath()
    ctx.arc(0, -4, 17, Math.PI * 0.8, Math.PI * 2.2)
    ctx.lineTo(0, 22)
    ctx.closePath()
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, -4, 5.5, 0, Math.PI * 2)
    ctx.fill()
  } else {
    box(ctx, -19, -15, 38, 35, 6)
    ctx.stroke()
    ctx.fillRect(-18, -5, 36, 4)
    ctx.fillRect(-11, -21, 4, 11)
    ctx.fillRect(7, -21, 4, 11)
  }
  ctx.restore()
}

function drawStory(
  ctx: Context,
  s: Story,
  theme: PosterContent['theme'],
  art?: PosterArtwork,
  image?: HTMLImageElement,
) {
  const {
    top,
    heading,
    body,
    place,
    bodySize,
    placeSize,
    titleHeight,
    bodyHeight,
    placeHeight,
    titleY,
    infoY,
    bodyY,
  } = layout(ctx, s)
  const { paper, ink, accent } = illustrations.find((a) => a.key === art?.key) ?? {
    paper: papers[theme],
    ink: inks[theme].headline,
    accent: inks[theme].accent,
  }
  const event = s.kind === 'event'
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, 1080, 1090)
  if (art && image) {
    drawPicture(ctx, art, image, 0, top + (art.fit === 'cover' ? 46 : 0))
  } else {
    ctx.save()
    ctx.translate(0, -Math.min(378, Math.max(202, 844 - top)))
    drawHangzhou(ctx, theme)
    ctx.restore()
  }
  ctx.save()
  ctx.translate(0, top)
  ctx.fillStyle = paper
  box(ctx, 0, 0, 1080, 1150 - top, 46)
  ctx.fill()
  if (theme !== 'night' && art?.key !== 'studio') {
    ctx.globalAlpha = 0.55
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.globalAlpha = 1
  }
  const type = event ? headings.event : s.detail
  font(ctx, 34, true)
  const pill = ctx.measureText(type).width + 54
  ctx.fillStyle = ink
  box(ctx, 70, 48, pill, 64, 32)
  ctx.fill()
  ctx.fillStyle = paper
  ctx.fillText(type, 97, 82)
  ctx.fillStyle = accent
  font(ctx, 35, true)
  const meta = event ? [s.category, s.limit].filter(Boolean).join('  ·  ') : '# ' + s.category
  const available = 1010 - (98 + pill + ctx.measureText(meta).width) - 42
  ctx.fillText(meta, 98 + pill, 81)
  const right = event ? s.price : s.status
  if (right) {
    let size = event ? 51 : 38
    font(ctx, size, true)
    while (ctx.measureText(right).width > available && size > 24) font(ctx, --size, true)
    const x = 1010 - ctx.measureText(right).width
    if (!event) {
      ctx.beginPath()
      ctx.arc(x - 26, 80, 8, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillText(right, x, 81)
  }
  font(ctx, heading.size, true)
  ctx.fillStyle = ink
  heading.rows.forEach((line, i) => ctx.fillText(line, 68, titleY + titleHeight * (i + 0.5)))
  if (event) {
    infoIcon(ctx, infoY + 24, false, accent)
    let size = 44
    font(ctx, size, true)
    while (ctx.measureText(s.detail).width > 872 && size > 24) font(ctx, --size, true)
    ctx.fillText(s.detail, 134, infoY + 25)
    if (place.length) {
      infoIcon(ctx, infoY + 64 + placeHeight / 2, true, accent)
      font(ctx, placeSize)
      place.forEach((line, i) => ctx.fillText(line, 134, infoY + 64 + placeHeight * (i + 0.5)))
    }
  } else if (body.length) {
    ctx.fillStyle = accent
    box(ctx, 72, bodyY + 8, 9, bodyHeight * body.length - 16, 4)
    ctx.fill()
  }
  font(ctx, bodySize)
  ctx.fillStyle = ink
  ctx.globalAlpha = 0.84
  body.forEach((line, i) => ctx.fillText(line, event ? 71 : 112, bodyY + bodyHeight * (i + 0.5)))
  ctx.restore()
}

function qrCode(ctx: Context, url: string) {
  // Canonical share URLs are ASCII. A byte segment works on WeChat without a TextEncoder shim.
  const data = Uint8Array.from(url, (c) => c.charCodeAt(0))
  const { modules } = create([{ data, mode: 'byte' }], { errorCorrectionLevel: 'Q' })
  const n = modules.size
  // Six-pixel cells for normal share links stay square even at 1/2 and 1/3 size.
  // Allow for a four-module quiet zone and rounding the origin to the nearest multiple of six.
  const step = 2 * Math.floor(172 / (n + 8))
  const left = Math.round((846 - (n * step) / 2) / 6) * 6
  const top = Math.round((1265 - (n * step) / 2) / 6) * 6
  ctx.fillStyle = '#102823'
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; ) {
      if (!modules.data[y * n + x]) {
        x++
        continue
      }
      const start = x
      while (x < n && modules.data[y * n + x]) x++
      ctx.fillRect(left + start * step, top + y * step, (x - start) * step, step)
    }
  }
}

export function drawPoster(
  ctx: Context,
  content: PosterContent,
  art?: PosterArtwork,
  image?: HTMLImageElement,
) {
  ctx.save()
  try {
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const s = content.summary
    const story = s?.kind === 'topic' || s?.kind === 'event'
    if (art && !image) throw new Error('图片未加载')
    if (story) {
      drawStory(ctx, s, content.theme, art, image)
    } else if (art && image) {
      drawIllustrated(ctx, content, art, image)
    } else {
      drawHangzhou(ctx, content.theme)
      brand(
        ctx,
        inks[content.theme].headline,
        content.summary ? headings[content.summary.kind] : '社区邀请函',
      )
      title(ctx, content)
    }
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 1090, 1080, 350)
    if (story) {
      ctx.save()
      ctx.translate(10, 1077)
      ctx.scale(0.85, 0.85)
      brand(ctx, '#143e33', '')
      ctx.restore()
    } else {
      ctx.fillStyle = '#17684d'
      font(ctx, 26, true)
      ctx.fillText('DN营里见', 78, 1165)
    }
    ctx.fillStyle = '#112f27'
    font(ctx, 58, true)
    ctx.fillText(content.summary ? actions[content.summary.kind] : '扫码进入社区', 74, 1250)
    ctx.lineWidth = 5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#15684f'
    ctx.beginPath()
    ctx.moveTo(465, 1248)
    ctx.lineTo(557, 1248)
    ctx.moveTo(537, 1228)
    ctx.lineTo(557, 1248)
    ctx.lineTo(537, 1268)
    ctx.stroke()
    ctx.fillStyle = '#47615b'
    const caption =
      s?.kind === 'event' ? [s.mode, s.deadline].filter(Boolean).join('  ·  ') : '登录或受邀加入后查看原文'
    for (let size = 33; size >= 23; size--) {
      font(ctx, size)
      if (ctx.measureText(caption).width <= 575) break
    }
    ctx.fillText(caption, 78, 1340)
    qrCode(ctx, content.url)
  } finally {
    ctx.restore()
  }
}
