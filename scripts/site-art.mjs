import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'

// Use the original curves from scripts/art.mjs with a full-bleed background.
// A 100-unit maskable canvas keeps the whole monogram inside the central 40-unit radius.
export function logo(maskable = false) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${maskable ? '-5 -5 100 100' : '0 0 90 90'}">
  <rect x="-5" y="-5" width="100" height="100" fill="#14553e"/>
  <path d="M15 64V26H31Q53 26 53 45T31 64Z" fill="#d8f88f"/>
  <path d="M27 36V54H31Q41 54 41 45T31 36Z" fill="#14553e"/>
  <path d="M44 64V26H54L65 46V26H76V64H66L55 44V64Z" fill="#f8ffea"/>
  <path d="M44 54L47 57L44 60Z" fill="#d8f88f"/></svg>`
}

export function iconPng(size, maskable = false) {
  return new Resvg(logo(maskable), { fitTo: { mode: 'width', value: size } }).render().asPng()
}

// The APK fallback has no access to APIs, credentials, or native channels. Permit only this retry script.
const retry = `const reload = () => location.reload()
window.addEventListener('online', reload, { once: true })
document.querySelector('a').addEventListener('click', e => { e.preventDefault(); reload() })`
const hash = createHash('sha256').update(retry).digest('base64')
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">`

export function offlinePage(android = false) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">${android ? policy : ''}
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
<p>${android ? '请检查网络连接。联网后若页面没有自动恢复，请点「重新连接」。' : '查看社区动态和提交内容都需要联网。请检查网络后重新连接。'}</p>
<a href="/">重新连接</a>
</main>${android ? `<script>${retry}</script>` : ''}
</body>
</html>`
}
