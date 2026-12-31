import { photoLimit } from './postMedia'

// Read during the clipboard event. Some WebViews expose items only, others expose
// the same File through both APIs. Never turn arbitrary HTML or links into requests.
export function mediaFiles(transfer: DataTransfer | null): File[] {
  if (!transfer) return []
  const files = Array.from(transfer.files || [])
  if (!files.length)
    for (const item of Array.from(transfer.items || [])) {
      const file = item.kind === 'file' && item.getAsFile()
      if (file) files.push(file)
    }
  return files
}

export async function clipboardMedia() {
  if (!window.isSecureContext || !navigator.clipboard?.read)
    throw new Error('请直接粘贴，或用下方按钮选择文件')
  let entries: ClipboardItems
  try {
    entries = await navigator.clipboard.read()
  } catch {
    throw new Error('无法读取剪贴板，请用 Ctrl / ⌘ + V 或选择文件')
  }
  const files: File[] = []
  for (const item of entries.slice(0, 5)) {
    // Prefer an MP4 over its poster. Only request one representation per item.
    const type = ['video/mp4', 'image/png', 'image/jpeg', 'image/webp'].find((t) => item.types.includes(t))
    if (!type) continue
    const blob = await item.getType(type)
    files.push(new File([blob], 'pasted.' + type.split('/')[1], { type }))
  }
  if (!files.length) throw new Error('没有可粘贴的图片或 MP4，请尝试拖入文件')
  return files
}

export function selectMovie(receive: (file: File) => void) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'video/mp4,.mp4'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) receive(file)
  }
  input.click()
}

// Pasted screenshots frequently exceed the image cap. Only transcode when
// necessary, use bounded canvases and keep the original locally untouched.
export async function preparePhoto(file: File, limit = photoLimit) {
  if (file.size < limit) return file
  if (file.size > 24 * 1024 * 1024) throw new Error('图片超过 24 MB，请缩小后再添加')
  if (limit < 32 * 1024) throw new Error('附件合计不能超过 5 MB，请先移除部分附件')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const match = (s: number[], offset = 0) => s.every((b, i) => header[i + offset] === b)
  if (
    !match([255, 216, 255]) &&
    !match([137, 80, 78, 71, 13, 10, 26, 10]) &&
    !(match([82, 73, 70, 70]) && match([87, 69, 66, 80], 8))
  )
    throw new Error('仅支持 JPG、PNG 和 WebP 图片')
  const photo = new Image()
  const src = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    photo.src = src
    await photo.decode()
    const width = photo.naturalWidth,
      height = photo.naturalHeight
    if (!width || !height || width * height > 48000000) throw new Error('图片分辨率过大，请缩小后再试')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器不支持压缩，请选择小于 1.5 MB 的图片')
    for (const [maxEdge, q] of [
      [2560, 0.9],
      [2048, 0.86],
      [1600, 0.82],
      [1200, 0.8],
      [900, 0.76],
    ]) {
      const scale = Math.min(1, maxEdge / Math.max(width, height))
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      context.drawImage(photo, 0, 0, canvas.width, canvas.height)
      let value = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', q))
      if (value?.type !== 'image/webp' && (!value || value.size >= limit)) {
        context.globalCompositeOperation = 'destination-over'
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        value = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', q))
      }
      if (value?.size && value.size < limit)
        return new File([value], 'compressed.' + value.type.split('/')[1], { type: value.type })
    }
    throw new Error('图片压缩后仍过大，请换一张或减少附件')
  } finally {
    URL.revokeObjectURL(src)
    canvas.width = canvas.height = 0
  }
}
