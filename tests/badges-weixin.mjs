// Exercise the compiled controls and two WeChat stores against the local shared Worker.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setTimeout as sleep } from 'node:timers/promises'
import { computed, effectScope, nextTick, ref, unref, watch } from 'vue'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const page = read('pages/admin.wxml')
const editor = read('components/BadgeEditor.wxml')
const name = read('components/MemberName.wxml')
function tag(xml, css) {
  const found = [...xml.matchAll(/<[\w-]+\b[^>]*>/g)].find(([s]) =>
    s
      .match(/class="([^"]+)"/)?.[1]
      .split(/[^\w-]+/)
      .includes(css),
  )
  assert.ok(found, css)
  return found[0]
}
function key(el, attr) {
  const value = el.split(attr + '="{{')[1]?.split('}}"')[0]
  assert.ok(value, attr)
  return value.split('||')[0].split('.').at(-1)
}
const vendor = {
  // Admin also registers page visibility hooks for the admission desk.
  onShow: () => {},
  onHide: () => {},
  computed,
  watch,
  nextTickMP: nextTick,
  ref,
  unref,
  defineComponent: (c) => c,
  _export_sfc: (c) => c,
  p: (props) => props,
  e: (...parts) => Object.assign({}, ...parts),
  t: String,
  o: (callback) => callback,
  f: (items, render) => items.map(render),
  n: (cls) =>
    typeof cls === 'string'
      ? cls
      : Object.keys(cls)
          .filter((k) => cls[k])
          .join(' '),
}
function load(file, store) {
  const exports = {}
  let component
  const register = (c) => (component = c)
  const modules = {
    '../common/vendor.js': vendor,
    '../lib/store.js': store,
    '../lib/memberBadges.js': badges,
  }
  runInNewContext(read(file + '.js'), {
    exports,
    wx: { createComponent: register, createPage: register },
    require(id) {
      assert.ok(Object.hasOwn(modules, id), id)
      return modules[id]
    },
  })
  return component || exports
}
let badges
badges = load('lib/memberBadges')
const memberComponent = load('components/MemberName')
const editComponent = load('components/BadgeEditor')
const site = await runtimeSite()
const admin = weixinFixture(site)
const peer = weixinFixture(site)
const scope = effectScope()
try {
  assert.ok(await admin.store.login({ invite: site.code, name: '管理伙伴' }))
  const { invite } = await admin.store.act('invite')
  assert.ok(await peer.store.login({ invite, name: '湖边的邻居' }))
  await admin.store.refresh()
  let approve = false
  const store = { ...admin.store, confirm: async () => approve, toast() {} }
  const adminView = scope.run(() => load('pages/admin', store).setup({}))
  const members = () => adminView()[key(tag(page, 'member'), 'wx:for')]
  const edit = tag(page, 'badge-edit')
  const nameTag = page.match(/<member-name\b[^>]*>/)[0]
  const editorTag = page.match(/<badge-editor\b[^>]*>/)[0]
  const user = (row) => row[key(nameTag, 'u-p')].user
  const target = () => members().find((row) => user(row).id === peer.store.state.me.id)
  const owner = members().find((row) => user(row).id === admin.store.state.me.id)
  const visibleBadge = (person) => {
    const props = { user: person }
    const render = scope.run(() => memberComponent.setup(props))
    return render(props)[key(tag(name, 'member-badge'), 'wx:if')]
  }
  assert.equal(visibleBadge(user(owner)), '管理员')
  assert.equal(owner[key(edit, 'wx:if')], false)
  assert.equal(visibleBadge(user(target())), '')
  function open() {
    target()[key(edit, 'bindtap')]()
    const props = target()[key(editorTag, 'u-p')]
    let result
    const emit = (event, value) => {
      result = target()[key(editorTag, 'bind' + event)](value)
    }
    const render = scope.run(() => editComponent.setup(props, { emit }))
    return {
      view: () => render(props),
      async tap(css) {
        render(props)[key(tag(editor, css), 'bindtap')]()
        await result
        await nextTick()
      },
    }
  }
  const form = open()
  const input = key(tag(editor, 'badge-input'), 'bindinput')
  form.view()[input]({ detail: { value: '管\ufe0f理员' } })
  assert.ok(form.view()[key(tag(editor, 'badge-save'), 'disabled')])
  const preset = tag(editor, 'badge-preset')
  form.view()[key(preset, 'wx:for')][0][key(preset, 'bindtap')]()
  await form.tap('badge-save')
  assert.equal(visibleBadge(user(target())), '主理人')
  const editForm = open()
  editForm.view()[input]({ detail: { value: '山野领队' } })
  await editForm.tap('badge-save')
  const end = Date.now() + 8000
  while (peer.store.state.me.badge?.label !== '山野领队') {
    assert.ok(Date.now() < end, 'WeChat author did not receive the changed badge')
    await sleep(25)
  }
  const current = open()
  await current.tap('badge-remove')
  assert.equal(visibleBadge(user(target())), '山野领队')
  approve = true
  await current.tap('badge-remove')
  assert.equal(visibleBadge(user(target())), '')
  assert.equal(user(target()).role, 'member')
  assert.deepEqual([...admin.errors, ...peer.errors], [])
  console.log('PASS compiled WeChat administrator, reserved names, preset, rename, consent and revoke')
} finally {
  scope.stop()
  admin.close()
  peer.close()
  await site.close()
}
