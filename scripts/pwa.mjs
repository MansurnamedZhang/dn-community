import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { appleLaunchLinks } from './apple-launch.mjs'

const output = resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/h5')
let index = readFileSync(join(output, 'index.html'), 'utf8')
const write = (file, data) => writeFileSync(join(output, file), data)

// Use the original curves from scripts/art.mjs with a full-bleed background.
// A 100-unit maskable canvas keeps the whole monogram inside the central 40-unit radius.
function logo(maskable = false) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${maskable ? '-5 -5 100 100' : '0 0 90 90'}">
  <rect x="-5" y="-5" width="100" height="100" fill="#14553e"/>
  <path d="M15 64V26H31Q53 26 53 45T31 64Z" fill="#d8f88f"/>
  <path d="M27 36V54H31Q41 54 41 45T31 36Z" fill="#14553e"/>
  <path d="M44 64V26H54L65 46V26H76V64H66L55 44V64Z" fill="#f8ffea"/>
  <path d="M44 54L47 57L44 60Z" fill="#d8f88f"/></svg>`
}

function icon(name, size, purpose = 'any') {
  const svg = new Resvg(logo(purpose === 'maskable'), { fitTo: { mode: 'width', value: size } })
  write(name, svg.render().asPng())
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
  if (process.env.DN_ANDROID_EMBEDDED !== '1')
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

const offline = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#f6f7f4">
<title>暂时无法连接 · DN营里见</title>
<style>
body{margin:0;background:#f6f7f4;color:#172923;font:16px/1.65 -apple-system,"PingFang SC",sans-serif}
main{margin:auto;max-width:24rem;padding:18vh 24px 32px;text-align:center}
svg{width:64px;height:64px;border-radius:18px}
h1{font-size:24px;margin:20px 0 8px}
p{margin:0 0 24px;color:#456052}
a{display:inline-block;background:#167450;color:white;padding:12px 32px;border-radius:32px;text-decoration:none}
</style>
</head>
<body>
<main>
${logo()}
<h1>暂时连不上 DN营里见</h1>
<p>查看社区动态和提交内容都需要联网。请检查网络后重新连接。</p>
<a href="/">重新连接</a>
</main>
</body>
</html>`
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
