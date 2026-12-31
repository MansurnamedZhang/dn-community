import { gcm } from '@noble/ciphers/aes'
import { imageOrigin } from './imageOrigin'
// #ifdef H5
import { relayImages } from './webOrigins'
// #endif
import { imageExtension, imageRequestError } from './weixinImage'
// #ifdef MP-WEIXIN
import { requestWeixinImage } from './weixinImage'
// #endif

const cdnPath = /^\/dn-v1\/([a-f0-9]{48})\.bin\?sign=[a-f0-9]{32}&t=\d{10}$/
type Task = { abort?: () => void }
type Ticket = { key: string; mime: string; url?: string }

export function validCdnUrl(id: string, url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.startsWith(imageOrigin) &&
    cdnPath.exec(url.slice(imageOrigin.length))?.[1] === id
  )
}

async function request(url: string, kind: 'ticket' | 'cdn', weixin: boolean, task: Task): Promise<unknown> {
  try {
    // #ifdef MP-WEIXIN
    if (weixin) return await requestWeixinImage(url, kind, task)
    // #endif
    // #ifdef H5
    if (!weixin) {
      const controller = new AbortController()
      task.abort = () => controller.abort()
      const timer = setTimeout(task.abort, 6500)
      try {
        // Tickets stay with the current session. Only the configured CDN's
        // signed ciphertext can use the alias relay.
        const relay =
          kind === 'cdn' &&
          relayImages(globalThis.location?.origin) &&
          url.startsWith(imageOrigin) &&
          cdnPath.test(url.slice(imageOrigin.length))
        const response = await fetch(relay ? url.slice(imageOrigin.length) : url, {
          method: 'GET',
          mode: kind === 'ticket' || relay ? 'same-origin' : 'cors',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
        })
        if (response.status !== 200) throw imageRequestError(response.status)
        return await (kind === 'ticket' ? response.json() : response.arrayBuffer())
      } finally {
        clearTimeout(timer)
      }
    }
    // #endif
    throw imageRequestError()
  } finally {
    task.abort = undefined
  }
}

function decrypt(body: ArrayBuffer, { key, mime }: Ticket) {
  if (body.byteLength <= 28 || body.byteLength >= 1.5 * 1024 * 1024 + 28) return
  const secret = new Uint8Array(32)
  try {
    for (let i = 0; i < secret.length; i++) secret[i] = parseInt(key.slice(2 * i, 2 * i + 2), 16)
    const bytes = new Uint8Array(body)
    const data = gcm(secret, bytes.subarray(0, 12)).decrypt(bytes.subarray(12)).buffer
    const ext = imageExtension(data)
    if (mime === 'image/' + (ext === 'jpg' ? 'jpeg' : ext)) return { data, mime }
  } catch {
    // Neither a failed authentication tag nor an invalid image may reach the viewer.
  } finally {
    secret.fill(0)
  }
}

export async function downloadCdnImage(
  entry: Task & { url: string; cancelled: boolean },
  weixin: boolean,
  id: string,
  url: string,
) {
  const auth: Task = {}
  const binary: Task = {}
  entry.abort = () => {
    auth.abort?.()
    binary.abort?.()
  }
  // Handle CDN rejection immediately, but wait for the origin's authorization decision first.
  const fetchBinary = (target: string) =>
    request(target, 'cdn', weixin, binary).catch((error) => error?.status)
  try {
    const encrypted = fetchBinary(url)
    let ticket: Ticket
    try {
      const response = await request(entry.url + '&delivery=1', 'ticket', weixin, auth)
      ticket = typeof response === 'string' ? JSON.parse(response) : (response as Ticket)
    } catch (error) {
      const status = (error as { status?: number })?.status ?? 0
      if (status >= 400 && status < 500 && status !== 409) throw imageRequestError(status)
      return
    }
    if (entry.cancelled || typeof ticket?.key !== 'string' || !/^[a-f0-9]{64}$/.test(ticket.key)) return
    let body = await encrypted
    if (body === 403 && !entry.cancelled && ticket.url !== url && validCdnUrl(id, ticket.url))
      body = await fetchBinary(ticket.url)
    if (!entry.cancelled && Object.prototype.toString.call(body) === '[object ArrayBuffer]')
      return decrypt(body as ArrayBuffer, ticket)
  } finally {
    entry.abort()
    entry.abort = undefined
  }
}
