import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { PhotonImage, resize, SamplingFilter } from '@cf-wasm/photon'

// A compressed upload can expand far beyond the Worker's memory limit. Check
// dimensions before entering WASM, allowing room for RGBA and resize scratch.
const maxPixels = 3 * 1024 * 1024
const maxEdge = 4096
// On a WASM trap, Photon can retain its copy of the encoded bytes before a
// PhotonImage exists to free. Reserve that space for the life of this instance.
// Healthy uploads don't consume this allowance. The largest supported images
// use ~52 MiB in WASM, so budget 20 bytes/pixel plus 8 MiB for occasional traps.
let trappedBytes = 0
const wasmBudget = maxPixels * 20 + 8 * 1024 ** 2
const failedDecodes = new Set()
const fingerprint = (data) => createHash('sha256').update(data).digest('hex')

function exifOrientation(bytes) {
  if (bytes.toString('latin1', 0, 6) === 'Exif\0\0') bytes = bytes.subarray(6)
  const tiff = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const order = tiff.getUint16(0)
  const little = order === 0x4949
  if ((!little && order !== 0x4d4d) || tiff.getUint16(2, little) !== 42) return null
  const ifd = tiff.getUint32(4, little)
  const count = tiff.getUint16(ifd, little)
  if (ifd < 8 || ifd + 2 + count * 12 > bytes.length) return null
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12
    if (tiff.getUint16(at, little) !== 0x112) continue
    if (tiff.getUint16(at + 2, little) !== 3 || tiff.getUint32(at + 4, little) !== 1) return null
    const orientation = tiff.getUint16(at + 8, little)
    return orientation >= 1 && orientation <= 8 ? orientation : null
  }
  return 1
}

function jpegHeader(bytes) {
  if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null
  let width, height, exif
  for (let i = 2; i < bytes.length; ) {
    if (bytes[i] !== 0xff) return null
    while (bytes[i] === 0xff) i++
    const marker = bytes[i++]
    const length = bytes.readUInt16BE(i)
    if (length < 2 || i + length > bytes.length) return null
    if (marker === 0xda) return { width, height, exif }
    if (marker === 0xe1 && bytes.toString('latin1', i + 2, i + 8) === 'Exif\0\0') {
      if (exif) return null
      exif = bytes.subarray(i + 2, i + length)
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4) {
      // Only 8-bit baseline or progressive JPEG, grayscale or RGB/YCbCr.
      if (![0xc0, 0xc2].includes(marker) || width !== undefined || length < 11 || bytes[i + 2] !== 8)
        return null
      const channels = bytes[i + 7]
      if (![1, 3].includes(channels) || length !== 8 + 3 * channels) return null
      height = bytes.readUInt16BE(i + 3)
      width = bytes.readUInt16BE(i + 5)
    }
    i += length
  }
  return null
}

function pngHeader(bytes) {
  if (bytes.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452' || bytes[24] > 8) return null
  let exif, pixels
  for (let i = 33; i + 12 <= bytes.length; ) {
    const end = i + 12 + bytes.readUInt32BE(i)
    const type = bytes.toString('latin1', i + 4, i + 8)
    // Skip animated images and independently compressed metadata.
    if (end > bytes.length || ['IHDR', 'acTL', 'iCCP', 'zTXt', 'iTXt'].includes(type)) return null
    if (type === 'eXIf') {
      if (exif) return null
      exif = bytes.subarray(i + 8, end - 4)
    }
    if (type === 'IDAT') pixels = true
    if (type === 'IEND' && pixels && end === bytes.length) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), exif }
    }
    i = end
  }
  return null
}

function webpHeader(bytes) {
  if (
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length ||
    bytes.toString('latin1', 8, 12) !== 'WEBP'
  )
    return null
  let width, height, exif, canvas
  for (let i = 12; i < bytes.length; ) {
    const type = bytes.toString('latin1', i, i + 4)
    const length = bytes.readUInt32LE(i + 4)
    const p = i + 8
    i = p + length + (length & 1)
    if (i > bytes.length) return null
    if (type === 'VP8X') {
      if (p !== 20 || length !== 10 || bytes[p] & 2) return null
      canvas = [bytes.readUIntLE(p + 4, 3) + 1, bytes.readUIntLE(p + 7, 3) + 1]
    } else if (type === 'VP8 ') {
      if (width !== undefined || length < 10 || bytes.readUIntBE(p + 3, 3) !== 0x9d012a) return null
      width = bytes.readUInt16LE(p + 6) & 0x3fff
      height = bytes.readUInt16LE(p + 8) & 0x3fff
    } else if (type === 'VP8L') {
      if (width !== undefined || length < 5 || bytes[p] !== 0x2f) return null
      const bits = bytes.readUInt32LE(p + 1)
      width = (bits & 0x3fff) + 1
      height = ((bits >>> 14) & 0x3fff) + 1
    } else if (type === 'EXIF' && !exif) {
      exif = bytes.subarray(p, p + length)
    } else if (!['ALPH', 'ICCP', 'XMP '].includes(type)) return null
  }
  // Extended WebP carries both a canvas and a frame size. Check both.
  if (canvas && (canvas[0] !== width || canvas[1] !== height)) return null
  return { width, height, exif }
}

