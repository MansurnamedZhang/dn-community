import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { checkSource } from '../cloud/source.mjs'

const appid = 'wx' + randomBytes(8).toString('hex')
const origin = 'https://community.test'
const weixin = 'https://servicewechat.com'
const frame = (version) => weixin + '/' + appid + '/' + version + '/page-frame.html'
const client = { 'X-DN-Client': 'weixin', 'X-DN-Avatars': 'identity-v1', Referer: frame(0) }

function validate(path, headers, app = appid) {
  const url = new URL('/api/' + path, origin)
  checkSource(new Request(url, { headers }), url, app)
}
const denied = (path, headers, app) => assert.throws(() => validate(path, headers, app), { status: 403 })

test('网页保持同源限制，实时握手不能缺少 Origin', () => {
  validate('live', { Origin: origin, 'Sec-Fetch-Site': 'same-origin' })
  validate('state', {})
  denied('live', {})
  denied('live', { Referer: frame(0) })
  denied('action', { Referer: frame(0) })
  denied('state', { Referer: frame(0) }, 'wx' + randomBytes(8).toString('hex'))
  denied('state', { 'Sec-Fetch-Site': 'cross-site' })
  denied('action', { Origin: 'https://unrelated.test' })
  denied('action', { Origin: origin, 'Sec-Fetch-Site': 'same-site' })
})

test('微信来源限定到配置的项目，真机、体验版和开发工具均可进入认证流程', () => {
  for (const version of [0, 21, 'devtools']) {
    const headers = { ...client, Referer: frame(version), 'Sec-Fetch-Site': 'cross-site' }
    for (const route of ['state', 'action', 'login', 'logout']) {
      validate(route, headers)
      validate(route, { ...headers, Origin: weixin })
      denied(route, { ...headers, Origin: 'https://unrelated.test' })
      denied(route, headers, 'wx' + randomBytes(8).toString('hex'))
      denied(route, headers, '')
    }
    for (const route of ['live', 'changes', 'images/example', 'image-tickets', 'agent/keys']) {
      denied(route, headers)
      denied(route, { Referer: frame(version), 'Sec-Fetch-Site': 'cross-site' })
    }
  }
})

test('旧版微信客户端只能退出，不在消耗一次性凭证后才拒绝旧版响应', () => {
  const old = { 'X-DN-Client': 'weixin', Referer: frame(1) }
  for (const headers of [old, { ...old, 'X-DN-Avatars': 'v2' }]) {
    for (const route of ['login', 'state', 'action'])
      assert.throws(() => validate(route, headers), { status: 426, message: /更新小程序/ })
    validate('logout', headers)
  }
})

test('拒绝无项目来源、外部来源和不完整的微信帧地址', () => {
  for (const ref of ['', frame('test'), frame(0) + '?more', frame(0).replace('.com/', '.com.example/')]) {
    denied('live', { ...client, Referer: ref })
    denied('action', { ...client, Referer: ref })
  }
  denied('images/example', { Referer: frame('test'), 'Sec-Fetch-Site': 'cross-site' })
})
