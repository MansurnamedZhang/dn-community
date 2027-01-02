// Sharing must use the landing page, never the expiring CDN ticket or a visitor's query string.
const address = document.querySelector('link[rel="canonical"]').href
const copy = document.querySelector('.copy')
const fallback = document.querySelector('.fallback')
const label = copy.querySelector('span')
let reset
copy.hidden = false
copy.addEventListener('click', async () => {
  clearTimeout(reset)
  try {
    await navigator.clipboard.writeText(address)
    fallback.hidden = true
    label.textContent = '链接已复制'
    reset = setTimeout(() => {
      label.textContent = '复制下载页链接'
    }, 2500)
  } catch {
    label.textContent = '请手动复制下方链接'
    fallback.textContent = address
    fallback.hidden = false
  }
})
const ios =
  /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
if (ios) {
  document.querySelector('#ios').open = true
  const hint = document.querySelector('.browser-hint')
  hint.textContent = 'iPhone 请点右上角「打开网页版」。'
  hint.hidden = false
} else if (/MicroMessenger/i.test(navigator.userAgent)) {
  document.querySelector('.browser-hint').hidden = false
}
