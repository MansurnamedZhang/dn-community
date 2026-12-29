import { create } from 'qrcode/lib/core/qrcode.js'
import type { PosterContent } from './poster'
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
  topic: '扫码查看话题',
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
  ctx.fillText('杭州创营', 182, 105)
  font(ctx, 30, true)
  ctx.fillText('OPC 社区', 394, 109)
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

function fitTitle(ctx: Context, text: string, width: number, height: number, max: number) {
  for (let size = max; size >= 24; size -= 2) {
    font(ctx, size, true)
    const rows = lines(ctx, text, width)
    if (rows.length * size * 1.16 > height) continue
    if (rows.length > 1) {
      // Try an even break before falling back to the widest safe line.
      const average = ctx.measureText(text).width / rows.length
      const even = lines(ctx, text, Math.min(width, average + 0.72 * size))
      if (even.length === rows.length) return { rows: even, size }
    }
    return { rows, size }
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
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (!w || !h) throw new Error('图片无法读取')
  if (art.fit === 'contain') {
    const scale = Math.min(1080 / w, 720 / h)
    ctx.drawImage(image, (1080 - w * scale) / 2, 370 + (720 - h * scale) / 2, w * scale, h * scale)
  } else {
    const scale = Math.max(1080 / w, 720 / h)
    const sw = Math.min(w, 1080 / scale)
    const sh = Math.min(h, 720 / scale)
    ctx.drawImage(image, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 370, 1080, 720)
  }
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
    if (art) {
      if (!image) throw new Error('图片未加载')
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
    ctx.fillStyle = '#17684d'
    font(ctx, 26, true)
    ctx.fillText('DN  /  HANGZHOU', 78, 1165)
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
    font(ctx, 33)
    ctx.fillStyle = '#47615b'
    ctx.fillText('登录或凭邀请码加入后查看', 78, 1340)
    qrCode(ctx, content.url)
  } finally {
    ctx.restore()
  }
}
