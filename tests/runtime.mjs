import { Miniflare } from 'miniflare'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
const runtime = createRequire(import.meta.url)('workerd')
const root = resolve(import.meta.dirname, '..', '.cloudflare/output/v1/workers/default')
export async function runtimeSite() {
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
    },
    assets: { ...built.assets, directory: join(root, 'assets'), hasUserWorker: true },
    manifest: { ...built.manifest, modulesRoot: join(root, 'bundle') },
  }
  delete worker.manifest.type
  for (const [name, module] of Object.entries(worker.manifest.modules)) {
    module.contents = readFileSync(join(root, 'bundle', name), 'utf8')
  }
  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    cf: false,
    enableDevRegistry: false,
    logRequests: false,
    workers: [{ config: worker, dev: { rootPath: root } }],
  })
  try {
    const origin = (await mf.ready).origin
    return { origin, code, appid, close: () => mf.dispose() }
  } catch (error) {
    await mf.dispose()
    throw error
  }
}
