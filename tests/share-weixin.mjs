// Exercise the compiled MP share hook and emitted WXML without touching WeChat
// or calling a remote website. Only local mock data and the project's own build.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, ref, watch, effectScope, nextTick } from 'vue'
import config from '../cloudflare.config.ts'
import { origin as api } from '../scripts/mp-endpoint.mjs'
import { readShareText, cardText, sharePath } from '../src/lib/shareTarget.ts'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const website =
  process.env.DN_WEB_ORIGIN ??
  (config.worker.domains?.length === 1 ? 'https://' + config.worker.domains[0] : new URL(api).origin)
for (const page of ['index', 'detail', 'listing', 'person']) {
  assert.match(read('pages/' + page + '.js'), /onShareAppMessage\(/)
  assert.ok(JSON.parse(read('pages/' + page + '.json')).usingComponents['share-sheet'])
}
const app = JSON.parse(read('app.json'))
assert.ok(app.pages.includes('pages/share'))
assert.ok(app.pages.includes('pages/chat'))
const room = (app.subPackages ?? app.subpackages ?? []).find((pkg) => /^room\/?$/.test(pkg.root))
assert.ok(room?.pages.includes('chat') && !room.independent, 'Missing regular room/chat subpackage page')
assert.match(read('components/ShareSheet.wxml'), /<button[^>]*open-type="share"[^>]*data-kind=[^>]*data-id=/)
assert.match(read('components/ShareTrigger.wxml'), /catchtap=/)
// Cover both the legacy redirect and the conversation itself. Internal cards remain readable.
assert.match(read('room/chat.wxml'), /\bchat-compose\b/)
for (const path of ['pages/chat', 'room/chat']) {
  assert.doesNotMatch(read(path + '.js'), /\bonShare(?:AppMessage|Timeline)\b/, path)
  assert.doesNotMatch(read(path + '.wxml'), /open-type=["']share["']/, path)
  const page = JSON.parse(read(path + '.json'))
  assert.ok(!page.enableShareAppMessage && !page.enableShareTimeline, path)
  assert.ok(!page.usingComponents?.['share-sheet'], path)
}
const scope = effectScope()
let provided, hide
const vendor = {
  computed,
  ref,
  watch,
  provide: (k, v) => (provided = { k, v }),
  inject: (k) => (provided?.k === k ? provided.v : undefined),
  onHide: (fn) => (hide = fn),
}
const state = ref({ me: { id: 'viewer', active: true }, entries: [], listings: [] }).value
const modules = { '../common/vendor.js': vendor, './store.js': { state, phase: ref('ready'), toast() {} } }
function load(path) {
  const exports = {}
  runInNewContext(read(path), {
    exports,
    require(name) {
      assert.ok(modules[name], name)
      return modules[name]
    },
  })
  return exports
}
modules['./shareTarget.js'] = load('lib/shareTarget.js')
const client = load('lib/share.js')
const item = {
  title: 'fake-title',
  body: 'private-body',
  images: ['/api/images/example?access=hidden'],
  payNote: 'hidden-payment',
  contact: 'hidden-contact',
}
for (const kind of ['event', 'topic', 'note', 'listing']) {
  const target = { kind, id: 'test-' + kind }
  const entry = { ...item, ...target }
  if (kind === 'listing') {
    delete entry.kind
    entry.status = 'active'
    state.listings.push(entry)
  } else state.entries.push(entry)
  const ctx = scope.run(() => client.usePageShare())
  const open = client.useOpenShare()
  open(client.toTarget(entry))
  assert.equal(ctx.sharing.value.id, target.id)
  const native = ctx.shareMessage({ from: 'button', target: { dataset: target } })
  assert.equal(native.path, sharePath(target))
  assert.doesNotMatch(JSON.stringify(native), /fake-title|private-body|hidden|access=|https?:/)
  assert.ok(read(native.imageUrl.slice(1)).length > 100)
  const url = client.shareUrl(target)
  assert.ok(url === website + '/#' + sharePath(target), 'MP must point to the community web origin')
  assert.deepEqual(readShareText(client.shareBody(target), website), target)
  const received = client.readCard(cardText(target, website))
  assert.deepEqual({ ...received }, target)
  const finish = client.usePosterPicker()()
  hide()
  assert.equal(ctx.sharing.value.id, target.id, 'opening the album should retain the sheet')
  finish()
  const previous = client.usePosterPicker()()
  ctx.closeShare()
  open(client.toTarget(entry))
  const current = client.usePosterPicker()()
  previous()
  hide()
  assert.equal(ctx.sharing.value.id, target.id)
  current()
  hide()
  assert.equal(ctx.sharing.value, undefined)
  assert.equal(ctx.shareMessage({ from: 'menu' }).path, '/pages/index')
  const detail = scope.run(() => client.usePageShare(() => entry))
  assert.equal(detail.shareMessage({ from: 'menu' }).path, sharePath(target))
  if (kind === 'listing') state.listings[0].status = 'hidden'
  else state.entries = state.entries.filter((e) => e.id !== entry.id)
  await nextTick()
  assert.equal(detail.shareMessage().path, '/pages/index')
  assert.equal(client.canShare(target), false)
}
scope.stop()
console.log(
  'PASS compiled WeChat button, menu, four private cards, website domain, H5 interoperability and removal',
)
