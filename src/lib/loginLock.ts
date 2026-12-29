// Browsers which predate Web Locks can still serialize writes with an IndexedDB
// transaction. A crashed page cannot block the next user indefinitely. The
// database contains one lease expiry and never a login code or a session.
export async function browserLogin<T>(key: string, send: () => Promise<T>): Promise<T> {
  const busy = () => Object.assign(new Error('另一个页面正在登录，请稍后再试'), { status: 409 })
  // Never queue a second single-use code behind a possibly lost response.
  if (navigator.locks)
    return navigator.locks.request(key, { ifAvailable: true }, (lock) => {
      if (!lock) throw busy()
      return send()
    })
  const disabled = () => new Error('请允许本网站使用浏览器存储后重新登录')
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(disabled())
    const open = indexedDB.open('dn-browser-login', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('requests')
    open.onerror = () => reject(disabled())
    open.onsuccess = () => resolve(open.result)
  })
  // uni.request times out after 12 seconds. Never hold an IDB transaction
  // open during I/O, and only the owner may release an unexpired lease.
  const until = Date.now() + 30000
  function change(acquire: boolean) {
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction('requests', 'readwrite')
      const leases = tx.objectStore('requests')
      const read = leases.get(key)
      let held = false
      read.onsuccess = () => {
        if (acquire && !(read.result > Date.now())) {
          leases.put(until, key)
          held = true
        } else if (!acquire && read.result === until) leases.delete(key)
      }
      tx.oncomplete = () => resolve(held)
      tx.onabort = () => reject(disabled())
    })
  }
  try {
    if (!(await change(true))) throw busy()
    try {
      return await send()
    } finally {
      await change(false).catch(() => {})
    }
  } finally {
    db.close()
  }
}
