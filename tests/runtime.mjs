import { Miniflare } from 'miniflare'
import { randomBytes, randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
const runtime = createRequire(import.meta.url)('workerd')
export async function runtimeSite({
  imageCos,
  outboundService,
  wechatLogin = false,
  review = false,
  trialAccess,
} = {}) {
  const root = resolve(
    import.meta.dirname,
    '..',
    review ? '.qa/review-local' : '.',
    '.cloudflare/output/v1/workers/default',
  )
  // Credentials must always be synthetic and accompanied by an in-process
  // interceptor. Never copy this binding from the generated configuration.
  if (imageCos && typeof outboundService !== 'function') throw new Error('Missing local COS interceptor')
  if (wechatLogin && typeof outboundService !== 'function')
    throw new Error('Missing local WeChat interceptor')
  const built = JSON.parse(readFileSync(join(root, 'worker.config.json')))
  const code = randomBytes(12).toString('hex').toUpperCase()
  const appid = 'wx' + randomBytes(8).toString('hex')
  const worker = {
    name: built.name,
    compatibilityDate: runtime.compatibilityDate,
    compatibilityFlags: built.compatibilityFlags,
    exports: built.exports,
    env: {
      ASSETS: built.env.ASSETS,
      DN_BOOTSTRAP_CODE: { type: 'text', value: code },
      DN_MP_APPID: { type: 'text', value: appid },
      ...(trialAccess ? { DN_REVIEW_ACCESS: { type: 'text', value: trialAccess } } : {}),
      ...(wechatLogin
        ? { DN_MP_LOGIN_SECRET: { type: 'text', value: randomBytes(16).toString('hex') } }
        : {}),
      ...(imageCos && { DN_IMAGE_COS: { type: 'text', value: JSON.stringify(imageCos) } }),
    },
    assets: { ...built.assets, directory: join(root, 'assets'), hasUserWorker: true },
    manifest: { ...built.manifest, modulesRoot: join(root, 'bundle') },
  }
  delete worker.manifest.type
  for (const [name, module] of Object.entries(worker.manifest.modules)) {
    module.contents = readFileSync(join(root, 'bundle', name), module.type === 'wasm' ? undefined : 'utf8')
  }
  const dev = { rootPath: root }
  if (outboundService) dev.outboundService = { type: 'fetcher', handler: outboundService }
  // Some OS ephemeral ranges include ports blocked by browsers (e.g. 2049).
  // Bind the Worker directly in the high range, without a separate free-port probe.
  for (let attempt = 0; ; attempt++) {
    const mf = new Miniflare({
      host: '127.0.0.1',
      port: randomInt(49152, 65536),
      cf: false,
      enableDevRegistry: false,
      logRequests: false,
      workers: [{ config: worker, dev }],
    })
    try {
      const origin = (await mf.ready).origin
      return { origin, code, appid, close: () => mf.dispose() }
    } catch (error) {
      await mf.dispose()
      if (attempt >= 7 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
    }
  }
}
