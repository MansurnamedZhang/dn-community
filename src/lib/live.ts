type LiveOptions = {
  token: () => string
  refresh: (isCurrent: () => boolean) => Promise<boolean>
  onStatus: (value: 'connecting' | 'live' | 'offline') => void
}

type Timer = ReturnType<typeof setTimeout>

type LiveSocket = { send: (data: string) => void; close: () => void }
type Transport = {
  httpsOnly?: boolean
  available: () => boolean
  watch: (changed: () => void) => () => void
  supported: () => boolean
  open: (opened: () => void, receive: (data: unknown) => void, failed: () => void) => LiveSocket
  watchChanges?: (token: string, status: (event: 'changed' | 'offline' | 'revoked') => void) => () => void
}

// #ifdef H5
function browserTransport(): Transport {
  const { document, location } = window
  return {
    available: () => !document.hidden && window.navigator.onLine !== false,
    watch(changed) {
      document.addEventListener('visibilitychange', changed)
      window.addEventListener('offline', changed)
      window.addEventListener('online', changed)
      return () => {
        document.removeEventListener('visibilitychange', changed)
        window.removeEventListener('offline', changed)
        window.removeEventListener('online', changed)
      }
    },
    supported: () => !!window.WebSocket && ['http:', 'https:'].includes(location.protocol),
    open(opened, receive, failed) {
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new window.WebSocket(scheme + '//' + location.host + '/api/live')
      ws.onopen = opened
      ws.onmessage = ({ data }) => receive(data)
      ws.onclose = ws.onerror = failed
      return {
        send: (data) => ws.send(data),
        close() {
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
          ws.close()
        },
      }
    },
  }
}
// #endif

// #ifdef MP-WEIXIN
function weixinTransport(origin: string, httpsOnly: boolean): Transport {
  let online = true
  const base = origin.replace(/\/$/, '')
  const url = base.replace(/^https:/i, 'wss:') + '/api/live'
  // The proxy prefix is case-sensitive, unlike the scheme and host.
  const secure = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(base.replace(/\/dn-community$/, ''))
  return {
    httpsOnly,
    available: () => online,
    watch(changed) {
      function network({ isConnected }: UniNamespace.OnNetworkStatusChangeSuccess) {
        online = isConnected
        changed()
      }
      uni.onNetworkStatusChange?.(network)
      return () => uni.offNetworkStatusChange?.(network)
    },
    supported: () => secure && !!uni.connectSocket,
    // HTTPS can be the only registered WeChat API or a fallback while WSS is down.
    // The revision closes the gap between requests and is discarded on a session change.
    watchChanges:
      secure && typeof uni.request === 'function'
        ? (token, status) => {
            let stopped = false
            let task: UniApp.RequestTask | undefined
            let poll: Timer | undefined
            let revision = ''
            function failed() {
              if (stopped) return
              revision = ''
              status('offline')
              poll = setTimeout(next, 5000)
            }
            function next() {
              if (stopped) return
              task = uni.request({
                url: base + '/api/changes',
                method: 'GET',
                timeout: 25000,
                header: {
                  'X-DN-Client': 'weixin',
                  'X-DN-Since': revision || 'initial',
                  Authorization: 'Bearer ' + token,
                },
                success(res) {
                  if (stopped) return
                  if (res.statusCode === 401 || res.statusCode === 403) return status('revoked')
                  const data = res.data as { revision?: string; changed?: boolean }
                  if (res.statusCode !== 200 || typeof data?.revision !== 'string' || !data.revision)
                    return failed()
                  if (data.changed || revision !== data.revision) status('changed')
                  revision = data.revision
                  poll = setTimeout(next, 150)
                },
                fail: failed,
              })
            }
            poll = setTimeout(next, httpsOnly ? 0 : 500)
            return () => {
              stopped = true
              clearTimeout(poll)
              task?.abort()
            }
          }
        : undefined,
    open(opened, receive, failed) {
      // Supplying a callback keeps uni in SocketTask mode instead of returning a Promise.
      const task = uni.connectSocket({ url, header: { 'X-DN-Client': 'weixin' }, fail: failed })
      let closed = false
      function close() {
        closed = true
        try {
          task.close({})
        } catch {
          // A failed or still-opening task may refuse close. Retry on a late open.
        }
      }
      task.onOpen(() => (closed ? close() : opened()))
      task.onMessage(({ data }) => receive(data))
      task.onError(failed)
      task.onClose(failed)
      return { send: (data) => task.send({ data, fail: failed }), close }
    },
  }
}
// #endif

