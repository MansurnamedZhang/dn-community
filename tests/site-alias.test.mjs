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
function client(origin, platform = 'H5', mode = 'shared', sites = webOriginsForBuild(primary, domestic)) {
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
        __DN_WEB_ORIGINS__: JSON.stringify(sites),
        'import.meta.env.VITE_DN_MODE': JSON.stringify(mode),
        'import.meta.env.VITE_DN_WEB_ORIGIN': JSON.stringify(platform === 'H5' ? '' : origin),
      },
    })
    const module = {}
    runInNewContext(code, {
      module,
      require: (key) => {
        if (platform === 'MP-WEIXIN') {
          assert.notEqual(key, './webOrigins')
          if (name === 'identity') assert.notEqual(key, './shareTarget')
        }
        return modules[key]
      },
      window: platform === 'H5' ? { location: { origin } } : undefined,
    })
    return module.exports
  }
  if (platform === 'H5') modules['./webOrigins'] = load('webOrigins')
  return { ...load('identity'), ...load('share'), ...modules['./webOrigins'] }
}

test('电脑配对保持请求域，现场入驻优先第二入口，两站均能识别历史票据', () => {
  for (const site of [primary, domestic]) {
    const web = client(site)
    const pair = web.accessUrl('pair', ticket)
    const join = web.accessUrl('join', ticket)
    assert.equal(pair, site + '/#/pages/access?pair=' + ticket)
    assert.equal(join, domestic + '/#/pages/access?join=' + ticket)
    for (const from of [primary, domestic]) {
      for (const kind of ['join', 'pair']) {
        const path = '/pages/access?' + kind + '=' + ticket
        assert.equal(web.parseAccessScan(from + '/#' + path), path)
      }
    }
    assert.equal(web.accessUrl('join', ticket + '&from=other'), '')
    assert.equal(web.accessUrl('pair', ticket + '&secret=x'), '')
    for (const invalid of [
      pair + '&join=' + ticket,
      pair + '&secret=x',
      pair.replace(site, site + '.invalid'),
      pair.replace('https:', 'http:'),
      'https://other.invalid/' + pair,
    ]) {
      assert.equal(web.parseAccessScan(invalid), undefined)
    }
  }
})

test('网页、海报和聊天卡片优先第二入口，两站均能识别历史链接与卡片', () => {
  for (const site of [primary, domestic]) {
    const web = client(site)
    assert.equal(web.shareUrl(target), targets.webShareUrl(target, domestic))
    assert.equal(web.shareBody(target), targets.cardText(target, domestic))
    assert.equal(web.relayImages(site), site === domestic)
    for (const from of [primary, domestic]) {
      const card = targets.cardText(target, from)
      assert.deepEqual(web.readCard(card), target)
      assert.deepEqual(web.readCard(targets.webShareUrl(target, from)), target)
      assert.equal(web.compactPreview(card), '[活动卡片]')
      assert.equal(web.readCard(card + '&next=x'), undefined)
    }
  }
})

test('旧小程序仅使用主域，未配置第二入口的网页仅使用当前域', () => {
  for (const [current, foreign, platform] of [
    [primary, domestic, 'MP-WEIXIN'],
    [primary, domestic, 'H5'],
    [domestic, primary, 'H5'],
  ]) {
    const app = client(current, platform, 'shared', platform === 'H5' ? [] : undefined)
    for (const kind of ['pair', 'join']) {
      const path = '/pages/access?' + kind + '=' + ticket
      assert.equal(app.accessUrl(kind, ticket), current + '/#' + path)
      assert.equal(app.parseAccessScan(current + '/#' + path), path)
      assert.equal(app.parseAccessScan(foreign + '/#' + path), undefined)
    }
    assert.equal(app.shareUrl(target), targets.webShareUrl(target, current))
    assert.equal(app.shareBody(target), targets.cardText(target, current))
    assert.deepEqual(app.readCard(app.shareBody(target)), target)
    assert.equal(app.readCard(targets.cardText(target, foreign)), undefined)
    if (platform === 'H5') assert.equal(app.relayImages(current), false)
  }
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
    assert.equal(other.accessUrl('join', ticket), site + '/#/pages/access?join=' + ticket)
    assert.equal(other.parseAccessScan(web.accessUrl('join', ticket)), undefined)
    assert.equal(web.parseAccessScan(other.accessUrl('pair', ticket)), undefined)
    assert.equal(other.relayImages(site), false)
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
  assert.deepEqual(webOriginsForBuild(primary, ''), [])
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
