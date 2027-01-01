import assert from 'node:assert/strict'
import test from 'node:test'
import { coverPixels, coverSize } from '../src/lib/coverSizing.ts'

test('封面按容器和像素密度选择长边规格，小图可复用 360px 缩略图', () => {
  const mobile = { width: 358, height: 211, dpr: 1 }
  const ratio = 1500 / 840
  assert.equal(coverSize(mobile, ratio), 'thumb')
  assert.equal(coverSize({ ...mobile, dpr: 2 }, ratio), 'preview')
  assert.equal(coverSize({ width: 720, height: 250, dpr: 1 }, ratio), 'preview')
  assert.equal(coverSize({ width: 100, height: 80, dpr: 2 }, ratio), 'thumb')
})

test('裁满容器时计入被裁切部分，未测得尺寸时保留预览图', () => {
  const frame = { width: 320, height: 160, dpr: 1 }
  assert.equal(coverPixels(frame, 3), 480)
  assert.equal(coverPixels(frame, 0.5), 640)
  assert.equal(coverSize(frame, 0.5), 'preview')
  assert.equal(coverSize({ ...frame, width: 0 }), 'preview')
})
