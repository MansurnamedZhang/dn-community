import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = fileURLToPath(new URL('../', import.meta.url))

export async function packCovers(output) {
  // DevTools adds compiler overhead that isn't reflected in the raw files.
  // Change only WeChat build copies. Keep all original artwork and web files.
  const app = JSON.parse(await readFile(join(output, 'app.json'), 'utf8'))
  const packages = app.subPackages ?? app.subpackages ?? []
  if (!packages.some((pkg) => pkg.root === 'poster' && pkg.pages.includes('editor') && !pkg.independent))
    throw new Error('缺少微信海报分包，无法整理配图')
  const artModule = await readFile(join(output, 'lib/posterArt.js'), 'utf8')
  if (!artModule.includes('/poster/static/')) throw new Error('微信开发版使用原始配图，不能移动背景')
  const sourceDir = join(root, 'src/static/posters')
  const posters = join(output, 'static/posters')
  if ((await realpath(posters)) === (await realpath(sourceDir))) throw new Error('不能覆盖海报原图')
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
  const editor = join(output, 'poster/static')
  await mkdir(editor, { recursive: true })
  let reduced = 0
  let moved = 0
  for (const name of ['coffee', 'lotus', 'rain', 'ride', 'studio', 'tea']) {
    const file = name + '.jpg'
    const original = await readFile(join(sourceDir, file))
    const encoded = await sharp(original).jpeg({ quality: 60, mozjpeg: true }).toBuffer()
    const packed = encoded.length < original.length ? encoded : original
    const before = await sharp(original).metadata()
    const after = await sharp(packed).metadata()
    if (before.width !== after.width || before.height !== after.height || after.format !== 'jpeg')
      throw new Error('微信海报尺寸或格式不一致 ' + file)
    reduced += original.length - packed.length
    if (name === 'tea') {
      // The admission banner must be available before any subpackage loads.
      await writeFile(join(posters, file), packed)
      continue
    }
    // The gallery and the wider event template cards share one high-DPI
    // preview. Only the native poster editor needs the export-size JPEG.
    const preview = await sharp(original)
      .resize({ width: 384 })
      .jpeg({ quality: 68, mozjpeg: true })
      .toBuffer()
    await writeFile(join(editor, file), packed)
    await writeFile(join(posters, 'thumbs', file), preview)
    await rm(join(posters, file), { force: true })
    moved += packed.length
  }
  console.log('WeChat poster JPEGs saved', reduced, 'bytes')
  console.log('WeChat full-size backgrounds in poster subpackage', moved, 'bytes')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  packCovers(resolve(root, process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin')).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
