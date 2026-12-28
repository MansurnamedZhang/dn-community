import assert from 'node:assert/strict'
import test from 'node:test'
import { PhotonImage } from '@cf-wasm/photon'
import { makePhotoVariants } from '../server/photo-variants.mjs'

// Deterministic gradients with enough texture to exercise real encoders.
function sample(w, h, mime, transparent = false) {
  const pixels = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const x = i % w
    const y = Math.floor(i / w)
    pixels[4 * i] = x >> 2
    pixels[4 * i + 1] = y >> 2
    pixels[4 * i + 2] = (((x + y) >> 2) % 128) + ((x * y + (x ^ y)) % 7)
    pixels[4 * i + 3] = transparent && x < w / 3 ? 95 : 255
  }
  const source = new PhotonImage(pixels, w, h)
  try {
    if (mime === 'image/jpeg') return source.get_bytes_jpeg(91)
    return mime === 'image/png' ? source.get_bytes() : source.get_bytes_webp()
  } finally {
    source.free()
  }
}

function inspect({ data, mime }, w, h) {
  assert.ok(data instanceof Uint8Array)
  assert.equal(mime, data[0] === 0xff ? 'image/jpeg' : 'image/png')
  const image = PhotonImage.new_from_byteslice(data)
  try {
    assert.equal(image.get_width(), w)
    assert.equal(image.get_height(), h)
    return image.get_raw_pixels()
  } finally {
    image.free()
  }
}

for (const [mime, w, h, alpha] of [
  ['image/jpeg', 1200, 800, false],
  ['image/png', 800, 1200, true],
  ['image/webp', 1200, 800, false],
  ['image/webp', 800, 1200, true],
]) {
  test(`${mime} ${w}x${h} keeps aspect ratio, transparency and original bytes`, () => {
    const data = sample(w, h, mime, alpha)
    const saved = data.slice()
    const input = mime === 'image/png' ? data.buffer : mime === 'image/jpeg' ? Buffer.from(data.buffer) : data
    const result = makePhotoVariants(input, mime)
    assert.deepEqual(data, saved)
    assert.equal(result.width, w)
    assert.equal(result.height, h)
    assert.ok(result.preview.data.length < data.length)
    assert.ok(result.thumb.data.length < result.preview.data.length)
    assert.ok(result.placeholder.length <= 1500)
    assert.match(result.placeholder, /^data:image\/png;base64,/)
    const inline = { mime: 'image/png', data: Buffer.from(result.placeholder.split(',')[1], 'base64') }
    for (const [part, size] of [
      [result.preview, 960],
      [result.thumb, 360],
      [inline, 14],
    ]) {
      const pixels = inspect(part, Math.round((w * size) / 1200), Math.round((h * size) / 1200))
      assert.equal(pixels[3], alpha ? 95 : 255)
      assert.equal(pixels.at(-1), 255)
    }
  })
}

function withExif(jpeg, orientation) {
  const app = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000000000000000000', 'hex')
  app.writeUInt16LE(orientation, 28)
  return Buffer.concat([jpeg.subarray(0, 2), app, jpeg.subarray(2)])
}

test('all eight EXIF orientations map the corner colors and displayed dimensions', () => {
  const jpeg = sample(800, 400, 'image/jpeg')
  // Red increases toward the right, green toward the bottom.
  const corners = ['0123', '1032', '3210', '2301', '0213', '2031', '3120', '1302']
  for (let orientation = 1; orientation <= 8; orientation++) {
    const swapped = orientation >= 5
    const result = makePhotoVariants(withExif(jpeg, orientation), 'image/jpeg')
    assert.deepEqual([result.width, result.height], swapped ? [400, 800] : [800, 400])
    assert.equal(result.preview, undefined)
    const [w, h] = swapped ? [180, 360] : [360, 180]
    const pixels = inspect(result.thumb, w, h)
    const colors = [0, w - 1, w * (h - 1), w * h - 1].map(
      (i) => Number(pixels[4 * i] > 100) + 2 * Number(pixels[4 * i + 1] > 50),
    )
    assert.equal(colors.join(''), corners[orientation - 1])
  }
  assert.equal(makePhotoVariants(withExif(jpeg, 9), 'image/jpeg'), null)
})

