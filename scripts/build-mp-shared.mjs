import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { packCovers } from './pack-mp-covers.mjs'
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
await packCovers(output)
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
