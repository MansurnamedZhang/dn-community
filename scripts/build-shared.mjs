import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { delimiter, join, resolve } from 'node:path'
import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { WorkerConfigSchema } from '@cloudflare/config'
import {
  getWorkerBundleDir,
  cleanBuildOutputDir,
  writeAssets,
  writeRootConfig,
  writeWorkerConfig,
  readBuildOutput,
} from '@cloudflare/build-output-utils'
import config from '../cloudflare.config.ts'
import { retainAssets, withChunkCache } from './release-assets.mjs'
import { imageOriginForBuild } from '../src/lib/imageOrigin.ts'
import { readAndroidReleases } from './android-catalog.mjs'
import { writeDownloadPage } from './download-page.mjs'

const project = resolve(import.meta.dirname, '..')
const review = process.argv.includes('--review-local')
// The rehearsal never replaces the shared release or its retained static chunks.
const root = review ? join(project, '.qa/review-local') : project
const sourceDirectory = join(root, 'dist/build/shared')
const cdnOrigin = imageOriginForBuild(process.env.DN_IMAGE_CDN_ORIGIN)
const androidReleases = review ? [] : readAndroidReleases(project, process.env)
const env = { ...process.env, UNI_OUTPUT_DIR: sourceDirectory, VITE_DN_MODE: 'shared', DN_CHUNK_MANIFEST: '1' }
function runScript(...args) {
  const child = spawnSync(process.execPath, args, { cwd: project, env, stdio: 'inherit' })
  if (child.status !== 0) throw child.error || new Error('构建失败 ' + args[0])
}
if (process.argv.slice(2).some((arg) => arg !== (review ? '--review-local' : '--admin-recovery')))
  throw Error('不支持此构建参数')
runScript('node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', 'build', '-p', 'h5')
runScript('scripts/pwa.mjs')
await writeDownloadPage(sourceDirectory, androidReleases[0], env)
const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  X-Robots-Tag: noindex, nofollow
  Permissions-Policy: microphone=(), geolocation=(), payment=()
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' wss: ${cdnOrigin}; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
/sw.js
  Cache-Control: no-cache
  Service-Worker-Allowed: /
/room/static/stickers/*
  Cache-Control: public, max-age=604800, immutable
/index.html
  Cache-Control: public, no-cache, no-transform
/download.html
  Cache-Control: public, no-cache, no-transform
/download.js
  Cache-Control: public, no-cache, no-transform
/version.json
  Cache-Control: no-store
/asset-history.json
  Cache-Control: no-store
/offline.html
  Cache-Control: public, no-cache, no-transform
/manifest.webmanifest
  Content-Type: application/manifest+json
`
let recovery = null
if (process.argv.includes('--admin-recovery')) {
  const code = randomBytes(6).toString('hex').toUpperCase()
  recovery = { hash: createHash('sha256').update(code).digest('hex'), expires: Date.now() + 600000 }
  await mkdir(join(root, '.private'), { recursive: true })
  await writeFile(
    join(root, '.private/admin-recovery.txt'),
    code +
      '\n仅在恢复已注册管理员时使用，进入「成员登录」输入。使用后旧设备会退出。\n失效时间 ' +
      new Date(recovery.expires).toISOString(),
    { mode: 0o600 },
  )
  console.log('已写入 .private/admin-recovery.txt，部署前不可使用，十分钟后过期。')
}
if (!JSON.parse(await readFile(join(sourceDirectory, 'manifest.webmanifest'), 'utf8')).start_url)
  throw Error('缺少应用清单')
const worker = WorkerConfigSchema.parse(config.worker)
// Read the old static bundle before cleanBuildOutputDir removes it. Clean build
// machines can supply verified prior web roots in newest-first order.
const history = process.env.DN_WEB_ASSET_HISTORY?.split(delimiter).filter(Boolean)
const [previous, ...seeds] = history?.length ? history : [resolve(getWorkerBundleDir(root), '../assets')]
const retained = await retainAssets({ current: sourceDirectory, previous, seeds })
await writeFile(join(sourceDirectory, '_headers'), await withChunkCache(sourceDirectory, headers))
console.log('Shared web assets:', retained.versions, 'versions,', retained.copied, 'older files retained')
await cleanBuildOutputDir(root)
const dir = getWorkerBundleDir(root)
await mkdir(dir, { recursive: true })
await copyFile(new URL(import.meta.resolve('@cf-wasm/photon/photon.wasm')), join(dir, 'photon.wasm'))
await build({
  absWorkingDir: project,
  entryPoints: [worker.entrypoint],
  bundle: true,
  platform: 'neutral',
  conditions: ['workerd'],
  plugins: [
    {
      name: 'static-photon-wasm',
      setup(build) {
        build.onResolve({ filter: /photon_rs_bg\.wasm$/ }, () => ({ path: './photon.wasm', external: true }))
      },
    },
  ],
  format: 'esm',
  outfile: join(dir, 'worker.mjs'),
  external: ['cloudflare:workers', 'node:*'],
  target: 'es2022',
  define: {
    __OPERATOR_RECOVERY__: JSON.stringify(recovery),
    __DN_IMAGE_CDN_ORIGIN__: JSON.stringify(cdnOrigin),
    __DN_ANDROID_RELEASES__: JSON.stringify(androidReleases),
  },
  legalComments: 'none',
  minify: false,
})
await writeAssets({
  root,
  sourceDirectory,
  filter: (file) => !/(^|\/)\.|\.map$|\.sqlite$|project\.private\.config/.test(file),
})
await writeWorkerConfig({
  root,
  config: worker,
  manifest: {
    type: 'complete',
    mainModule: 'worker.mjs',
    modules: { 'worker.mjs': { type: 'esm' }, 'photon.wasm': { type: 'wasm' } },
  },
})
await writeRootConfig({ root, buildContext: { mode: 'production', isPreview: false } })
await readBuildOutput(root)
console.log('Shared site package checked:', worker.name, 'community')
