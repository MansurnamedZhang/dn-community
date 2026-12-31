import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

export async function packCovers(output) {
  // DevTools adds compiler overhead that isn't reflected in the raw files.
  // Change only WeChat build copies. Keep all original artwork and web files.
  const art = join(output, 'static/art')
  const icons = join(output, 'static/icons')
  const pngs = [
    ...(await readdir(art))
      .filter((name) => /^(coffee|lake|studio)(-thumb)?\.png$/.test(name))
      .map((name) => join(art, name)),
    ...(await readdir(icons)).filter((name) => name.endsWith('.png')).map((name) => join(icons, name)),
  ]
  let saved = 0
  for (const path of pngs) {
    const source = await readFile(path)
    const packed = await sharp(source).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
    if (packed.length >= source.length) continue
    const before = await sharp(source).raw().toBuffer({ resolveWithObject: true })
    const after = await sharp(packed).raw().toBuffer({ resolveWithObject: true })
    if (
      before.info.width !== after.info.width ||
      before.info.height !== after.info.height ||
      !before.data.equals(after.data)
    )
      throw new Error('微信图片无损压缩校验失败 ' + path)
    await writeFile(path, packed)
    saved += source.length - packed.length
  }
  console.log('WeChat cover and icon PNGs saved', saved, 'bytes')

  // Keep the six built-in backgrounds at export resolution. Always encode
  // from the source so repacking an output directory cannot compound loss.
  const sourceDir = resolve(import.meta.dirname, '../src/static/posters')
  const posters = join(output, 'static/posters')
  if (resolve(posters) === sourceDir) throw new Error('不能覆盖海报原图')
  let reduced = 0
  for (const name of ['coffee', 'lotus', 'rain', 'ride', 'studio', 'tea']) {
    const file = name + '.jpg'
    const original = await readFile(join(sourceDir, file))
    const packed = await sharp(original).jpeg({ quality: 60, mozjpeg: true }).toBuffer()
    if (packed.length >= original.length) continue
    const before = await sharp(original).metadata()
    const after = await sharp(packed).metadata()
    if (before.width !== after.width || before.height !== after.height || after.format !== 'jpeg')
      throw new Error('微信海报尺寸或格式不一致 ' + file)
    await writeFile(join(posters, file), packed)
    reduced += original.length - packed.length
  }
  console.log('WeChat poster JPEGs saved', reduced, 'bytes')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packCovers(resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin'))
}
