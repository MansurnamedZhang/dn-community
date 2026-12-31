const signed = /^\/api\/images\/[a-f0-9]{48}\?access=\d{1,16}\.[a-f0-9]{64}&video=1$/
const origin = /^https:\/\/[a-z0-9.-]+(?:\/dn-community)?$/

export function postVideoUrl(path: string, base: string) {
  if (
    typeof path !== 'string' ||
    !signed.test(path) ||
    (base !== '' && base !== 'http://127.0.0.1:37861' && !origin.test(base))
  )
    throw new Error('视频地址无效')
  return base + path
}

// Claim the slot before starting a request. A second tap cancels even an unfinished download.
let active: (() => void) | undefined
const pages = new WeakSet<object>()

// uni-app binds onHide to the page. Avoid retaining every removed feed component.
export function watchPlaybackPage(page: object, bind: (stop: () => void) => void) {
  if (pages.has(page)) return
  pages.add(page)
  bind(() => active?.())
}

export function claimPlayback(stop: () => void) {
  active?.()
  active = stop
  return () => {
    if (active === stop) active = undefined
  }
}

// Check complete outer boxes before writing. The server validates tracks and samples.
export function completeVideo(data: ArrayBuffer, upload = false) {
  if (data.byteLength > 5 * 1024 * 1024) return false
  const view = new DataView(data)
  const required = new Set(['ftyp', 'moov', 'mdat'])
  let count = 0
  for (let offset = 0; offset < data.byteLength; ) {
    const remaining = data.byteLength - offset
    if (remaining < 8 || ++count > 1024) return false
    let size = view.getUint32(offset) || remaining
    const header = size === 1 ? 16 : 8
    if (header === 16) {
      if (remaining < 16 || view.getUint32(offset + 8)) return false
      size = view.getUint32(offset + 12)
    }
    if (size < header || size > remaining) return false
    const type = String.fromCharCode(...new Uint8Array(data, offset + 4, 4))
    if (type === 'moof') return false
    if (upload && type === 'moov') {
      // Quick preflight only. The server parses the sample tables and codec configuration.
      let config = false
      for (let pos = offset + header; pos + 4 <= offset + size; pos++) {
        const code = view.getUint32(pos)
        if (code === 0x61766343 || code === 0x68766343) {
          // avcC or hvcC
          config = true
          break
        }
      }
      if (!config) return false
    }
    if (size > header) required.delete(type)
    offset += size
  }
  return !required.size
}

// #ifdef MP-WEIXIN
const temporary = /^dn-clip-v1-\d+-\d+\.mp4$/
const files = new Set<string>()
let sequence = 0
let swept = false

function storage() {
  const dir = (uni as typeof uni & { env?: { USER_DATA_PATH?: string } }).env?.USER_DATA_PATH
  if (!dir) throw new Error('视频存储不可用')
  return { dir, fs: uni.getFileSystemManager() }
}

function remove(fs: ReturnType<typeof uni.getFileSystemManager>, path: string) {
  try {
    fs.unlinkSync(path)
  } catch {
    // A failed write may have left no file. Sweep any leftovers on next launch.
  }
}

export function cleanupPostVideos() {
  try {
    const { dir, fs } = storage()
    for (const name of fs.readdirSync(dir)) {
      const path = dir + '/' + name
      if (temporary.test(name) && !files.has(path)) remove(fs, path)
    }
    swept = true
  } catch {
    // The native file system may not be ready on launch.
  }
}

export async function requestPostVideo(
  path: string,
  base: string,
  transfer: { abort?: () => void; current: () => boolean },
) {
  const url = postVideoUrl(path, base)
  if (!base || !transfer.current()) throw new Error('视频不可用')
  const { dir, fs } = storage()
  const data = await new Promise<ArrayBuffer>((resolve, reject) => {
    const task = uni.request({
      url,
      method: 'GET',
      header: { 'X-DN-Client': 'weixin' },
      responseType: 'arraybuffer',
      dataType: 'text',
      redirect: 'manual',
      enableCache: false,
      enableCookie: false,
      withCredentials: false,
      timeout: 30000,
      success({ statusCode, data }) {
        if (statusCode !== 200 || Object.prototype.toString.call(data) !== '[object ArrayBuffer]')
          return reject(new Error('视频加载失败'))
        resolve(data as ArrayBuffer)
      },
      fail: reject,
      complete: reject,
    })
    transfer.abort = () => {
      reject(new Error('视频请求已取消'))
      try {
        task?.abort?.()
      } catch {
        // The bridge can shut down before the page is unloaded.
      }
    }
  })
  transfer.abort = undefined
  if (!transfer.current() || !completeVideo(data)) throw new Error('视频不可用')
  if (!swept) cleanupPostVideos()
  const filePath = dir + '/dn-clip-v1-' + Date.now() + '-' + ++sequence + '.mp4'
  files.add(filePath)
  function release() {
    if (files.delete(filePath)) remove(fs, filePath)
  }
  try {
    await new Promise<void>((resolve, reject) => {
      fs.writeFile({ filePath, data, success: () => resolve(), fail: reject })
    })
    if (!transfer.current()) throw new Error('视频已失效')
    return { filePath, release }
  } catch (error) {
    release()
    throw error
  }
}
// #endif
