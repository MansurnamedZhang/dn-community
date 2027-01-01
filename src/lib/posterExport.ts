import type { ComponentPublicInstance } from 'vue'
import type { PosterContent } from './poster'
import { illustration, type PosterArtwork } from './posterArt'
import { drawPoster } from './posterDraw'
import { isLocalPosterPhoto, loadPosterPhoto } from './posterPhoto'

export interface PosterImage {
  src: string
  dispose: () => void
  save: () => Promise<void>
  share?: () => Promise<void>
}

const width = 1080
const height = 1440
const failed = '海报生成失败，请重试'
const stale = '海报已更新'

async function render(
  canvas: HTMLCanvasElement,
  content: PosterContent,
  isCurrent: () => boolean,
  art: PosterArtwork | undefined,
  createImage: () => HTMLImageElement,
) {
  if (!isCurrent()) throw new Error(stale)
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(failed)
  let image: HTMLImageElement | undefined
  if (art) {
    const local = art.key === 'custom' ? isLocalPosterPhoto(art.src) : illustration(art.key)?.src === art.src
    if (!local) throw new Error('请选择本地图片')
    image = await loadPosterPhoto(createImage(), art.src)
    if (!isCurrent()) throw new Error(stale)
  }
  drawPoster(ctx, content, art, image)
}

