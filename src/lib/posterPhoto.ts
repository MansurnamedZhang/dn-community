export interface PosterPhoto {
  src: string
  dispose: () => void
}

export interface PosterPicker {
  active: () => boolean
  closed: () => void
  cancel?: () => void
}

const unsupported = '仅支持 JPG、PNG 和 WebP 图片'
const unreadable = '图片读取失败，请重新选择'
const unavailable = '无法选择图片，请检查相册权限'
const selectionTimeout = 120_000

function checkBytes(size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error(unreadable)
  if (size > 12 * 1024 * 1024) throw new Error('请选择不超过 12 MB 的图片')
}

function checkDimensions(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0)
    throw new Error(unreadable)
  if (width * height > 24_000_000) throw new Error('请选择不超过 2400 万像素的图片')
}

async function timed<T>(pending: Promise<T>, failure = unreadable, ms = 10_000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pending.catch(() => {
        throw new Error(failure)
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('图片操作超时，请重试')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// On WeChat the image must be created by the same canvas that will draw it.
export async function loadPosterPhoto(image: HTMLImageElement, src: string) {
  try {
    await timed(
      new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject()
        image.src = src
      }),
    )
    checkDimensions(image.naturalWidth ?? image.width, image.naturalHeight ?? image.height)
    return image
  } finally {
    image.onload = image.onerror = null
  }
}

export function isLocalPosterPhoto(src: string) {
  // #ifdef H5
  return src.startsWith('blob:')
  // #endif
  // #ifdef MP-WEIXIN
  // DevTools uses a virtual http(s)://tmp/ host for local temporary files.
  return /^(?:wxfile:\/\/|https?:\/\/tmp\/).+/.test(src)
  // #endif
}

// #ifdef H5
async function chooseFile(picker?: PosterPicker) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'
  input.hidden = true
  document.body.appendChild(input)
  const nativeCancel = 'oncancel' in input
  let fallback: ReturnType<typeof setTimeout> | undefined
  function onFocus() {
    // Older pickers omit cancel. Allow change to run after window focus returns.
    clearTimeout(fallback)
    fallback = setTimeout(() => input.dispatchEvent(new Event('change')), 750)
  }
  try {
    return await timed(
      new Promise<File | undefined>((resolve) => {
        input.onchange = () => resolve(input.files?.[0])
        const cancel = () => resolve(undefined)
        input.oncancel = cancel
        if (picker) picker.cancel = cancel
        // Focus can return well before a cloud photo becomes available.
        if (!nativeCancel) {
          window.addEventListener('focus', onFocus, { once: true })
          document.addEventListener('pointerdown', onFocus, { once: true, capture: true })
        }
        input.click()
      }),
      unavailable,
      selectionTimeout,
    )
  } finally {
    if (picker) picker.cancel = undefined
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('pointerdown', onFocus, { capture: true })
    clearTimeout(fallback)
    input.onchange = input.oncancel = null
    input.remove()
  }
}

async function webPhoto(file: File, picker?: PosterPicker) {
  checkBytes(file.size)
  // Never trust the picker filter, filename or supplied MIME alone.
  const header = await timed(file.slice(0, 16).arrayBuffer())
  if (picker && !picker.active()) return
  const bytes = new Uint8Array(header)
  const matches = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte)
  let type: string
  if (matches([0xff, 0xd8, 0xff])) type = 'image/jpeg'
  else if (matches([137, 80, 78, 71, 13, 10, 26, 10])) type = 'image/png'
  else if (matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8)) type = 'image/webp'
  else throw new Error(unsupported)
  if (file.type && file.type !== type) throw new Error(unsupported)

  // The export canvas validates the pixels before it commits the replacement.
  const src = URL.createObjectURL(file)
  return { src, dispose: () => URL.revokeObjectURL(src) }
}
// #endif

// #ifdef MP-WEIXIN
async function albumPhoto(picker?: PosterPicker) {
  const file = await timed(
    new Promise<UniNamespace.MediaFile | undefined>((resolve, reject) => {
      uni.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album'],
        sizeType: ['compressed'],
        success: (result) => resolve(result.tempFiles?.[0]),
        fail(error) {
          if (/cancel|取消/i.test(error?.errMsg)) resolve(undefined)
          else reject()
        },
      })
    }),
    unavailable,
    selectionTimeout,
  )
  picker?.closed()
  if (!file || (picker && !picker.active())) return
  const src = file.tempFilePath
  if (!isLocalPosterPhoto(src)) throw new Error(unreadable)
  checkBytes(file.size)
  const info = await timed(
    new Promise<UniNamespace.GetImageInfoSuccessData>((resolve, reject) => {
      uni.getImageInfo({ src, success: resolve, fail: reject })
    }),
  )
  if (picker && !picker.active()) return
  if (!/^(?:jpe?g|png|webp)$/i.test(info.type || '')) throw new Error(unsupported)
  checkDimensions(info.width, info.height)
  // The picker owns this file. Only exported posters may be unlinked.
  return { src, dispose() {} }
}
// #endif

export async function pickPosterPhoto(picker?: PosterPicker): Promise<PosterPhoto | undefined> {
  // #ifdef H5
  const file = await chooseFile(picker)
  picker?.closed()
  if (file && (!picker || picker.active())) return webPhoto(file, picker)
  // #endif
  // #ifdef MP-WEIXIN
  return albumPhoto(picker)
  // #endif
}
