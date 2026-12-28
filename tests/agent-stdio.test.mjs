import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import test from 'node:test'

const token = 'dn_agent_' + randomBytes(32).toString('base64url')
const input = JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 7 }) + '\n'

// Replace fetch before importing the actual CLI. No request ever reaches a network.
function invoke(origin) {
  const env = { DN_COMMUNITY_TOKEN: token }
  if (origin !== undefined) env.DN_COMMUNITY_ORIGIN = origin
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      globalThis.fetch = async (url, options) => {
        const ok = url === 'https://community.example.invalid/api/agent/mcp'
          && options.headers.Authorization === 'Bearer ' + process.env.DN_COMMUNITY_TOKEN
          && options.redirect === 'error'
          && options.method === 'POST'
        return Response.json({jsonrpc:'2.0',id:7,result:{ok}})
      }
      await import('./scripts/dn-community-mcp.mjs')
    `,
    ],
    { cwd: new URL('../', import.meta.url), env, input, encoding: 'utf8', timeout: 8000 },
  )
  assert.ifError(result.error)
  assert.ok(!result.stdout.includes(token) && !result.stderr.includes(token))
  return result
}

test('stdio 只把成员令牌传给指定的自建 HTTPS 站点', () => {
  for (const suffix of ['', '/']) {
    const result = invoke('https://community.example.invalid' + suffix)
    assert.equal(result.status, 0)
    assert.equal(JSON.parse(result.stdout).result.ok, true)
  }
})

test('stdio 拒绝未配置的地址、明文协议、凭据以及带路径或参数的站点地址', () => {
  for (const origin of [
    undefined,
    'http://community.example.invalid',
    'https://name@community.example.invalid',
    'https://community.example.invalid/other',
    'https://community.example.invalid?x=1',
    'https://community.example.invalid/#fragment',
  ]) {
    const result = invoke(origin)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /DN_COMMUNITY_ORIGIN/)
  }
})