// A backgrounded page may never receive a native callback. A late export
// still owns its temporary file even if the sheet has already moved on.
function waitFor<T>(pending: Promise<T>, late?: (value: T) => void, timeout = 10_000) {
  return new Promise<T>((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(new Error(timeout === 10_000 ? '操作超时，请重试' : '系统尚未返回操作结果，请先确认是否完成'))
    }, timeout)
    pending.then(
      (value) => {
        clearTimeout(timer)
        if (expired) late?.(value)
        else resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function posterImage(
  src: string,
  release: () => void,
  save: PosterImage['save'],
  share?: PosterImage['share'],
) {
  let disposed = false
  let active = false
  function protect(action: () => Promise<void>) {
    async function perform() {
      try {
        await action()
      } finally {
        active = false
        if (disposed) release()
      }
    }
    return async () => {
      if (disposed) throw new Error('海报已失效，请重新生成')
      if (active) throw new Error('系统尚未返回操作结果，请勿重复操作')
      active = true
      // A timeout only ends the UI wait. The platform still owns the file until its callback.
      await waitFor(perform(), undefined, 120_000)
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    if (!active) release()
  }
  return { src, dispose, save: protect(save), share: share && protect(share) }
}

// #ifdef H5
const filename = 'DN营里见.png'

export function androidPoster() {
  return navigator.userAgent.includes('DNCommunityAndroid/')
}

async function saveAndroidPoster(blob: Blob) {
  const port = (window as Window & { dnPosterPort?: MessagePort }).dnPosterPort
  if (!port) throw new Error('无法连接系统保存功能，请重新打开应用后重试')
  if (port.onmessage) throw new Error('系统尚未返回操作结果，请勿重复操作')
  if (blob.type !== 'image/png' || blob.size > 8 * 1024 * 1024) throw new Error('海报文件异常，请重新生成')
  await new Promise<void>((resolve, reject) => {
    const reader = new FileReader()
    const finish = (status: unknown) => {
      port.onmessage = null
      if (status === 'saved') resolve()
      else if (status === 'cancelled') reject(new Error('已取消保存'))
      else reject(new Error('保存失败，请检查存储空间或更换保存位置'))
    }
    port.onmessage = (event) => finish(event.data)
    reader.onerror = reader.onabort = () => finish('failed')
    reader.onload = () => {
      try {
        port.postMessage(reader.result)
      } catch {
        finish('failed')
      }
    }
    reader.readAsDataURL(blob)
  })
}

function fileShare(blob: Blob) {
  try {
    if (!navigator.share || !navigator.canShare) return
    const files = [new File([blob], filename, { type: 'image/png' })]
    if (navigator.canShare({ files })) return () => navigator.share({ files })
  } catch {
    // Some embedded browsers expose Web Share but reject file queries.
  }
}

async function webImage(content: PosterContent, isCurrent: () => boolean, art?: PosterArtwork) {
  const canvas = document.createElement('canvas')
  await render(canvas, content, isCurrent, art, () => new Image())
  if (!isCurrent()) throw new Error(stale)
  const blob = await waitFor(new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png')))
  if (!isCurrent()) throw new Error(stale)
  if (!blob?.size) throw new Error(failed)
  const src = URL.createObjectURL(blob)
  async function save() {
    if (androidPoster()) return saveAndroidPoster(blob!)
    const link = document.createElement('a')
    if (!('download' in link)) throw new Error('请长按海报保存图片')
    link.href = src
    link.download = filename
    link.click()
    // Let the browser start reading the URL before a close can revoke it.
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return posterImage(src, () => URL.revokeObjectURL(src), save, fileShare(blob))
}
// #endif

// #ifdef MP-WEIXIN
function removeTempFile(path: string) {
  try {
    uni.getFileSystemManager().unlinkSync(path)
  } catch {
    // WeChat can already have reclaimed this temporary file.
  }
}

function saveToAlbum(filePath: string) {
  return new Promise<void>((resolve, reject) => {
    uni.saveImageToPhotosAlbum({
      filePath,
      success: () => resolve(),
      fail(error) {
        const denied = /auth|permission|denied|deny|授权|权限/i.test(error?.errMsg)
        reject(new Error(denied ? '请在设置中允许保存到相册' : '海报保存失败，请重试'))
      },
    })
  })
}

function shareImage(path: string) {
  return new Promise<void>((resolve, reject) => {
    uni.showShareImageMenu({
      path,
      needShowEntrance: false,
      success: () => resolve(),
      fail(error) {
        const failure = new Error('海报分享失败，请重试')
        if (/cancel|取消/i.test(error?.errMsg)) failure.name = 'AbortError'
        reject(failure)
      },
    })
  })
}

async function weixinImage(
  content: PosterContent,
  host: ComponentPublicInstance,
  isCurrent: () => boolean,
  art?: PosterArtwork,
) {
  const query = new Promise<HTMLCanvasElement & { createImage(): HTMLImageElement }>((resolve, reject) => {
    uni
      .createSelectorQuery()
      .in(host)
      .select('#dn-poster-canvas')
      .node((result) => (result?.node ? resolve(result.node) : reject(new Error(failed))))
      .exec()
  })
  const canvas = await waitFor(query)
  await render(canvas, content, isCurrent, art, () => canvas.createImage())
  if (!isCurrent()) throw new Error(stale)
  const exported = new Promise<string>((resolve, reject) => {
    // The legacy uni declaration requires canvasId even for a 2D node.
    const options: Omit<UniNamespace.CanvasToTempFilePathOptions, 'canvasId'> = {
      canvas,
      width,
      height,
      destWidth: width,
      destHeight: height,
      fileType: 'png',
      success: (result) => (result?.tempFilePath ? resolve(result.tempFilePath) : reject(new Error(failed))),
      fail: () => reject(new Error(failed)),
    }
    uni.canvasToTempFilePath(options as UniNamespace.CanvasToTempFilePathOptions)
  })
  const src = await waitFor(exported, removeTempFile)
  if (!isCurrent()) {
    removeTempFile(src)
    throw new Error(stale)
  }
  const share = typeof uni.showShareImageMenu === 'function' ? () => shareImage(src) : undefined
  return posterImage(
    src,
    () => removeTempFile(src),
    () => saveToAlbum(src),
    share,
  )
}
// #endif

export async function createPosterImage(
  content: PosterContent,
  host: ComponentPublicInstance,
  isCurrent: () => boolean = () => true,
  art?: PosterArtwork,
): Promise<PosterImage> {
  // #ifdef H5
  return webImage(content, isCurrent, art)
  // #endif
  // #ifdef MP-WEIXIN
  return weixinImage(content, host, isCurrent, art)
  // #endif
}
