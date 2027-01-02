import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { iconPng, logo, offlinePage } from './site-art.mjs'
import { appleLaunchLinks } from './apple-launch.mjs'

const output = resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/h5')
let index = readFileSync(join(output, 'index.html'), 'utf8')
const write = (file, data) => writeFileSync(join(output, file), data)

function icon(name, size, purpose = 'any') {
  write(name, iconPng(size, purpose === 'maskable'))
  return { src: '/' + name, sizes: size + 'x' + size, type: 'image/png', purpose }
}

icon('apple-touch-icon.png', 180)
if (index.includes('id="dn-launch"')) {
  // uni and Vite put blocking stylesheets in the head. Start fetching immediately,
  // but let the inline launch screen paint before the application activates them.
  const stylesheet = /\srel\s*=\s*(["'])stylesheet\1/i
  index = index.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!stylesheet.test(tag)) return tag
    if (!/\shref\s*=\s*(["'])\/assets\/[^"']+\.css\1/i.test(tag)) throw Error('启动页存在未知的阻塞样式表')
    return tag.replace(stylesheet, ' rel="preload" as="style" data-dn-style')
  })
  // A broken entry bundle must not lose a bookmark's path, query or hash.
  // This independent, nonblocking handler also works with script-src 'self'.
  const rescue = `(function(){var a=document.querySelector('#dn-launch a');if(!a)return;
a.textContent='重新加载';a.onclick=function(e){e.preventDefault();location.reload()}})()`
  const file = 'assets/dn-retry-' + createHash('sha256').update(rescue).digest('hex').slice(0, 8) + '.js'
  write(file, rescue)
  index = index.replace('</body>', `<script async fetchpriority="low" src="/${file}"></script>\n  </body>`)
  index = index.replace('</head>', () => appleLaunchLinks(write, logo()) + '\n  </head>')
  write('index.html', index)
}
const manifest = JSON.stringify(
  {
    id: '/',
    name: 'DN营里见',
    short_name: 'DN营里见',
    description: '杭州创营 OPC 社区 · 活动与交流',
    lang: 'zh-CN',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#f6f7f4',
    background_color: '#f6f7f4',
    icons: [icon('icon-192.png', 192), icon('icon-512.png', 512), icon('icon-maskable.png', 512, 'maskable')],
  },
  null,
  2,
)
write('manifest.webmanifest', manifest)

const offline = offlinePage()
write('offline.html', offline)

// Only this self-contained public page is ever written to Cache Storage.
// The normal worker lifecycle preserves open tabs and their unfinished forms.
const version = createHash('sha256').update(index).update(manifest).update(offline).digest('hex').slice(0, 16)
if (process.env.VITE_DN_MODE === 'shared') {
  const html = index.toString()
  if (!html.includes('<head>')) throw Error('共享网页缺少版本标记位置')
  write('index.html', html.replace('<head>', `<head>\n  <meta name="dn-build" content="${version}">`))
  write('version.json', JSON.stringify({ version }))
}
const integrity = 'sha256-' + createHash('sha256').update(offline).digest('base64')
write(
  'sw.js',
  `const prefix = 'dn-hangzhou-offline-'
const current = prefix + '${version}'
const offline = '/offline.html'

self.addEventListener('install', event => {
  const page = new Request(offline, {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    integrity: '${integrity}'
  })
  event.waitUntil(caches.open(current).then(cache => cache.add(page)))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(prefix) && key !== current).map(key => caches.delete(key))
  )))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.headers.has('authorization')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.search || (url.pathname !== '/' && url.pathname !== '/index.html')) return
  async function fallback() {
    const cache = await caches.open(current)
    return await cache.match(offline) || Response.error()
  }
  event.respondWith(self.navigator?.onLine === false ? fallback() : fetch(request).catch(fallback))
})
`,
)
