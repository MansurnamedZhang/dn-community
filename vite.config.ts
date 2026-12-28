import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { imageOriginForBuild } from './src/lib/imageOrigin'

export default defineConfig({
  plugins: [uni()],
  define: {
    __DN_IMAGE_CDN_ORIGIN__: JSON.stringify(imageOriginForBuild(process.env.DN_IMAGE_CDN_ORIGIN)),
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
