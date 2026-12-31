// Exercise the emitted WeChat search code with a reactive fixture and no real accounts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { computed, reactive } from 'vue'

const root = resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
function load(file, modules = {}) {
  const exports = {}
  runInNewContext(read('lib/' + file + '.js'), {
    exports,
    require(key) {
      assert.ok(Object.hasOwn(modules, key), key)
      return modules[key]
    },
  })
  return exports
}

const event = {
  id: 'a',
  authorId: 'host',
  title: '春日骑行',
  category: '户外',
  kind: 'event',
  location: '湖边',
  program: { blocks: [{ items: [{ label: '签到', text: '取头盔' }] }] },
}
const state = reactive({
  members: [{ id: 'host', active: true, name: '小程', badge: { label: '领队' } }],
  entries: [event, { ...event, id: 'b', hidden: true }],
  listings: [
    { id: 'gear', authorId: 'host', title: '闲置手套', priceFen: 800, status: 'active' },
    { id: 'old', title: '已售车铃', status: 'sold' },
  ],
  comments: [
    { entryId: 'a', id: 'first', body: '周六' },
    { entryId: 'a', id: 'second', body: '下午出发' },
    { entryId: 'b', id: 'hidden', body: '仅下架活动可见' },
    { entryId: 'gear', id: 'wrong', body: '无关评论' },
  ],
})
const stickers = load('stickers')
const { searchContent: search } = load('search', {
  '../common/vendor.js': { computed },
  './store.js': { state, eventTime: () => '周六' },
  './memberBadges.js': load('memberBadges'),
  './money.js': load('money'),
  './stickers.js': stickers,
})
assert.deepEqual(
  Array.from(search('领队'), (row) => row.id),
  ['a', 'gear'],
)
for (const term of ['骑行', '湖边', '签到 取头盔']) {
  assert.equal(search(term).length, 1, term)
  assert.equal(search(term)[0].id, 'a')
}
for (const term of ['  ', '周六 下午', '仅下架活动可见', '已售车铃', '无关评论']) {
  assert.equal(search(term).length, 0, term)
}
assert.equal(search('闲置手套')[0].type, '橱窗')
assert.equal(search('下午')[0].comment.id, 'second')
state.comments.push({ entryId: 'a', id: 'gear-mention', body: '别忘了带手套' })
assert.deepEqual(
  Array.from(search('手套'), (row) => row.id),
  ['gear', 'a'],
)
state.comments.push({ entryId: 'a', id: 'also-in-title', body: '春日骑行' })
assert.equal(search('春日骑行')[0].comment, undefined)

const code = stickers.stickerPacks[0].items[0].code
state.comments.push({ entryId: 'a', id: 'art', body: code })
assert.equal(search(code).length, 0)
state.comments.push({ entryId: 'a', id: 'new', body: '🚲'.repeat(12) + '下午 C++ [v2].*\n' + code })
const [hit] = search('  c++ [V2].*  ')
assert.equal(hit.comment.keyword, 'C++ [v2].*')
assert.equal(hit.comment.after, '')
assert.ok(hit.comment.before.startsWith('…'))
assert.ok(hit.comment.before.isWellFormed())
assert.equal(search('下午').length, 1)
assert.equal(search('下午')[0].comment.id, 'new')
state.comments.pop()
assert.equal(search('下午')[0].comment.id, 'second')
state.entries[0].hidden = true
assert.equal(search('下午').length, 0)
state.comments = []
state.entries[0].hidden = false
assert.equal(search('下午').length, 0)
console.log('PASS WeChat comment previews, visibility, live removal, stickers and literal matches')
