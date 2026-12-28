import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  cardText,
  readShareText,
  webShareUrl,
  parseTarget,
  compactPreview,
  resumeShare,
  sharePath,
  sharedDetailPath,
  externalCard,
} from '../src/lib/shareTarget.ts'
const host = 'https://community.example.invalid'
const id = 'event_id-123'
test('四类分享只携带类型和标识，使用固定配图且没有个人信息', () => {
  for (const kind of ['event', 'topic', 'note', 'listing']) {
    const target = { kind, id }
    const withPrivate = {
      ...target,
      invite: 'not public',
      title: 'private title',
      contact: 'private handle',
      payNote: 'private instructions',
      images: ['/api/images/private?access=secret'],
    }
    const card = externalCard(withPrivate)
    assert.equal(card.path, '/pages/share?kind=' + kind + '&id=' + id)
    assert.equal(webShareUrl(withPrivate, host), host + '/#' + card.path)
    assert.match(card.imageUrl, /^\/static\/art\/[a-z]+-thumb\.png$/)
    assert.ok(readFileSync(new URL('../src' + card.imageUrl, import.meta.url)).length > 100)
    assert.doesNotMatch(
      JSON.stringify([card, cardText(withPrivate, host)]),
      /secret|private|access=|invite|public/,
    )
    assert.deepEqual(readShareText(cardText(target, host), host), target)
    assert.deepEqual(readShareText(cardText(target, ''), host), target)
    assert.deepEqual(readShareText(webShareUrl(target, host), host), target)
    const preview = cardText({ kind, id: 'a'.repeat(36) }, host).slice(0, 72)
    assert.match(compactPreview(preview, host), /^\[.+卡片\]$/)
  }
})
test('外站、拼接的消息和非内容页面均不可变成可点击卡片', () => {
  const target = { id, kind: 'event' }
  const card = cardText(target, host)
  const url = webShareUrl(target, host)
  for (const invalid of [
    card + '\n',
    card + '&code=foo',
    card.replace(host, host + '.example.invalid'),
    card.replace(host, host + '.example.invalid').slice(0, 72),
    '【活动分享】\n活动下周再约',
    card.replace('活动', '话题'),
    url.replace('https', 'http'),
    'visit ' + url,
    'https://elsewhere.invalid/' + url,
    url + '#redirect',
    url.replace('share', 'chat'),
    url.replace('event', 'direct'),
    url + '%2f',
    '手写消息',
  ]) {
    assert.equal(readShareText(invalid, host), undefined)
    assert.equal(compactPreview(invalid, host), invalid)
  }
  for (const value of ['..', '?id=1', id + '&next=other', '/', '%2f', '', null, {}, 42, 'a'.repeat(81), '\n'])
    assert.equal(parseTarget('listing', value), undefined)
  for (const kind of ['chat', 'account', '__proto__', 'login', null, false])
    assert.equal(parseTarget(kind, id), undefined)
  assert.equal(externalCard({ kind: 'chat', id }).path, '/pages/index')
})
test('仅合法分享详情允许登录后恢复，忽略任意 next 参数', () => {
  for (const kind of ['event', 'listing', 'topic', 'note']) {
    const t = { id, kind }
    for (const from of ['share', 'card']) {
      const [route, query] = sharedDetailPath(t, from).slice(1).split('?')
      const opts = Object.fromEntries(new URLSearchParams(query))
      assert.equal(opts.from, from)
      assert.equal(resumeShare(route, { ...opts, next: '//external.invalid' }), sharePath(t))
      assert.equal(resumeShare('pages/chat', opts), undefined)
      assert.equal(resumeShare(route, { ...opts, from: 'normal' }), undefined)
      assert.equal(resumeShare(route, { ...opts, kind: 'admin' }), undefined)
      assert.equal(resumeShare(kind === 'listing' ? 'pages/detail' : 'pages/listing', opts), undefined)
    }
  }
})
