import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { retainAssets, withChunkCache } from '../scripts/release-assets.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dn-history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return (label, names) => {
    const root = join(dir, label)
    mkdirSync(join(root, 'assets'), { recursive: true })
    writeFileSync(join(root, 'index.html'), label)
    for (const name of names) writeFileSync(join(root, 'assets', name), label)
    return root
  }
}

const history = (root) => JSON.parse(readFileSync(join(root, 'asset-history.json'), 'utf8')).versions
const assets = (root) => readdirSync(join(root, 'assets')).sort()

test('缓存只使用本次 Vite 清单中实际存在的哈希脚本、样式，并保留原有规则', async (t) => {
  const build = fixture(t)
  const js = 'pages-write.BHqnMXKz.js'
  const css = 'uni.c28d6334.css'
  const current = build('current', [
    js,
    css,
    'cover-AAAAAAAA.png',
    'plain.js',
    'env-12345678.js',
    'runtime-settings.js',
  ])
  const previous = build('previous', [js, 'older-12345678.js'])
  await retainAssets({ current, previous })
  mkdirSync(join(current, '.vite'))
  const buildMap = {
    app: { file: 'assets/' + js, css: ['assets/' + css] },
    missing: { file: 'assets/missing-Bab12345.js' },
    plain: { file: 'assets/plain.js' },
    picture: { file: 'assets/cover-AAAAAAAA.png' },
    duplicate: { file: 'assets/' + css },
  }
  writeFileSync(join(current, '.vite/manifest.json'), JSON.stringify(buildMap))
  const base = '/*\n  X-Content-Type-Options: nosniff\n/version.json\n  Cache-Control: no-store\n'
  const headers = await withChunkCache(current, base)
  assert.ok(headers.startsWith(base))
  const paths = headers.split('\n').filter((line) => line.startsWith('/'))
  assert.deepEqual(paths.slice(2), ['/assets/' + js, '/assets/' + css])
  assert.equal(headers.match(/Cache-Control: public, max-age=86400, immutable/g).length, 2)
  const fixed = Array.from({ length: 97 }, (_, i) => 'https://example.org/' + i + '\n  X-Test: ok\n')
  const limited = await withChunkCache(current, base + fixed.join(''))
  assert.equal(limited.match(/^\/assets\//gm).length, 1)
  await assert.rejects(withChunkCache(current, base + fixed.join('') + base), /超出上限/)
})

test('首发允许旧目录不存在，清单只记录当前的 Vite 哈希文件', async (t) => {
  const build = fixture(t)
  const names = [
    'pages-detail.BHqnMXKz.js',
    'index-lKjZEVWW.js',
    'pages-ce8mr-2o.css',
    'ShareCard._b7vWyLL.js',
    'uni.c28d6334.css',
    'studio-window-D2avmqBc.webp',
    'ShareCard-LRU-qCq-.css',
  ]
  const current = build('first', [...names, 'plain.js'])
  const result = await retainAssets({ current, previous: join(current, 'missing') })
  assert.deepEqual(result, { versions: 1, copied: 0 })
  assert.deepEqual(history(current), [names.sort()])
})

test('迁移旧版、重复构建和继续发布均保留最近三个不同版本，最后一个引用消失才淘汰共享文件', async (t) => {
  const build = fixture(t)
  const shared = 'common-B56vxbdV.css'
  const files = (n) => [`index-B${String(n).padStart(7, '0')}.js`, ...(n <= 6 ? [shared] : [])].sort()
  const previous = build('7', files(7))
  const seeds = [6, 5, 4].map((n) => build(String(n), files(n)))
  const current = build('8', files(8))
  assert.deepEqual(await retainAssets({ current, previous, seeds }), { versions: 4, copied: 4 })
  assert.deepEqual(history(current), [8, 7, 6, 5].map(files))
  assert.equal(readFileSync(join(current, 'assets', shared), 'utf8'), '6')
  assert.equal(readFileSync(join(current, 'index.html'), 'utf8'), '8')
  let last = current
  for (const n of [8, 9, 10]) {
    const fresh = build('repeat-' + n, files(n))
    await retainAssets({ current: fresh, previous: last })
    const expected = [n, n - 1, n - 2, n - 3].map(files)
    assert.deepEqual(history(fresh), expected)
    assert.deepEqual(assets(fresh), [...new Set(expected.flat())].sort())
    last = fresh
  }
})

test('旧目录只取一级哈希分块，忽略配置、源码映射、子目录和链接，不覆盖本次构建', async (t) => {
  const build = fixture(t)
  const shared = 'common-B56vxbdV.css'
  const page = 'pages-detail.BHqnMXKz.js'
  const current = build('new', [shared])
  const previous = build('old', [
    shared,
    page,
    page + '.map',
    'index.html',
    'config-ABCD1234.js',
    'runtime-config.ABCDEFGH.js',
    '.env-12345678.js',
    'settings-A1B2C3D4.json',
    'plain.js',
    'sw.js',
    'app-123.css',
  ])
  const outside = build('outside', ['outside-ABCD1234.js'])
  symlinkSync(join(outside, 'assets'), join(previous, 'assets', 'link-ABCD1234.js'), 'junction')
  symlinkSync(outside, join(previous, 'linked'), 'junction')
  const nested = join(previous, 'assets', 'nested')
  mkdirSync(nested)
  writeFileSync(join(nested, 'nested-ABCD1234.js'), 'nested')
  await retainAssets({ current, previous, seeds: [join(previous, 'linked')] })
  assert.deepEqual(assets(current), [shared, page])
  assert.equal(readFileSync(join(current, 'assets', shared), 'utf8'), 'new')
})

test('历史清单不能引入外部路径、非哈希文件、未登记分块或通过链接指向的目录', async (t) => {
  const build = fixture(t)
  const page = 'pages-detail.BHqnMXKz.js'
  const current = build('new', ['index-lKjZEVWW.js'])
  const previous = build('old', [page, 'plain.js', 'orphan-A1B2C3D4.js'])
  const outside = build('outside', ['outside-ABCD1234.js'])
  const seed = join(previous, 'seed')
  mkdirSync(seed)
  symlinkSync(join(outside, 'assets'), join(seed, 'assets'), 'junction')
  const names = [page, '../index.html', '..\\index.html', join(outside, 'index.html'), 'plain.js']
  writeFileSync(join(previous, 'asset-history.json'), JSON.stringify({ versions: [names] }))
  await retainAssets({ current, previous, seeds: [seed] })
  assert.deepEqual(history(current), [['index-lKjZEVWW.js'], [page]])
  assert.deepEqual(assets(current), ['index-lKjZEVWW.js', page])
  await assert.rejects(retainAssets({ current: seed, previous }), /assets/)
  assert.deepEqual(assets(outside), ['outside-ABCD1234.js'])
})
