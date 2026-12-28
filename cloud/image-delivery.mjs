import { createCosTransport } from './cos-transport.mjs'
import { mirrorKeys } from '../server/image-mirror.mjs'
import { check } from '../server/input.mjs'
import { readImage } from '../server/image-access.mjs'

// A missing or unusable secret must never lock the community out of its originals.
export function deliveryConfig(secret) {
  if (!secret) return null
  try {
    const config = JSON.parse(secret)
    if (config.mode !== 'mirror' && config.mode !== 'live') return null
    return {
      transport: createCosTransport(config),
      live: config.mode === 'live',
      weixin: config.weixin === true,
      resumeVersion: config.resumeVersion,
    }
  } catch {
    console.error('Invalid COS configuration. Using the authenticated image origin.')
    return null
  }
}

// Only a ready, already-visible image can appear in the manifest. URLs point to
// authenticated ciphertext. Never include a decryption key in a snapshot.
export function addDelivery(sql, result, config, weixin) {
  const state = result.state
  if (!state?.me?.active || !config?.live || (weixin && !config.weixin)) return result
  const ids = new Set()
  const add = (path) => {
    const id = /^\/api\/images\/([a-f0-9]{48})\?access=/.exec(path)?.[1]
    if (id) ids.add(id)
  }
  for (const group of [state.entries, state.listings]) {
    for (const item of group || []) for (const path of item.images) add(path)
  }
  for (const meta of Object.values(state.imageMeta || {})) {
    add(meta.thumb)
    add(meta.preview)
  }
  if (!ids.size) return result
  try {
    const ready = mirrorKeys(sql, [...ids])
    if (ready.size) {
      const urls = {}
      for (const id of ready.keys()) urls[id] = config.transport.url(id)
      state.cdnImages = urls
    }
  } catch {
    console.error('Image delivery index unavailable. Using the authenticated image origin.')
  }
  return result
}

// The existing per-session image signature is checked on every cache miss.
// Never redirect the original URL or pass its access parameter to Tencent.
export function deliveryTicket(sql, url, config, weixin = false) {
  const { mime } = readImage(sql, url.pathname + url.search, url.pathname, true)
  check(config?.live && (!weixin || config.weixin), '请使用社区原图接口', 409)
  const id = url.pathname.slice('/api/images/'.length)
  const key = mirrorKeys(sql, [id]).get(id)
  check(key, '图片正在同步，请使用社区原图接口', 409)
  return { key, mime, url: config.transport.url(id) }
}
