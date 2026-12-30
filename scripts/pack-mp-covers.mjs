import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

export async function packCovers(output) {
  // DevTools adds packaging overhead to the raw project size. Recompress only
  // the bundled covers here: the server uses the original PNG bytes for matching.
  const art = join(output, 'static/art')
  let saved = 0
  for (const name of await readdir(art)) {
    if (!/^(coffee|lake|studio)(-thumb)?\.png$/.test(name)) continue
    const path = join(art, name)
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
      throw new Error('微信活动插画压缩校验失败 ' + name)
    await writeFile(path, packed)
    saved += source.length - packed.length
  }
  console.log('WeChat cover PNGs saved', saved, 'bytes')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packCovers(resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin'))
}