export function createLiveSync(options: LiveOptions, weixinOrigin?: string, httpsOnly = false) {
  let session: { token: string; dispose: () => void } | undefined

  function stop() {
    session?.dispose()
    session = undefined
  }

  function start() {
    const token = options.token()
    if (session?.token === token) return
    stop()
    if (!token) return
    let transport: Transport | undefined
    // #ifdef H5
    if (!weixinOrigin && typeof window !== 'undefined') transport = browserTransport()
    // #endif
    // #ifdef MP-WEIXIN
    if (weixinOrigin && typeof uni !== 'undefined') transport = weixinTransport(weixinOrigin, httpsOnly)
    // #endif
    if (transport) session = { token, dispose: listen(options, token, transport) }
  }

  return { start, stop }
}

// Keep timers and pending reads scoped to one login, even across a stop/start with the same token.
function listen(options: LiveOptions, token: string, transport: Transport) {
  let disposed = false
  let revoked = false
  let connection: { socket?: LiveSocket } | undefined
  let live = false
  let watching = false
  let stopWatching: (() => void) | undefined
  let backoff = 1000
  let reconnect: Timer | undefined
  let stalled: Timer | undefined
  let heartbeat: Timer | undefined
  let fallback: ReturnType<typeof setInterval> | undefined
  let batch: Timer | undefined
  let reading = false
  let pending = false
  let retryRead = false

  function active() {
    return !disposed && transport.available() && token === options.token()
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
      retryRead = !(await options.refresh(active))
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

  function stopBackup() {
    stopWatching?.()
    stopWatching = undefined
    watching = false
  }

  function revoke() {
    revoked = true
    stopBackup()
    disconnect()
    void pull()
  }

  function startBackup() {
    if (stopWatching || !transport.watchChanges || !active() || revoked) return
    stopWatching = transport.watchChanges(token, (event) => {
      if (live || !active()) return
      if (event === 'revoked') return revoke()
      watching = event === 'changed'
      if (watching && transport.httpsOnly) backoff = 1000
      options.onStatus(watching ? 'live' : 'offline')
      if (watching) void pull()
    })
  }

  function disconnect() {
    clearTimeout(heartbeat)
    clearTimeout(stalled)
    clearTimeout(reconnect)
    live = false
    const socket = connection?.socket
    connection = undefined
    socket?.close()
    if (!watching) options.onStatus('offline')
  }

  function retry() {
    disconnect()
    if (!active() || revoked) return
    // A healthy /state does not mean that the gateway has recovered /changes.
    // HTTPS-only sessions reconnect through the same bounded backoff as sockets.
    if (!transport.httpsOnly) startBackup()
    reconnect = setTimeout(connect, backoff * (0.75 + Math.random() * 0.5))
    backoff = Math.min(backoff * 2, 30000)
  }

  function connect() {
    if (!active() || revoked || connection) return
    if (transport.httpsOnly || !transport.supported()) {
      if (!watching)
        options.onStatus(transport.httpsOnly && transport.watchChanges ? 'connecting' : 'offline')
      startBackup()
      return
    }
    if (!watching) options.onStatus('connecting')
    // connectSocket may invoke fail before returning the task.
    const attempt: { socket?: LiveSocket } = {}
    connection = attempt
    const current = () => connection === attempt && active()
    function send(message: string) {
      if (!current()) return
      try {
        attempt.socket?.send(message)
      } catch {
        failed()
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

    function receive(data: unknown) {
      if (!current()) return
      if (data === 'revoked') {
        revoke()
      } else if (data === 'ready' && !live) {
        clearTimeout(stalled)
        stopBackup()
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

    // A mobile connection can hang without raising an error. Start HTTPS while the
    // initial handshake still has time to complete, then cancel it immediately on ready.
    if (transport.watchChanges && !stopWatching) stalled = setTimeout(startBackup, 2500)
    heartbeat = setTimeout(failed, 10000) // Also bound the wait for authentication.
    try {
      const opened = () => send(JSON.stringify({ type: 'auth', token }))
      const socket = transport.open(opened, receive, failed)
      if (current()) attempt.socket = socket
      else socket.close()
    } catch {
      failed()
    }
  }

  function pause() {
    stopBackup()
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
      if ((!live && !watching) || retryRead) void pull()
    }, 30000)
    clearTimeout(reconnect)
    connect()
  }

  function availabilityChanged() {
    if (disposed) return
    if (!active()) return pause()
    resume()
    void pull()
  }

  const unwatch = transport.watch(availabilityChanged)
  resume()
  return () => {
    disposed = true
    unwatch()
    pause()
  }
}
