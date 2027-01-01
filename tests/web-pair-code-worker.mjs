// Run only against a disposable Worker. Never log a code, grant or session.
import assert from 'node:assert/strict'
import { Response } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { webInvites } from './web-member-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
async function send(path, data, token, expected = 200) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: 'POST',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  assert.ok([expected].flat().includes(response.status), (data.op || path) + ' HTTP ' + response.status)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const result = await response.json()
  if (!response.ok) assert.deepEqual(Object.keys(result), ['error'])
  return result
}
const action = (token, op, fields = {}, status) =>
  send('action', { type: 'identity', op, ...fields }, token, status)
const guest = (op, fields = {}, status) => send('login', { type: 'identity', op, ...fields }, null, status)

try {
  const [invite] = await webInvites(site, 1)
  const owner = await send('login', { invite, name: '本机授权测试' })
  const other = await send('login', {
    invite: (await send('action', { type: 'deviceCode' }, owner.token)).invite,
  })
  assert.ok(other.state.me.id === owner.state.me.id && other.token !== owner.token)
  await guest('pairCodeCreate', {}, 403)
  await action(null, 'pairCodeCreate', {}, 401)
  const { grant, code } = await action(owner.token, 'pairCodeCreate')
  assert.ok(/^\d{6}$/.test(code))
  const pending = await action(other.token, 'pairCodeStatus', { grant })
  assert.deepEqual(pending, { status: 'expired' })
  const requests = await Promise.all(
    ['电脑浏览器', '手机浏览器'].map((device) =>
      guest('pairStart', { mode: 'digits', code, device }, [200, 410]),
    ),
  )
  const claim = requests.find((item) => item.ticket)
  assert.ok(claim && requests.filter((item) => item.error).length === 1)
  assert.deepEqual(Object.keys(claim).sort(), ['expiresAt', 'pin', 'secret', 'ticket'])
  const pair = { ticket: claim.ticket, secret: claim.secret }
  await action(owner.token, 'pairDecision', { ticket: claim.ticket, approve: true }, 410)
  const { proof, pin, status } = await action(owner.token, 'pairCodeStatus', { grant })
  assert.ok(proof && pin === claim.pin && status === 'pending')
  const decision = { grant, proof, approve: true }
  await action(other.token, 'pairCodeDecision', decision, 410)
  await action(owner.token, 'pairCodeDecision', { ...decision, proof: 'wrong' }, 409)
  assert.deepEqual(await guest('pairPoll', pair), { status: 'pending' })
  assert.deepEqual(await action(owner.token, 'pairCodeDecision', decision), { status: 'approved' })
  const results = await Promise.all([guest('pairPoll', pair), guest('pairPoll', pair)])
  const authorized = results.filter((r) => r.token)
  assert.ok(authorized.length === 1 && authorized[0].state.me.id === owner.state.me.id)
  assert.ok(results.some((r) => r.status === 'expired' && !r.state && !r.token))
  assert.ok(!JSON.stringify(authorized[0].state).includes(grant))
  console.log('PASS concurrent claim and poll, approval bound to issuing browser session, private response')

  // A newly approved login cannot be collected after the approving session exits.
  const fresh = await action(owner.token, 'pairCodeCreate')
  const next = await guest('pairStart', { mode: 'digits', code: fresh.code })
  const confirmed = await action(owner.token, 'pairCodeStatus', { grant: fresh.grant })
  await action(owner.token, 'pairCodeDecision', { grant: fresh.grant, proof: confirmed.proof, approve: true })
  await send('logout', {}, owner.token)
  assert.deepEqual(await guest('pairPoll', { ticket: next.ticket, secret: next.secret }), {
    status: 'expired',
  })
  // Three starts above. Reuse an already consumed local fixture to exercise the fixed per-IP budget.
  for (let i = 3; i < 12; i++) await guest('pairStart', { mode: 'digits', code }, 410)
  await guest('pairStart', { mode: 'digits', code }, 429)
  // The two previous grants count toward this member's budget across both sessions.
  for (let i = 2; i < 8; i++) await action(other.token, 'pairCodeCreate')
  await action(other.token, 'pairCodeCreate', {}, 429)
  console.log('PASS sign-out revokes uncollected approval, network and member throttles')
} finally {
  await site.close()
}
