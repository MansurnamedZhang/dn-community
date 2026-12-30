import { defineConfig, bindings, exports as workerExports } from 'cf/config'

import { existsSync, readFileSync } from 'node:fs'

// The public source can still build the standalone web app without a WeChat account.
const appidFile = new URL('./.private/weixin-appid.txt', import.meta.url)
export const weixinAppId =
  process.env.DN_MP_APPID ?? (existsSync(appidFile) ? readFileSync(appidFile, 'utf8').trim() : '')
if (weixinAppId && !/^wx[a-f0-9]{16}$/.test(weixinAppId)) throw new Error('微信小程序 AppID 格式不正确')

export default defineConfig({
  worker: {
    // Replace this placeholder and configure your own domains before deploying.
    name: 'my-community-test',
    compatibilityDate: '2026-12-10',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './cloud/worker.mjs',
    workersDev: false,
    previewUrls: false,
    assets: {
      htmlHandling: 'none',
      runWorkerFirst: ['/', '/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
      DN_BOOTSTRAP_CODE: bindings.secret(),
      ...(process.env.DN_ENABLE_IMAGE_COS === '1' ? { DN_IMAGE_COS: bindings.secret() } : {}),
      ...(weixinAppId ? { DN_MP_APPID: bindings.text(weixinAppId) } : {}),
      ...(process.env.DN_ENABLE_WECHAT_LOGIN === '1' ? { DN_MP_LOGIN_SECRET: bindings.secret() } : {}),
      ...(process.env.DN_ENABLE_TRIAL === '1' ? { DN_REVIEW_ACCESS: bindings.secret() } : {}),
    },
    exports: {
      CommunityHub: workerExports.durableObject({ storage: 'sqlite' }),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 0.05 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
})
