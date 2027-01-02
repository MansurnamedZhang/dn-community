import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { appleLaunchLinks, iPhoneScreens } from '../scripts/apple-launch.mjs'

test('同为 414×896 的两种像素密度均有启动图，所有屏幕的输出文件名互不冲突', () => {
  const sizes = iPhoneScreens.flatMap(([w, h, scale]) => [
    `${w * scale}x${h * scale}`,
    `${h * scale}x${w * scale}`,
  ])
  assert.equal(new Set(sizes).size, sizes.length)
  assert.ok(sizes.includes('828x1792'))
  assert.ok(sizes.includes('1242x2688'))
})

test('iPhone 390×844 @3 横竖屏使用对应像素尺寸的本地启动图，居中保留圆角图标', async () => {
  const screens = iPhoneScreens.filter(([w, h, scale]) => w === 390 && h === 844 && scale === 3)
  const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90">
    <rect width="90" height="90" fill="#14553e"/><circle cx="45" cy="45" r="5" fill="#d8f88f"/>
  </svg>`
  const files = new Map()
  const html = appleLaunchLinks((file, png) => files.set(file, png), logo, screens)
  assert.equal(files.size, 2)
  assert.equal(html.match(/rel="apple-touch-startup-image"/g).length, 2)
  for (const [orientation, width, height] of [
    ['portrait', 1170, 2532],
    ['landscape', 2532, 1170],
  ]) {
    const file = `dn-start-${width}x${height}.png`
    const media = `screen and (device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3) and (orientation: ${orientation})`
    assert.ok(html.includes(`href="/${file}" media="${media}"`))
    const png = files.get(file)
    assert.ok(Buffer.isBuffer(png))
    const meta = await sharp(png).metadata()
    assert.deepEqual([meta.format, meta.width, meta.height], ['png', width, height])
    // Sample the 264px icon with a 1px border to check both sides of its edge.
    const pixels = await sharp(png)
      .extract({ left: width / 2 - 133, top: height / 2 - 133, width: 266, height: 266 })
      .ensureAlpha()
      .raw()
      .toBuffer()
    const pixel = (x, y) => pixels.readUInt32BE((y * 266 + x) * 4)
    assert.equal(pixel(133, 133), 0xd8f88fff)
    assert.equal(pixel(0, 133), 0xf6f7f4ff)
    assert.equal(pixel(1, 133), 0x14553eff)
    assert.equal(pixel(133, 264), 0x14553eff)
    assert.equal(pixel(133, 265), 0xf6f7f4ff)
    // A 66px corner radius meets the diagonal about 19px from the corner.
    assert.equal(pixel(18, 18), 0xf6f7f4ff)
    assert.equal(pixel(22, 22), 0x14553eff)
  }
})
