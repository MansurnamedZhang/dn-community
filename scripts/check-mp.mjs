import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, posix, join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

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
const app = json('app.json')
const subPackages = (app.subPackages ?? app.subpackages ?? []).map((pkg) => ({
  ...pkg,
  prefix: './' + pkg.root.replace(/\/$/, '') + '/',
  bytes: 0,
}))
const main = { root: 'main', prefix: './', pages: app.pages, bytes: 0 }
const packages = [main, ...subPackages]
const room = subPackages.find((pkg) => pkg.prefix === './room/')
const poster = subPackages.find((pkg) => pkg.prefix === './poster/')
assert.ok(room?.pages.includes('chat') && !room.independent, 'Expected room/chat in a regular subpackage')
assert.ok(poster?.pages.includes('editor') && !poster.independent, 'Missing regular poster/editor subpackage')
assert.ok(main.pages.includes('pages/chat'), 'Missing legacy chat route')
const owner = (file) => subPackages.find((pkg) => file.startsWith(pkg.prefix)) ?? main
const pageStyles = new Set()
for (const pkg of packages) {
  for (const page of pkg.pages) {
    const base = pkg.prefix + page
    assert.equal(owner(base), pkg, 'Incorrect package for ' + base)
    assert.ok(templates.includes(base + '.wxml'), base)
    pageStyles.add(base + '.wxss')
  }
}
for (const file of files) owner(file).bytes += statSync(join(cwd, file)).size
const limit = 2 * 1024 * 1024
console.log('Local raw file sizes (before WeChat packaging):')
for (const pkg of packages) {
  const remaining = limit - pkg.bytes
  console.log(' ', pkg.root, pkg.bytes, 'bytes,', remaining, 'bytes free')
  assert.ok(remaining >= 0, 'Raw files exceed 2 MiB in ' + pkg.root)
  // DevTools adds overhead. Warn early without treating this estimate as the upload size.
  if (remaining < 256 * 1024) console.warn('Low headroom in ' + pkg.root + ': check DevTools package sizes')
}
// Main-package admission and event templates cannot depend on visiting the
// editor first. The other export images must never ship twice or with chat.
const backgrounds = ['coffee', 'lotus', 'rain', 'ride', 'studio']
assert.ok(templates.includes('./poster/SharePoster.wxml'), 'Poster UI must stay in the editor package')
for (const key of [...backgrounds, 'tea']) {
  const file = (key === 'tea' ? './static/posters/' : './poster/static/') + key + '.jpg'
  const copies = files.filter((f) => f.endsWith('/' + key + '.jpg') && !f.includes('/thumbs/'))
  assert.deepEqual(copies, [file], 'Unexpected or duplicate background for ' + key)
  const { format, width, height } = await sharp(join(cwd, file)).metadata()
  assert.deepEqual([format, width, height], ['jpeg', 1080, 720], file)
}
for (const key of [...backgrounds, 'tea', 'night', 'sunset', 'lake']) {
  const file = './static/posters/thumbs/' + key + '.jpg'
  const { format, width, height } = await sharp(join(cwd, file)).metadata()
  assert.equal(format, 'jpeg', file)
  assert.deepEqual([width, height], backgrounds.includes(key) ? [384, 256] : [216, 144], file)
}
const stickers = ['a', 'b'].flatMap((group) =>
  Array.from(
    { length: 18 },
    (_, i) => './room/static/stickers/' + group + String(i + 1).padStart(2, '0') + '.png',
  ),
)
assert.deepEqual(files.filter((f) => f.includes('/static/stickers/') && f.endsWith('.png')).sort(), stickers)
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
for (const file of stickers) {
  assert.equal(owner(file), room, file)
  assert.ok(readFileSync(join(cwd, file)).subarray(0, 8).equals(pngSignature), file)
}
for (const file of files.filter((f) => f.endsWith('.js'))) {
  const code = readFileSync(join(cwd, file), 'utf8')
  assert.doesNotMatch(code, /[\x00-\x08\x0b\x0c\x0e-\x1f]/, 'Raw control character in WeChat module ' + file)
  if (file === './pages/chat.js' || file === './room/chat.js') {
    assert.doesNotMatch(code, /\bonShare(?:AppMessage|Timeline)\b/, 'Unexpected chat sharing hook in ' + file)
  }
}
assert.ok(templates.length > 0 && styles.length > 0)
// wcsc accepts selectors that the simulator subsequently drops in custom components.
for (const file of styles) {
  const component = !pageStyles.has(file) && templates.includes(file.slice(0, -5) + '.wxml')
  if (!component && !file.includes('/components/')) continue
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
  if (base === './pages/detail') {
    for (const name of ['sticker-picker', 'sticker-art']) {
      assert.ok(config.usingComponents?.[name], 'Missing detail component ' + name)
      assert.ok(markup.includes('<' + name + ' '), 'Missing detail binding ' + name)
    }
  }
  for (const [name, source] of Object.entries(config.usingComponents || {})) {
    assert.notEqual(name, 'icon', 'Cannot shadow the native icon component')
    const component = '.' + posix.resolve('/', posix.dirname(base), source + '.wxml')
    assert.ok(templates.includes(component), component)
    // Only the two sticker components may cross from detail into room. The
    // native placeholder keeps the input usable until WeChat loads that package.
    if (base === './pages/detail' && ['sticker-picker', 'sticker-art'].includes(name)) {
      assert.equal(
        component,
        name === 'sticker-picker' ? './room/StickerPicker.wxml' : './room/StickerArt.wxml',
      )
      assert.equal(config.componentPlaceholder?.[name], 'view')
    } else {
      assert.ok(owner(component) === main || owner(component) === owner(base), base + ' imports ' + component)
    }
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
// uni-app can emit the admission banner path in common/assets.js. Check
// the rendered binding against this build, including custom output folders.
execFileSync(process.execPath, [join(root, 'tests/admission-entry-weixin.mjs'), cwd], { stdio: 'inherit' })
compile('wcc', templates)
compile('wcsc', ['-db', '-pc', String(styles.length), ...styles, './app.wxss'])
console.log(
  'PASS WeChat wcc / wcsc:',
  templates.length,
  'templates,',
  styles.length + 1,
  'styles,',
  packages.reduce((sum, pkg) => sum + pkg.bytes, 0),
  'raw bytes total',
)
