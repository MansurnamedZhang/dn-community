import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { imageOriginForBuild } from './src/lib/imageOrigin'
import { webOriginsForBuild } from './src/lib/webOrigins'

const images = imageOriginForBuild(process.env.DN_IMAGE_CDN_ORIGIN)
const sites =
  process.env.UNI_PLATFORM === 'h5' && process.env.VITE_DN_MODE === 'shared'
    ? webOriginsForBuild(process.env.DN_WEB_ORIGIN, process.env.DN_WEB_ALIAS_ORIGIN, images)
    : []

export default defineConfig({
  plugins: [
    uni(),
    process.env.UNI_PLATFORM === 'mp-weixin' &&
      process.env.NODE_ENV === 'production' && {
        name: 'dn-identity-assets',
        apply: 'build',
        // Wait for uni:copy to finish writing static files, even for a direct
        // uni build. Never change the H5 assets or the originals.
        writeBundle: {
          order: 'post',
          sequential: true,
          async handler({ dir }) {
            if (!dir) throw new Error('未指定微信构建输出目录')
            const { packIdentityAssets } = await import('./scripts/pack-mp-covers.mjs')
            await packIdentityAssets(dir)
          },
        },
      },
  ],
  build: { manifest: process.env.DN_CHUNK_MANIFEST === '1' },
  define: {
    __DN_WEB_ORIGINS__: JSON.stringify(sites),
    __DN_IMAGE_CDN_ORIGIN__: JSON.stringify(images),
  },
  css: {
    postcss: {
      plugins: [
        {
          postcssPlugin: 'local-navigation-shadows',
          Declaration(decl) {
            if (decl.value.includes('cdn.dcloud.net.cn/img/shadow-')) decl.value = 'none'
          },
        },
      ],
    },
  },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: 'http://127.0.0.1:37861', changeOrigin: false } },
  },
})
