type LiveOptions = {
  token: () => string
  refresh: () => Promise<boolean>
  onStatus: (value: 'connecting' | 'live' | 'offline') => void
}

type Timer = ReturnType<typeof setTimeout>

export function createLiveSync(options: LiveOptions) {
  let session: { token: string; dispose: () => void } | undefined

  function stop() {
    session?.dispose()
    session = undefined
  }

  function start() {
    const token = options.token()
    if (session?.token === token) return
    stop()
    if (!token || typeof window === 'undefined') return
    session = { token, dispose: listen(options, token) }
  }

  return { start, stop }
}

// Keep timers and pending reads scoped to one login, even across a stop/start with the same token.
function listen(options: LiveOptions, token: string) {
  const { document, location } = window
  let disposed = false
  let revoked = false
  let socket: WebSocket | undefined
  let live = false
  let backoff = 1000
  let reconnect: Timer | undefined
  let heartbeat: Timer | undefined
  let fallback: ReturnType<typeof setInterval> | undefined
  let batch: Timer | undefined
  let reading = false
  let pending = false
  let retryRead = false

  function active() {
    return !disposed && !document.hidden && window.navigator.onLine !== false && token === options.token()
  }

  async function pull() {
    clearTimeout(batch)
    batch = undefined
    if (!active()) return
    if (reading) {
      pending = true
      return
    }
    reading = true
    // Only a read started after revocation can confirm that access was restored.
    const checkingRevocation = revoked
    try {
      retryRead = !(await options.refresh())
      if (checkingRevocation && !retryRead && active()) {
        // The store stops this session before resolving a disabled or unauthorized read.
        revoked = false
        retry()
      }
    } catch {
      retryRead = true
    } finally {
      reading = false
      // A snapshot started before a notification may not yet contain that update.
      if (pending) {
        pending = false
        void pull()
      }
    }
  }

  function disconnect() {
    clearTimeout(heartbeat)
    clearTimeout(reconnect)
    live = false
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
      socket = undefined
    }
    options.onStatus('offline')
  }

  function retry() {
    disconnect()
    if (!active() || revoked) return
    reconnect = setTimeout(connect, backoff * (0.75 + Math.random() * 0.5))
    backoff = Math.min(backoff * 2, 30000)
  }

  function connect() {
    if (!active() || revoked || socket) return
    if (!window.WebSocket || !['http:', 'https:'].includes(location.protocol)) {
      options.onStatus('offline')
      return
    }
    options.onStatus('connecting')
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
    let ws: WebSocket
    try {
      ws = new window.WebSocket(`${scheme}//${location.host}/api/live`)
    } catch {
      retry()
      return
    }
    socket = ws
    const current = () => socket === ws && active()
    function send(message: string) {
      if (!current()) return
      try {
        ws.send(message)
      } catch {
        retry()
      }
    }
    function failed() {
      if (current()) retry()
    }
    function schedulePing() {
      clearTimeout(heartbeat)
      heartbeat = setTimeout(() => {
        if (!current()) return
        heartbeat = setTimeout(failed, 10000)
        send('ping')
      }, 20000)
    }

    heartbeat = setTimeout(failed, 10000) // Also bound the wait for authentication.
    ws.onopen = () => send(JSON.stringify({ type: 'auth', token }))
    ws.onclose = ws.onerror = failed
    ws.onmessage = ({ data }) => {
      if (!current()) return
      if (data === 'revoked') {
        revoked = true
        disconnect()
        void pull()
      } else if (data === 'ready' && !live) {
        live = true
        backoff = 1000
        schedulePing()
        options.onStatus('live')
        void pull()
      } else if (live && data === 'pong') {
        schedulePing()
      } else if (live && data === 'changed' && batch === undefined) {
        batch = setTimeout(pull, 100)
      }
    }
  }

  function pause() {
    clearInterval(fallback)
    clearTimeout(batch)
    batch = undefined
    pending = false
    disconnect()
  }

  function resume() {
    if (!active()) return
    clearInterval(fallback)
    fallback = setInterval(() => {
      if (!live || retryRead) void pull()
    }, 30000)
    clearTimeout(reconnect)
    connect()
  }

  function availabilityChanged() {
    if (!active()) return pause()
    resume()
    void pull()
  }

  document.addEventListener('visibilitychange', availabilityChanged)
  window.addEventListener('offline', availabilityChanged)
  window.addEventListener('online', availabilityChanged)
  resume()
  return () => {
    disposed = true
    document.removeEventListener('visibilitychange', availabilityChanged)
    window.removeEventListener('offline', availabilityChanged)
    window.removeEventListener('online', availabilityChanged)
    pause()
  }
}
