import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { releasePayload } from '../cloud/android-distribution.mjs'
import { androidSettings } from './android-settings.mjs'

// Publish only the catalog fields needed to identify and check the APK.
// Do not emit a link pointing to an unconfigured APK endpoint.
export async function writeDownloadPage(directory, release, env) {
  if (!release || env.DN_ENABLE_IMAGE_COS !== '1') return
  releasePayload(release)
  if (!env.DN_WEB_ORIGIN) throw Error('请为安卓下载页设置 DN_WEB_ORIGIN')
  const { origin } = androidSettings(env)
  const url = origin + '/download'
  const source = new URL('../download/', import.meta.url)
  // The public checkout contains the original illustration, not a deployment's
  // generated asset filenames. Build both responsive sizes from that source.
  const { default: sharp } = await import('sharp')
  const artwork = await readFile(new URL('../src/components/web/lakeside.webp', import.meta.url))
  await mkdir(join(directory, 'assets'), { recursive: true })
  async function landscape(width) {
    const image = await sharp(artwork)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer()
    const hash = createHash('sha256').update(image).digest('hex').slice(0, 8)
    const name = 'download-lake-' + width + '-' + hash + '.webp'
    await writeFile(join(directory, 'assets', name), image)
    return '/assets/' + name
  }
  const fields = {
    origin,
    url,
    version: release.versionName,
    packageName: release.packageName,
    sha256: release.sha256,
    size:
      release.size < 1e6 ? Math.ceil(release.size / 1000) + ' KB' : (release.size / 1e6).toFixed(2) + ' MB',
    wide: await landscape(1920),
    narrow: await landscape(960),
    qr: await QRCode.toDataURL(url, {
      width: 296,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#103e31', light: '#ffffff' },
    }),
  }
  const template = await readFile(new URL('index.html', source), 'utf8')
  const html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(fields, key)) throw Error('Invalid download template field')
    return fields[key]
  })
  await writeFile(join(directory, 'download.html'), html)
  await copyFile(new URL('download.js', source), join(directory, 'download.js'))
}
