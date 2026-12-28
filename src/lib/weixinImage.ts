const origin = /^https:\/\/[a-z0-9.-]+(?:\/dn-community)?$/
const imagePath = /^\/api\/images\/[a-f0-9]{48}\?access=\d{1,16}\.[a-f0-9]{64}$/
const temporaryFile = /^dn-view-v1-\d+-\d+\.(?:jpg|png|webp)$/
const active = new Set<string>()
let sequence = 0
let swept = false

function userDirectory() {
  return (uni as typeof uni & { env?: { USER_DATA_PATH?: string } }).env?.USER_DATA_PATH
}

function remove(fs: ReturnType<typeof uni.getFileSystemManager>, path: string) {
  try {
    fs.unlinkSync(path)
  } catch {
    // A partial write may have left no file. Retry leftovers on next launch.
  }
}

export function cleanupWeixinImages(): void {
  try {
    const dir = userDirectory()
    if (!dir) return
    const fs = uni.getFileSystemManager()
    for (const name of fs.readdirSync(dir)) {
      const path = dir + '/' + name
      if (temporaryFile.test(name) && !active.has(path)) remove(fs, path)
    }
    swept = true
  } catch {
    // Storage may not be ready at launch. Retry before the first write.
  }
}

// Match the binary checks in server/input.mjs, including truncated responses.
function extension(data: ArrayBuffer) {
  const size = data.byteLength
  if (size >= 1.5 * 1024 * 1024) throw new Error('图片过大')
  const bytes = new Uint8Array(data)
  const matches = (offset: number, text: string) =>
    String.fromCharCode(...bytes.subarray(offset, offset + text.length)) === text
  // Keep the PNG EOF marker (0x1a) out of string literals. The MP minifier can
  // emit it verbatim, causing DevTools to omit the entire JS module.
  const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
  if (
    size > 12 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes[size - 2] === 255 &&
    bytes[size - 1] === 217
  )
    return 'jpg'
  if (size > 44 && signature.every((byte, i) => bytes[i] === byte) && matches(size - 8, 'IEND')) return 'png'
  if (
    size >= 20 &&
    matches(0, 'RIFF') &&
    new DataView(data).getUint32(4, true) + 8 === size &&
    matches(8, 'WEBP') &&
    ['VP8 ', 'VP8L', 'VP8X'].some((kind) => matches(12, kind))
  )
    return 'webp'
  throw new Error('图片内容与格式不符')
}

function requestImage(url: string) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const fail = () => reject(new Error('图片加载失败'))
    uni.request({
      url,
      method: 'GET',
      header: { 'X-DN-Client': 'weixin' },
      responseType: 'arraybuffer',
      dataType: 'text',
      timeout: 15000,
      success({ statusCode, data }) {
        // Native bridge responses may belong to a different JS realm.
        if (statusCode !== 200 || Object.prototype.toString.call(data) !== '[object ArrayBuffer]')
          return fail()
        resolve(data as ArrayBuffer)
      },
      fail,
    })
  })
}

export async function fetchWeixinImage(url: string, base: string) {
  if (!origin.test(base) || !url.startsWith(base) || !imagePath.test(url.slice(base.length)))
    throw new Error('图片地址无效')
  const dir = userDirectory()
  if (!dir) throw new Error('图片存储不可用')
  const fs = uni.getFileSystemManager()
  const data = await requestImage(url)
  const type = extension(data)

  if (!swept && !sequence) cleanupWeixinImages()
  const path = `${dir}/dn-view-v1-${Date.now()}-${++sequence}.${type}`
  active.add(path)
  function release() {
    if (active.delete(path)) remove(fs, path)
  }
  try {
    await new Promise<void>((resolve, reject) => {
      fs.writeFile({ filePath: path, data, success: () => resolve(), fail: reject })
    })
    return { path, release }
  } catch {
    release()
    throw new Error('图片保存失败')
  }
}
