const ua = navigator.userAgent
const ios =
  /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const wechat = !ios && /MicroMessenger/i.test(ua)
const download = document.querySelector('#download-apk')
const hint = document.querySelector('.browser-hint')

download.hidden = ios || wechat
hint.hidden = !download.hidden
if (ios) {
  document.body.classList.add('ios')
  document.querySelector('#release').hidden = true
  document.querySelector('#ios-web').hidden = false
  document.querySelector('#ios').open = true
  hint.textContent = 'iPhone 和 iPad 无法安装安卓 APK，可直接使用网页版。'
} else {
  if (wechat) hint.textContent = '点右上角「···」，选择「在浏览器打开」。也可以复制链接，粘贴到手机浏览器。'
  document.querySelector('a[href="#update"]').addEventListener('click', () => {
    document.querySelector('#update').open = true
  })
  download.addEventListener('click', () => {
    document.querySelector('.progress').hidden = false
  })
  // UA hints can be incomplete. The choice is local and never implies a permission state.
  const brands = {
    oppo: [
      /OPPO|HeyTapBrowser|OnePlus|realme|\bRMX\d/i,
      '在设置里搜索「安装外部来源应用」，核对对应的应用。如果有「仅允许本次」，可优先选它。',
    ],
    xiaomi: [
      /Xiaomi|Redmi|MiuiBrowser|POCO|\bMI [\dA-Z]/i,
      '在设置里搜索「安装未知应用」。若从「下载管理」打开，请按系统提示核对实际请求权限的应用。',
    ],
    vivo: [/vivo|iQOO/i, '在设置里搜索「安装未知应用」，查看「特殊应用权限」中对应的浏览器或文件管理器。'],
    huawei: [
      /HUAWEI|HONOR|HuaweiBrowser/i,
      '在设置里搜索「安装外部来源应用」。若系统不支持 APK，请使用网页版。',
    ],
    samsung: [/Samsung|\bSM-[A-Z]\d/i, '在设置里搜索「安装未知应用」。若系统策略禁止安装，请使用网页版。'],
    android: [null, '找不到入口？在设置里搜索「安装未知应用」或「外部来源」。不同系统的名称可能有差异。'],
  }
  const select = document.querySelector('#brand')
  select.value = Object.keys(brands).find((name) => brands[name][0] && brands[name][0].test(ua)) || 'android'
  function showBrandHint() {
    document.querySelector('#brand-hint').textContent = brands[select.value][1]
  }
  select.addEventListener('change', showBrandHint)
  showBrandHint()
  document.querySelector('.brand').hidden = false
}

// Share the canonical page only, never a visitor's query string or an expiring ticket.
const address = document.querySelector('link[rel="canonical"]').href
for (const button of document.querySelectorAll('[data-copy]')) {
  const link = button.dataset.copy === 'address'
  if (link && button.classList.contains('install') !== wechat) continue
  const source = link
    ? button.parentElement.querySelector('.fallback')
    : document.getElementById(button.dataset.copy)
  const label = button.querySelector('span')
  const original = label.textContent
  let reset
  button.hidden = false
  button.addEventListener('click', async () => {
    clearTimeout(reset)
    try {
      await navigator.clipboard.writeText(link ? address : source.textContent)
      if (link) source.hidden = true
      label.textContent = link ? '链接已复制' : '已复制'
      reset = setTimeout(() => {
        label.textContent = original
      }, 2500)
    } catch {
      if (link) {
        source.textContent = address
        source.hidden = false
      }
      label.textContent = link ? '请手动复制下方链接' : '手动复制'
      const selection = window.getSelection()
      if (selection) selection.selectAllChildren(source)
    }
  })
}
