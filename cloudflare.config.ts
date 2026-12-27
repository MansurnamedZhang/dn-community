import { defineConfig, bindings, exports as workerExports } from 'cf/config'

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
