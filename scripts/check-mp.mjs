import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const shared = process.argv.includes('--shared')
const cwd = resolve(root, shared ? '.qa/mp-shared' : process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin')
const platform = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform]
const ext = process.platform === 'win32' ? '.exe' : ''
const json = (file) => JSON.parse(readFileSync(join(cwd, file), 'utf8'))
const files = readdirSync(cwd, { recursive: true })
  .filter((f) => statSync(join(cwd, f)).isFile())
  .map((f) => './' + f.replaceAll('\\', '/'))
const templates = files.filter((f) => f.endsWith('.wxml'))
const styles = files.filter((f) => f.endsWith('.wxss') && f !== './app.wxss')
for (const file of files.filter((f) => f.endsWith('.js'))) {
  assert.doesNotMatch(
    readFileSync(join(cwd, file), 'utf8'),
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/,
    'Raw control character in WeChat module ' + file,
  )
}
assert.ok(templates.length > 0 && styles.length > 0)
// wcsc accepts selectors that the simulator subsequently drops in custom components.
for (const file of styles.filter((name) => name.startsWith('./components/'))) {
  const css = readFileSync(join(cwd, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) {
    if (selector.trimStart().startsWith('@')) continue
    assert.doesNotMatch(
      selector,
      /(?:^|[\s,>+~])(?:[a-z]|#)|\[/i,
      'Use class selectors in ' + file + ' instead of ' + selector,
    )
  }
}
assert.equal(
  JSON.parse(readFileSync(join(root, 'src/manifest.json'), 'utf8'))['mp-weixin'].appid,
  'touristappid',
)
// Importing a project in DevTools writes its local test AppID and a private IDE config.
const appid = json('project.config.json').appid
if (shared) {
  const { weixinAppId } = await import('../cloudflare.config.ts')
  const { origin, httpsOnly } = await import('./mp-endpoint.mjs')
  const { loadWeixinStore } = await import('../tests/weixin-fixture.mjs')
  const client = loadWeixinStore(cwd)
  assert.equal(client.httpsOnly, httpsOnly === '1', '微信同步通道配置不一致')
  assert.ok(client.store.img('/api/state') === origin + '/api/state', '微信接口路径不一致')
  const store = readFileSync(join(cwd, 'lib/store.js'), 'utf8')
  assert.ok(store.includes(JSON.stringify(origin)) && !store.includes('127.0.0.1'), '小程序服务入口不匹配')
  assert.ok(weixinAppId && appid === weixinAppId, '共享版 AppID 配置与 Worker 不一致')
  const built = JSON.parse(
    readFileSync(join(root, '.cloudflare/output/v1/workers/default/worker.config.json'), 'utf8'),
  )
  assert.ok(built.env.DN_MP_APPID?.value === appid, 'Worker 产物未绑定当前小程序，请重新 build:shared')
  assert.equal(json('project.config.json').setting.urlCheck, true)
  assert.ok(!files.includes('./project.private.config.json'))
  const live = readFileSync(join(cwd, 'lib/live.js'), 'utf8')
  assert.match(live, /connectSocket/)
  assert.doesNotMatch(live, /\b(?:window|document)\b/)
  assert.ok(files.includes('./components/DeviceCode.wxml'))
} else if (files.includes('./project.private.config.json'))
  assert.match(appid, /^(touristappid|wx[a-f0-9]{16})$/)
else assert.equal(appid, 'touristappid')
for (const page of json('app.json').pages) assert.ok(templates.includes('./' + page + '.wxml'), page)
for (const template of templates) {
  const base = template.slice(0, -5)
  const markup = readFileSync(join(cwd, template), 'utf8')
  // uni-app serializes component props under short keys. A loop variable shadowing
  // such a key sends an entire object instead of the string expected by the runtime.
  const scopes = []
  for (const [tag] of markup.matchAll(/<\/?[\w-]+(?:[^>"]|"[^"]*")*>/g)) {
    if (tag.startsWith('</')) {
      scopes.pop()
      continue
    }
    scopes.push(tag.match(/wx:for-item="(\w+)"/)?.[1])
    const propsKey = tag.match(/\su-p="{{(\w+)}}"/)?.[1]
    if (propsKey) assert.ok(!scopes.includes(propsKey), template + ' shadows props key ' + propsKey)
    if (tag.endsWith('/>')) scopes.pop()
  }
  for (const suffix of ['.js', '.json', '.wxss']) assert.ok(files.includes(base + suffix), base + suffix)
  const config = json(base + '.json')
  for (const [name, source] of Object.entries(config.usingComponents || {})) {
    assert.notEqual(name, 'icon', 'Cannot shadow the native icon component')
    const component = resolve(cwd, dirname(base), source + '.wxml')
    assert.ok(existsSync(component), component)
  }
}
function compile(name, args) {
  const file =
    process.env[name.toUpperCase() + '_PATH'] ||
    join(root, 'node_modules/miniprogram-compiler/bin', platform, name + ext)
  const run = spawnSync(file, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (run.error) throw run.error
  assert.equal(run.status, 0, run.stderr || run.stdout?.slice(0, 500))
  assert.ok(run.stdout.length > 0, 'Empty ' + name + ' output')
}
compile('wcc', templates)
compile('wcsc', ['-db', '-pc', String(styles.length), ...styles, './app.wxss'])
console.log(
  'PASS WeChat wcc / wcsc:',
  templates.length,
  'templates,',
  styles.length + 1,
  'styles,',
  files.reduce((sum, f) => sum + statSync(join(cwd, f)).size, 0),
  'bytes',
)
