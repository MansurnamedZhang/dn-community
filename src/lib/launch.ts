// H5 only. The static launch screen is a sibling of #app so a route import,
// session lookup or Vue replacing its root cannot expose an empty WebView.
export function startLaunch() {
  const screen = document.getElementById('dn-launch')
  const app = document.getElementById('app')
  if (!screen || !app) return

  app.setAttribute('inert', '')
  const retry = screen.querySelector('a')
  if (retry) {
    retry.textContent = '重新加载'
    retry.onclick = (event) => {
      event.preventDefault()
      window.location.reload()
    }
  }
  const styles = Array.from(document.querySelectorAll<HTMLLinkElement>('link[data-dn-style]'))
  const loaded = styles.map(
    (style) =>
      new Promise<void>((resolve, reject) => {
        style.addEventListener('load', () => resolve(), { once: true })
        style.addEventListener('error', reject, { once: true })
        style.rel = 'stylesheet'
        if (style.sheet) resolve()
      }),
  )

  // Do not time a splash or wait for images. Let uni-app finish its async page
  // and avoid flashing the provisional signed-in gate before a session resolves.
  let frame = 0
  const check = () => {
    frame = 0
    const page = app.querySelector('uni-page-body > :not(.uni-async-loading), .page-load-error')
    if (!page || page.querySelector('.gate-sync')) return
    observer.disconnect()
    app.removeAttribute('inert')
    screen.remove()
  }
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(check)
  })
  void Promise.all(loaded).then(
    () => {
      observer.observe(app, { childList: true, subtree: true })
      frame = requestAnimationFrame(check)
    },
    () => screen.classList.add('dn-stalled'),
  )
}
