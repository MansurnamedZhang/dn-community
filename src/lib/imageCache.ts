import { imageRequestError, isSignedImageUrl } from './weixinImage'
import { downloadCdnImage, validCdnUrl } from './imageCdn'
// #ifdef MP-WEIXIN
import { downloadWeixinImage, saveWeixinImage } from './weixinImage'
// #endif

const concurrency = 4
const maxImages = 48
const maxBytes = 16 * 1024 * 1024
const rank = { high: 0, normal: 1, low: 2 }
type Lease = { src: string; release: (broken?: boolean) => void }
type Resource = { src: string; size: number; dispose: () => void }
type Entry = {
  url: string
  priority: number
  waiting: { resolve: (lease: Lease) => void; reject: (error: unknown) => void }[]
  cancelled: boolean
  abort?: () => void
  retried?: boolean
  resource?: Resource
  refs: number
  broken?: boolean
}

let base = ''
let notifyDenied: ((url: string) => void) | undefined
const allowed = new Map<string, { id: string; url: string } | undefined>()
const entries = new Map<string, Entry>()
const queue = new Set<Entry>()
let running = 0
let count = 0
let bytes = 0

function denied() {
  return Object.assign(new Error('图片地址无效或授权已失效'), { fallback: false })
}

function remove(entry: Entry, reason: unknown = denied()) {
  entries.delete(entry.url)
  queue.delete(entry)
  entry.cancelled = true
  for (const waiter of entry.waiting) waiter.reject(reason)
  entry.waiting.length = 0
  entry.abort?.()
  if (entry.resource) {
    count--
    bytes -= entry.resource.size
    entry.resource.dispose()
  }
}

export function syncImageCache(
  origin: string,
  urls: readonly string[],
  cdnImages?: Record<string, string>,
  onDenied?: (url: string) => void,
): void {
  base = origin
  notifyDenied = onDenied
  allowed.clear()
  for (const url of urls) {
    if (!isSignedImageUrl(url, base)) continue
    const id = url.slice(base.length + '/api/images/'.length, url.indexOf('?'))
    const cdn = cdnImages?.[id]
    allowed.set(url, validCdnUrl(id, cdn) ? { id, url: cdn } : undefined)
  }
  // Revocation takes precedence over active views, including requests still writing to disk.
  for (const entry of entries.values()) if (!allowed.has(entry.url)) remove(entry)
}

export function clearImageCache(): void {
  syncImageCache('', [])
}

// Evict in last-access order. A displayed image stays pinned until its last view releases it.
function trim() {
  for (const entry of entries.values()) {
    if (count <= maxImages && bytes <= maxBytes) break
    if (entry.resource && !entry.refs) remove(entry)
  }
}

function lease(entry: Entry, resource: Resource): Lease {
  entry.refs++
  let released = false
  return {
    src: resource.src,
    release(broken = false) {
      if (released || entry.cancelled) return
      released = true
      entry.broken ||= broken
      if (--entry.refs) return
      if (entry.broken) remove(entry)
      trim()
    },
  }
}

async function download(entry: Entry): Promise<Resource> {
  const cdn = allowed.get(entry.url)
  const image = cdn && (await downloadCdnImage(entry, !!base, cdn.id, cdn.url))
  if (entry.cancelled) throw denied()
  // #ifdef MP-WEIXIN
  if (base) {
    if (!image && base === 'http://127.0.0.1:37861') return { src: entry.url, size: 0, dispose() {} }
    const file = image
      ? await saveWeixinImage(image.data, entry)
      : await downloadWeixinImage(entry.url, base, entry)
    return { src: file.path, size: file.size, dispose: file.release }
  }
  // #endif
  // #ifdef H5
  if (!base) {
    if (image) return objectUrl(new Blob([image.data], { type: image.mime }))
    const controller = new AbortController()
    entry.abort = () => controller.abort()
    // H5 offers a manual retry after 10s while still accepting the original response.
    const timer = setTimeout(entry.abort, 15000)
    try {
      const response = await fetch(entry.url, {
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      }).catch(() => {
        throw imageRequestError()
      })
      if (response.status !== 200) throw imageRequestError(response.status)
      const blob = await response.blob().catch(() => {
        throw imageRequestError()
      })
      if (entry.cancelled) throw denied()
      if (!/^image\/(jpeg|png|webp)$/.test(blob.type) || !blob.size || blob.size >= 1.5 * 1024 * 1024)
        throw new Error('图片内容与格式不符')
      return objectUrl(blob)
    } finally {
      clearTimeout(timer)
    }
  }
  // #endif
  throw denied()
}

// #ifdef H5
function objectUrl(blob: Blob): Resource {
  const src = URL.createObjectURL(blob)
  return { src, size: blob.size, dispose: () => URL.revokeObjectURL(src) }
}
// #endif

async function run(entry: Entry) {
  running++
  try {
    const resource = await download(entry)
    entry.abort = undefined
    if (entry.cancelled) return resource.dispose()
    entry.resource = resource
    count++
    bytes += resource.size
    for (const waiter of entry.waiting) waiter.resolve(lease(entry, resource))
    entry.waiting.length = 0
    trim()
  } catch (error) {
    if (entry.cancelled) return
    entry.abort = undefined
    const failure = error as ReturnType<typeof imageRequestError> | undefined
    if (entry.retried || !failure?.retry) {
      // The CDN handles its own HTTP failures. Only origin denial revokes sibling sizes.
      // Detach this entry before the store synchronously replaces the authorized snapshot.
      remove(entry, error)
      if (failure?.fallback === false && [401, 403, 404, 410].includes(failure.status))
        notifyDenied?.(entry.url)
      return
    }
    entry.retried = true
    const timer = setTimeout(() => enqueue(entry), 250)
    entry.abort = () => clearTimeout(timer)
  } finally {
    running--
    drain()
  }
}

function drain() {
  while (queue.size && running < concurrency) {
    let next: Entry | undefined
    for (const entry of queue) {
      if (!next || entry.priority < next.priority) next = entry
      if (next.priority === rank.high) break
    }
    if (!next) return
    queue.delete(next)
    void run(next)
  }
}

function enqueue(entry: Entry) {
  if (entry.cancelled) return
  // Collect the same render's requests before picking the first four.
  if (!queue.size) void Promise.resolve().then(drain)
  queue.add(entry)
}

export function prioritizeImage(url: string): void {
  const entry = entries.get(url)
  if (entry && !entry.resource) entry.priority = rank.high
}

export function acquireImage(
  url: string,
  priority: keyof typeof rank = 'normal',
  fresh = false,
): Promise<Lease> {
  if (!allowed.has(url)) return Promise.reject(denied())
  let entry = entries.get(url)
  const level = Math.min(entry?.priority ?? rank.low, rank[priority])
  if (entry && (!fresh || entry.resource)) {
    entries.delete(url)
    entry.priority = level
  } else {
    // Keep every subscriber on the replacement request, even if the old transfer finishes late.
    const waiting = entry?.waiting.splice(0) ?? []
    if (entry) remove(entry)
    entry = { url, priority: level, waiting, cancelled: false, refs: 0 }
    enqueue(entry)
  }
  entries.set(url, entry)
  if (entry.resource) return Promise.resolve(lease(entry, entry.resource))
  return new Promise((resolve, reject) => entry.waiting.push({ resolve, reject }))
}