// Photon decodes the stored pixels without applying EXIF. Map whole RGBA
// pixels after downsampling to avoid a second full-size image and interpolation.
function orient(image, orientation) {
  const w = image.get_width()
  const h = image.get_height()
  const swap = orientation >= 5
  const reverseX = [2, 3, 7, 8].includes(orientation)
  const reverseY = [3, 4, 6, 7].includes(orientation)
  const pixels = image.get_raw_pixels()
  const src = new Uint32Array(pixels.buffer, pixels.byteOffset, w * h)
  const dst = new Uint32Array(src.length)
  for (let y = 0; y < h; y++) {
    const v = reverseY ? h - 1 - y : y
    for (let x = 0; x < w; x++) {
      const u = reverseX ? w - 1 - x : x
      dst[swap ? u * h + v : v * w + u] = src[y * w + x]
    }
  }
  return new PhotonImage(new Uint8Array(dst.buffer), swap ? h : w, swap ? w : h)
}

function encode(image, mime, quality, limit) {
  let png
  if (mime !== 'image/jpeg') {
    const data = image.get_bytes()
    if (data.length <= limit) png = { mime: 'image/png', data }
    if (png && data.length < 8192) return png
    const pixels = image.get_raw_pixels()
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) return png
  }
  const data = image.get_bytes_jpeg(quality)
  if (png && png.data.length <= data.length) return png
  return data.length <= limit ? { mime: 'image/jpeg', data } : null
}

const headers = new Map([
  ['image/jpeg', jpegHeader],
  ['image/png', pngHeader],
  ['image/webp', webpHeader],
])

export function makePhotoVariants(data, mime) {
  let image, bytes
  try {
    if (!(data instanceof Uint8Array || data instanceof ArrayBuffer) || data.byteLength > 1.5 * 1024 ** 2) {
      return null
    }
    bytes =
      data instanceof ArrayBuffer
        ? Buffer.from(data)
        : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    const header = headers.get(mime)?.(bytes)
    if (!header) return null
    const { width, height, exif } = header
    const edge = Math.max(width, height)
    if (!width || !height || edge > maxEdge || width * height > maxPixels) return null
    // An exhausted instance can recover after eviction. Don't persist a skipped rendition in this case.
    if (trappedBytes + width * height * 20 > wasmBudget) return undefined
    let orientation = exif ? exifOrientation(exif) : 1
    if (!orientation) return null
    if (failedDecodes.size && failedDecodes.has(fingerprint(bytes))) return null
    const result = orientation >= 5 ? { width: height, height: width } : { width, height }
    image = PhotonImage.new_from_byteslice(bytes)
    if (image.get_width() !== width || image.get_height() !== height) return null

    // Reuse the smaller image for the next step and release each predecessor
    // immediately. Base every target size on the original aspect ratio.
    let limit = bytes.length * 0.9
    const recompress = bytes.length > (mime === 'image/jpeg' ? 120 : 200) * 1024
    for (const [name, size, quality] of [
      ['preview', 960, 83],
      ['thumb', 360, 76],
      ['placeholder', 14],
    ]) {
      if (edge > size) {
        const scaled = (n) => Math.max(1, Math.round((n * size) / edge))
        const source = orientation === 1 ? result : header
        const next = resize(image, scaled(source.width), scaled(source.height), SamplingFilter.Triangle)
        image.free()
        image = next
      } else if (name !== 'preview' || !recompress) continue
      if (orientation !== 1) {
        const oriented = orient(image, orientation)
        image.free()
        image = oriented
        orientation = 1
      }
      if (name === 'placeholder') {
        const url = 'data:image/png;base64,' + Buffer.from(image.get_bytes()).toString('base64')
        if (url.length <= 1500 && url.length < limit) result.placeholder = url
      } else {
        const variant = encode(image, mime, quality, limit)
        if (variant) {
          result[name] = variant
          limit = variant.data.length * 0.9
        }
      }
    }
    return result
  } catch (error) {
    // Derivatives are optional. A malformed header or a decoder failure must
    // not prevent the caller from serving the original upload.
    if (error instanceof WebAssembly.RuntimeError) {
      // The minimum charge also bounds the number of remembered fingerprints.
      trappedBytes += Math.max(data.byteLength, 128 * 1024)
      failedDecodes.add(fingerprint(bytes))
    }
    return null
  } finally {
    image?.free()
  }
}
