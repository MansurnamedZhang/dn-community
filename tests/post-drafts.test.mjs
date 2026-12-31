import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { clip } from './post-video-fixture.mjs'
import { buildSync } from 'esbuild'
import * as vue from 'vue'

// Run the real page setup with in-memory storage, mocked lifecycle and controlled transport.
const source = readFileSync(new URL('../src/pages/write.vue', import.meta.url), 'utf8')
const setup = source.split('<script setup lang="ts">')[1].split('</script>')[0]
const code = buildSync({
  stdin: {
    contents:
      setup.replace("'@/lib/store'", "'mock-store'") +
      '\nexport { title, body, category, topicType, kind, paths, selectKind, previewPost, postPreview, savePost, restorePost, clearPost, postKey, pendingKey, recoveryPost, localPost, postAttempt, publish, checkPost, postLocked, postNotice, discard, busy,appendMedia,clipPath,mediaNotice,discardClip }',
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  alias: { '@': fileURLToPath(new URL('../src/', import.meta.url)) },
  external: ['vue', '@dcloudio/uni-app', 'mock-store', '*.vue'],
  format: 'cjs',
  bundle: true,
  write: false,
}).outputFiles[0].text

function page(storage = new Map(), { id = 'me', shared = true, kind = 'topic', tools = true } = {}) {
  const state = vue.reactive({ topicTools: tools, me: { id, active: true }, entries: [] })
  const hooks = {}
  const stack = [{}]
  const redirects = []
  const store = {
    state,
    apiBase: 'demo',
    isShared: vue.ref(shared),
    now: vue.ref(Date.now()),
    confirm: async () => true,
    toast() {},
    refresh: async () => true,
  }
  const module = {}
  runInNewContext(code, {
    module,
    URL,
    Blob,
    getCurrentPages: () => stack,
    window: { addEventListener() {}, removeEventListener() {} },
    uni: {
      getStorageSync: (key) => storage.get(key),
      setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: (key) => storage.delete(key),
      arrayBufferToBase64: (data) => Buffer.from(data).toString('base64'),
      pageScrollTo() {},
      redirectTo: ({ url }) => redirects.push(url),
    },
    require: (name) =>
      ({
        vue,
        'mock-store': store,
        '@dcloudio/uni-app': {
          onLoad(fn) {
            hooks.load = fn
          },
          onHide(fn) {
            hooks.hide = fn
          },
          onUnload(fn) {
            hooks.unload = fn
          },
        },
      })[name],
  })
  hooks.load({ kind, topicType: 'help', category: encodeURIComponent('邻里互助') })
  return { ...module.exports, hooks, storage, store, redirects }
}

test('双模式保留分类、图文和用途，预览不提交，草稿隔离账号和环境且不落盘图片', async () => {
  const p = page()
  p.title.value = '打印'
  p.body.value = '明天哪里能印图？'
  p.paths.value.push('blob:hidden')
  p.selectKind('note')
  p.previewPost(true)
  assert.equal(p.postPreview.value, true)
  assert.equal(p.paths.value.length, 1)
  assert.equal(p.storage.size, 0)
  p.previewPost(false)
  p.hooks.unload()
  assert.equal(p.postKey.value, 'dn-event-v1:["demo",true,"me"]:post:draft')
  assert.doesNotMatch(p.storage.get(p.postKey.value), /blob:|hidden/)
  assert.equal(page(p.storage, { id: 'other' }).localPost.value, undefined)
  assert.equal(page(p.storage, { shared: false }).localPost.value, undefined)
  const back = page(p.storage)
  await back.restorePost()
  assert.equal(back.kind.value, 'note')
  assert.equal(back.category.value, '邻里互助')
  assert.equal(back.title.value, '打印')
  assert.equal(back.body.value, '明天哪里能印图？')
  assert.equal(back.paths.value.length, 0)
  assert.match(back.postNotice.value, /重新添加 1 张/)
  back.selectKind('topic')
  assert.equal(back.topicType.value, 'help')
  await back.clearPost()
  back.hooks.unload()
  assert.equal(p.storage.size, 0)
})

test('无标题动态防连点，超时按本人发布标识核对，成功后移除文字草稿', async () => {
  const p = page(undefined, { kind: 'note' })
  p.body.value = '我到了'
  let writes = 0
  p.store.act = async (type, input) => {
    writes++
    assert.equal(type, 'create')
    assert.equal(input.title, '')
    assert.match(input.clientPostId, /^[a-zA-Z0-9_-]{16,80}$/)
    p.store.refresh = async () => {
      p.store.state.entries = ['other', 'me'].map((authorId) => ({
        authorId,
        id: authorId,
        clientPostId: input.clientPostId,
      }))
      return true
    }
    return null
  }
  await Promise.all([p.publish(), p.publish()])
  assert.equal(writes, 1)
  assert.deepEqual(p.redirects, ['/pages/detail?id=me'])
  assert.equal(p.storage.size, 0)
})

test('未确认时锁定，明确拒绝后保留文字，原稿重试沿用标识，修改内容或图片后换标识', async () => {
  const p = page()
  p.title.value = '互助'
  p.body.value = '求推荐'
  const ids = []
  p.store.act = async (type, input, reject) => {
    assert.equal(type, 'createTopic')
    ids.push(input.clientPostId)
    reject(ids.length === 1 ? 408 : 400)
    return null
  }
  await p.publish()
  assert.equal(p.postLocked.value, true)
  await p.publish()
  assert.equal(ids.length, 1)
  await p.checkPost()
  await p.publish()
  assert.equal(p.postLocked.value, false)
  assert.equal(ids[0], ids[1])
  p.body.value = '有彩印吗'
  await p.publish()
  assert.notEqual(ids[1], ids[2])
  p.paths.value.push('wxfile://demo')
  await p.publish()
  assert.notEqual(ids[2], ids[3])
  assert.equal(p.localPost.value.body, '有彩印吗')
  assert.deepEqual(p.redirects, [])
})

test('旧服务超时不自动重发，离开后恢复仍需核对', async () => {
  const p = page(undefined, { tools: false })
  p.title.value = '请问'
  p.body.value = '哪里能打印'
  p.store.act = async (_, input) => {
    assert.equal('clientPostId' in input, false)
    return null
  }
  await p.publish()
  p.hooks.unload()
  const next = page(p.storage, { tools: false })
  next.store.confirm = async () => false
  await next.restorePost()
  assert.equal(next.postLocked.value, true)
  assert.equal(next.body.value, p.body.value)
  assert.deepEqual(next.redirects, [])
})

test('旧页离开后收到成功回执，不跳转也不清除其他页面的新稿', async () => {
  const p = page()
  p.title.value = '旧稿'
  p.body.value = '原文'
  const wait = Promise.withResolvers()
  p.store.act = () => wait.promise
  const sending = p.publish()
  p.hooks.unload()
  const next = page(p.storage)
  next.body.value = '新内容'
  await next.savePost()
  wait.resolve({ entryId: 'old' })
  await sending
  assert.deepEqual(p.redirects, [])
  assert.equal(page(p.storage).localPost.value.body, '新内容')
})

test('同页修改后首次恢复成功，稳定编号随内容变更而更新', async () => {
  const p = page()
  p.title.value = '答疑'
  p.body.value = '原始文字'
  await p.savePost()
  const old = p.localPost.value.attempt.id
  p.body.value = '临时编辑'
  await p.restorePost()
  assert.equal(p.body.value, '原始文字')
  assert.equal(p.postAttempt.value.id, old)
  await p.savePost()
  assert.equal(p.localPost.value.attempt.id, old)
  p.body.value = '正式编辑'
  await p.savePost()
  assert.notEqual(p.localPost.value.attempt.id, old)
})

test('其他页面已保存新稿时，旧页停止发送和自动保存，不覆盖新版', async () => {
  const p = page()
  p.title.value = '待确认'
  p.body.value = '旧版本'
  await p.savePost()
  const newer = page(p.storage)
  await newer.restorePost()
  newer.body.value = '另一页的最新稿件'
  await newer.savePost()
  const saved = p.storage.get(p.postKey.value)
  let checks = 0
  p.store.act = () => assert.fail('草稿变化后禁止直接提交旧稿')
  p.store.refresh = async () => {
    checks++
    return true
  }
  await p.publish()
  assert.equal(checks, 1)
  assert.equal(p.busy.value, false)
  assert.match(p.postNotice.value, /核对/)
  p.hooks.unload()
  assert.equal(p.storage.get(p.postKey.value), saved)
  assert.equal(p.storage.size, 1)
})

test('两页恢复同一份稿件，第二页遇到在途或已完成的提交时只核对不重发', async () => {
  const initial = page()
  initial.title.value = '同时打开'
  initial.body.value = '仅一份'
  await initial.savePost()
  const first = page(initial.storage)
  const second = page(initial.storage)
  const third = page(initial.storage)
  await Promise.all([first.restorePost(), second.restorePost(), third.restorePost()])
  const id = initial.localPost.value.attempt.id
  assert.equal(first.postAttempt.value.id, id)
  assert.equal(second.postAttempt.value.id, id)
  const wait = Promise.withResolvers()
  first.store.act = (_, input) => {
    assert.equal(input.clientPostId, id)
    return wait.promise
  }
  second.store.act = third.store.act = () => assert.fail('不应发送第二次请求')
  const sending = first.publish()
  await second.publish()
  assert.equal(second.busy.value, false)
  assert.equal(second.recoveryPost.value.attempt.id, id)
  assert.equal(second.recoveryPost.value.attempt.pending, true)
  wait.resolve({ entryId: 'created' })
  await sending
  assert.equal(initial.storage.size, 0)
  third.store.refresh = async () => {
    third.store.state.entries = [{ authorId: 'me', id: 'created', clientPostId: id }]
    return true
  }
  await third.publish()
  assert.deepEqual(third.redirects, ['/pages/detail?id=created'])
  await second.publish()
  assert.equal(initial.storage.size, 0)
})

test('未打开的普通草稿与待核对记录独立，恢复优先核对，只清理对应提交', async () => {
  const original = page()
  original.title.value = '保留原稿'
  original.body.value = '晚点再写'
  await original.savePost()
  const { storage } = original
  const raw = storage.get(original.postKey.value)
  const fresh = page(storage, { kind: 'note' })
  fresh.body.value = '现在要发'
  fresh.paths.value.push('wxfile://private')
  let id
  fresh.store.act = async (_, input) => {
    id = input.clientPostId
    return null
  }
  fresh.store.refresh = async () => false
  await fresh.publish()
  fresh.hooks.unload()
  assert.equal(storage.get(original.postKey.value), raw)
  assert.equal(storage.size, 2)
  assert.equal(fresh.pendingKey.value, 'dn-event-v1:["demo",true,"me"]:post:pending')
  assert.doesNotMatch(storage.get(fresh.pendingKey.value), /wxfile|private/)
  assert.equal(page(storage, { id: 'other' }).recoveryPost.value, undefined)
  assert.equal(page(storage, { shared: false }).recoveryPost.value, undefined)
  const next = page(storage)
  assert.equal(next.recoveryPost.value.attempt.id, id)
  next.store.refresh = async () => false
  await next.restorePost()
  assert.equal(next.body.value, '现在要发')
  assert.equal(next.postLocked.value, true)
  next.store.refresh = async () => {
    next.store.state.entries = [{ authorId: 'me', id: 'found', clientPostId: id }]
    return true
  }
  await next.checkPost()
  assert.deepEqual(next.redirects, ['/pages/detail?id=found'])
  assert.equal(storage.size, 1)
  assert.equal(storage.get(original.postKey.value), raw)
})

test('发布和自动核对期间账号或环境切换，旧请求均释放忙碌状态且不操作新账号草稿', async () => {
  for (const duringRead of [false, true]) {
    const p = page(undefined, { kind: 'note' })
    p.body.value = '旧账号的提交'
    const wait = Promise.withResolvers()
    const started = Promise.withResolvers()
    const pause = () => {
      started.resolve()
      return wait.promise
    }
    p.store.act = duringRead ? async () => null : pause
    p.store.refresh = pause
    const sending = p.publish()
    await started.promise
    const previousKey = p.pendingKey.value
    if (duringRead) p.store.isShared.value = false
    else p.store.state.me.id = 'new'
    await vue.nextTick()
    wait.resolve(duringRead ? true : { entryId: 'old' })
    await sending
    assert.equal(p.busy.value, false)
    assert.equal(p.postLocked.value, false)
    assert.equal(p.recoveryPost.value, undefined)
    assert.deepEqual(p.redirects, [])
    assert.deepEqual([...p.storage.keys()], [previousKey])
  }
})

test('视频请求尚未返回就离开页面，明确失败仍保留补传提醒，不保存视频内容', async () => {
  const p = page(undefined, { kind: 'note' })
  p.store.state.videoPosts = true
  p.body.value = '看看本周演示'
  const sample = new File([clip], 'window.mp4', { type: 'video/mp4' })
  await p.appendMedia([sample])
  assert.match(p.clipPath.value, /^blob:/)
  let reject
  p.store.act = async (type, data, onRejected) => {
    assert.equal(type, 'createVideoPost')
    assert.match(data.video, /^data:video\/mp4;base64,/)
    await new Promise((done) => (reject = done))
    onRejected(400)
    return null
  }
  const result = p.publish()
  p.hooks.unload()
  reject()
  await result
  const raw = p.storage.get(p.postKey.value)
  assert.equal(JSON.parse(raw).hasVideo, true)
  assert.doesNotMatch(raw, /blob:|base64|wxfile:/)
  const next = page(p.storage)
  await next.restorePost()
  assert.match(next.postNotice.value, /1 段视频/)
  next.store.confirm = async () => false
  next.store.act = () => assert.fail('未确认不能遗漏视频发布')
  await next.publish()
  assert.equal(next.busy.value, false)
})

test('截断视频和旧版服务不接受视频，损坏的本机待核记录不会阻塞新发布', async () => {
  const p = page(undefined, { kind: 'note' })
  const f = new File([clip], 'test.mp4', { type: 'video/mp4' })
  await p.appendMedia([f])
  assert.ok(!p.clipPath.value)
  assert.match(p.mediaNotice.value, /不支持视频/)
  p.store.state.videoPosts = true
  await p.appendMedia([new File([clip.subarray(0, 32)], 'bad.mp4', { type: 'video/mp4' })])
  assert.ok(!p.clipPath.value)
  assert.match(p.mediaNotice.value, /MP4/)
  p.storage.set(p.pendingKey.value, '{incomplete')
  p.body.value = '新内容'
  let count = 0
  p.store.act = async (type) => {
    count++
    assert.equal(type, 'create')
    return { entryId: 'new' }
  }
  await p.publish()
  assert.equal(count, 1)
  assert.equal(p.storage.size, 0)
})
