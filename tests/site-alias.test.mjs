import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformSync } from 'esbuild'
import * as targets from '../src/lib/shareTarget.ts'
import { sharedWebOrigins, webOriginsForBuild } from '../src/lib/webOrigins.ts'

const primary = 'https://main.example.invalid'
const domestic = 'https://web.example.invalid'
const ticket = randomBytes(16).toString('hex')
const target = { kind: 'event', id: 'event_123' }

// Exercise the H5 and MP entry points in memory without a browser, API or build output.
function client(origin, platform = 'H5', mode = 'shared') {
  const modules = {
    './shareTarget': targets,
    './store': { isShared: { value: mode === 'shared' } },
    vue: {},
    '@dcloudio/uni-app': {},
  }
  function load(name) {
    const source = readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8')
    const selected = source.replace(/\/\/ #ifdef (H5|MP-WEIXIN)\r?\n([\s\S]*?)\/\/ #endif/g, (_, os, body) =>
      os === platform ? body : '',
    )
    const { code } = transformSync(selected, {
      loader: 'ts',
      format: 'cjs',
      define: {
        __DN_WEB_ORIGINS__: JSON.stringify(webOriginsForBuild(primary, domestic)),
        'import.meta.env.VITE_DN_MODE': JSON.stringify(mode),
        'import.meta.env.VITE_DN_WEB_ORIGIN': JSON.stringify(platform === 'H5' ? '' : origin),
      },
    })
    const module = {}
    runInNewContext(code, {
      module,
      require: (key) => modules[key],
      window: platform === 'H5' ? { location: { origin } } : undefined,
    })
    return module.exports
  }
  modules['./webOrigins'] = load('webOrigins')
  return { ...load('identity'), ...load('share') }
}

test('双站网页登录码匹配已发行小程序，现场入驻码保持当前域名', () => {
  const mp = client(primary, 'MP-WEIXIN')
  for (const site of [primary, domestic]) {
    const web = client(site)
    const pair = web.accessUrl('pair', ticket)
    const join = web.accessUrl('join', ticket)
    assert.equal(pair, primary + '/#/pages/access?pair=' + ticket)
    assert.equal(join, site + '/#/pages/access?join=' + ticket)
    assert.equal(mp.parseAccessScan(pair), '/pages/access?pair=' + ticket)
    const inApp = web.accessUrl('join', ticket, 'weixin')
    assert.equal(inApp, primary + '/#/pages/access?join=' + ticket)
    assert.equal(mp.parseAccessScan(inApp), '/pages/access?join=' + ticket)
    assert.equal(web.accessUrl('join', ticket + '&from=other', 'weixin'), '')
    assert.equal(mp.parseAccessScan(join), site === primary ? '/pages/access?join=' + ticket : undefined)
    assert.equal(web.accessUrl('pair', ticket + '&secret=x'), '')
    for (const invalid of [
      pair + '&join=' + ticket,
      pair + '&secret=x',
      pair.replace(primary, domestic),
      pair.replace(primary, primary + '.invalid'),
      pair.replace('https:', 'http:'),
      'https://other.invalid/' + pair,
    ]) {
      assert.equal(mp.parseAccessScan(invalid), undefined)
    }
  }
})

test('网页和海报分享使用当前入口，聊天卡片兼容原客户端，两站均能识别完整链接与卡片', () => {
  const mp = client(primary, 'MP-WEIXIN')
  for (const site of [primary, domestic]) {
    const web = client(site)
    assert.equal(web.shareUrl(target), targets.webShareUrl(target, site))
    assert.equal(web.shareBody(target), targets.cardText(target, primary))
    assert.deepEqual(mp.readCard(web.shareBody(target)), target)
    for (const from of [primary, domestic]) {
      const card = targets.cardText(target, from)
      assert.deepEqual(web.readCard(card), target)
      assert.deepEqual(web.readCard(targets.webShareUrl(target, from)), target)
      assert.equal(web.compactPreview(card), '[活动卡片]')
      assert.equal(web.readCard(card + '&next=x'), undefined)
    }
  }
  assert.equal(mp.readCard(targets.cardText(target, domestic)), undefined)
})

test('模拟环境、测试和第三方域名绝不与双站互认', () => {
  const demo = client(domestic, 'H5', 'demo')
  assert.equal(demo.accessUrl('pair', ticket), '')
  assert.equal(demo.readCard(targets.cardText(target, primary)), undefined)
  const web = client(domestic)
  for (const site of [
    'http://127.0.0.1:37861',
    'https://unrelated.example.invalid',
    'http://web.example.invalid',
    domestic + ':8443',
    domestic + '.invalid',
    'https://test.main.example.invalid',
  ]) {
    const other = client(site)
    assert.equal(other.accessUrl('pair', ticket), site + '/#/pages/access?pair=' + ticket)
    assert.equal(other.readCard(targets.cardText(target, primary)), undefined)
    assert.equal(other.readCard(targets.cardText(target, domestic)), undefined)
    const body = other.shareBody(target)
    assert.equal(body, targets.cardText(target, site))
    assert.equal(web.readCard(body), undefined)
    assert.equal(web.compactPreview(body), body)
  }
})

test('第二入口默认关闭，不能混用图片源、附加路径或拼入多个域名', () => {
  assert.deepEqual(sharedWebOrigins(domestic), [domestic])
  assert.deepEqual(webOriginsForBuild(primary), [])
  assert.deepEqual(webOriginsForBuild(primary, domestic), [primary, domestic])
  assert.throws(() => webOriginsForBuild(undefined, domestic))
  assert.throws(() => webOriginsForBuild(primary, domestic, domestic))
  for (const invalid of [
    primary,
    'http://example.invalid',
    domestic + '/',
    domestic + ':443',
    domestic + ' ' + primary,
    'https://a..invalid',
    'https://*.invalid',
    'https://127.0.0.1',
  ])
    assert.throws(() => webOriginsForBuild(primary, invalid))
})
