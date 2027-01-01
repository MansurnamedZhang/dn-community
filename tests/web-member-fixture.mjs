// A second web session on the disposable Worker. Refresh only on live notifications.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import WebSocket from 'ws'

async function request(site, path, data, token) {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const response = await fetch(site.origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  assert.equal(response.status, 200, data?.type ?? path)
  const result = await response.json()
  assert.ok(result.state.me.active && !result.state.identityOnly)
  return result
}

// Use the bootstrap account only to issue invitations.
export async function webInvites(site, count) {
  const { token } = await request(site, 'login', { invite: site.code, name: '测试前台' })
  const invites = []
  for (let i = 0; i < count; i++) {
    const { invite } = await request(site, 'action', { type: 'invite' }, token)
    invites.push(invite)
  }
  return invites
}

export async function webMember(site, credentials) {
  const { token } = await request(site, 'login', credentials)
  assert.ok(token)
  let state
  const errors = []
  const socket = new WebSocket(site.origin.replace('http:', 'ws:') + '/api/live', { origin: site.origin })
  socket.on('error', (error) => errors.push(error.message))
  // A slow read must not replace a more recent action response.
  let tail = Promise.resolve()
  function send(path, data) {
    const result = tail.then(async () => {
      const response = await request(site, path, data, token)
      state = response.state
      return response
    })
    tail = result.catch((error) => errors.push(error.message))
    return result
  }
  try {
    const signal = AbortSignal.timeout(8000)
    await once(socket, 'open', { signal })
    socket.send(JSON.stringify({ type: 'auth', token }))
    const [message] = await once(socket, 'message', { signal })
    assert.equal(message.toString(), 'ready')
    socket.on('message', (data) => {
      if (data.toString() === 'changed') void send('state')
      else errors.push('Unexpected live message')
    })
    await send('state')
    assert.equal(state.me.role, 'member')
  } catch (error) {
    socket.close()
    throw error
  }
  return {
    get state() {
      return state
    },
    act: (type, data) => send('action', { type, ...data }),
    errors,
    async close() {
      socket.close()
      await tail
    },
  }
}