test('no upscaling or serving a larger derivative for an already tiny upload', () => {
  assert.deepEqual(makePhotoVariants(sample(8, 4, 'image/png'), 'image/png'), { width: 8, height: 4 })
  const flat = new PhotonImage(new Uint8Array(1200 * 400 * 4).fill(255), 1200, 400)
  try {
    const webp = flat.get_bytes_webp()
    const result = makePhotoVariants(webp, 'image/webp')
    assert.equal(result.thumb, undefined)
    assert.equal(result.preview, undefined)
    assert.ok(!result.placeholder || result.placeholder.length < webp.length)
  } finally {
    flat.free()
  }
})

test('large files below 960px get a cheaper preview without enlargement', () => {
  const png = sample(800, 600, 'image/png')
  const pixels = new Uint8Array(800 * 600 * 4)
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 73 + (i >> 3)) % 256
  const noisy = new PhotonImage(pixels, 800, 600)
  try {
    const jpeg = noisy.get_bytes_jpeg(98)
    for (const [data, mime] of [
      [png, 'image/png'],
      [jpeg, 'image/jpeg'],
    ]) {
      const result = makePhotoVariants(data, mime)
      assert.ok(result.preview.data.length <= data.length * 0.9)
      inspect(result.preview, 800, 600)
      inspect(result.thumb, 360, 270)
    }
  } finally {
    noisy.free()
  }
})

test('reject excessive dimensions, inconsistent WebP canvas and malformed inputs before decode', (t) => {
  const jpeg = Buffer.from(sample(32, 32, 'image/jpeg'))
  const png = Buffer.from(sample(32, 32, 'image/png'))
  const webp = Buffer.from(sample(32, 32, 'image/webp'))
  const canvas = Buffer.from('565038580a000000000000001f00001f0000', 'hex')
  const extended = Buffer.concat([webp.subarray(0, 12), canvas, webp.subarray(12)])
  extended.writeUInt32LE(extended.length - 8, 4)
  assert.equal(makePhotoVariants(extended, 'image/webp').width, 32)
  extended[24] = 30
  const decode = t.mock.method(PhotonImage, 'new_from_byteslice')
  jpeg.writeUInt16BE(65535, jpeg.indexOf(Buffer.from([0xff, 0xc0])) + 7)
  png.writeUInt32BE(2048, 16)
  png.writeUInt32BE(2048, 20)
  webp.writeUInt32LE(0x0fffffff, 21)
  for (const [data, mime] of [
    [jpeg, 'image/jpeg'],
    [png, 'image/png'],
    [webp, 'image/webp'],
    [extended, 'image/webp'],
    [jpeg, 'image/png'],
    [Buffer.alloc(1.5 * 1024 ** 2 + 1), 'image/png'],
    [png.subarray(0, 22), 'image/png'],
    [Buffer.of(1), 'image/jpeg'],
    [null, 'image/png'],
    [jpeg, 'image/gif'],
  ])
    assert.equal(makePhotoVariants(data, mime), null)
  assert.equal(decode.mock.callCount(), 0)
})

test('corrupt pixel data is not retried and does not break the next decode', (t) => {
  const png = Buffer.from(sample(64, 64, 'image/png'))
  const bad = Buffer.from(png)
  bad[bad.indexOf('IDAT') + 4] = 0
  const decode = t.mock.method(PhotonImage, 'new_from_byteslice')
  assert.equal(makePhotoVariants(Uint8Array.from(bad).buffer, 'image/png'), null)
  assert.equal(makePhotoVariants(bad, 'image/png'), null)
  assert.equal(decode.mock.callCount(), 1)
  assert.equal(makePhotoVariants(png, 'image/png').width, 64)
})

test('a failed encoder frees both WASM images and falls back to the original', (t) => {
  const jpeg = sample(600, 400, 'image/jpeg')
  const free = t.mock.method(PhotonImage.prototype, 'free')
  t.mock.method(PhotonImage.prototype, 'get_bytes_jpeg', () => {
    throw new Error('encode failed')
  })
  assert.equal(makePhotoVariants(jpeg, 'image/jpeg'), null)
  assert.equal(free.mock.callCount(), 2)
})
