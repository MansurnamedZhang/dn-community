import { spawnSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import sharp from 'sharp'
import config, { weixinAppId } from '../cloudflare.config.ts'
import { origin, httpsOnly } from './mp-endpoint.mjs'

const root = resolve(import.meta.dirname, '..')
// Keep the open developer-tools project and its local settings intact.
const output = join(root, '.qa', 'mp-shared')
if (!weixinAppId) throw new Error('请先设置 DN_MP_APPID 或 .private/weixin-appid.txt')
// The WeChat API gateway can be distinct from the community website.
const domains = config.worker.domains ?? []
const api = new URL(origin)
const website =
  process.env.DN_WEB_ORIGIN ??
  (domains.length === 1 ? 'https://' + domains[0] : api.hostname.endsWith('.invalid') ? api.origin : '')
if (
  !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(website) ||
  new URL(website).origin !== website ||
  (domains.length && !domains.includes(new URL(website).hostname))
)
  throw new Error('请设置 DN_WEB_ORIGIN 为社区网站的 HTTPS 地址，不含路径或参数')
const build = spawnSync(
  process.execPath,
  ['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', 'build', '-p', 'mp-weixin'],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      UNI_OUTPUT_DIR: output,
      VITE_DN_MODE: 'shared',
      VITE_DN_API_ORIGIN: origin,
      VITE_DN_WEB_ORIGIN: website,
      VITE_DN_HTTPS_ONLY: httpsOnly,
    },
  },
)
if (build.status !== 0) throw build.error || new Error('微信共享版构建失败')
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
const file = join(output, 'project.config.json')
const project = JSON.parse(await readFile(file, 'utf8'))
project.appid = weixinAppId
project.setting.urlCheck = true
await writeFile(file, JSON.stringify(project, null, 2) + '\n')
const store = await readFile(join(output, 'lib/store.js'), 'utf8')
if (!store.includes(origin) || store.includes('127.0.0.1') || !store.includes('X-DN-Client')) {
  throw new Error('联网版地址或请求头未写入构建产物')
}
console.log('微信共享版已构建', output, origin)
