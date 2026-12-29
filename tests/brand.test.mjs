import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openapi } from '../server/agent-spec.mjs'
import { externalCard } from '../src/lib/shareTarget.ts'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('网页、安装入口和接口文档使用产品名，说明保留完整社区名', () => {
  const manifest = JSON.parse(read('src/manifest.json'))
  assert.equal(manifest.name, 'DN营里见')
  assert.equal(manifest.h5.title, manifest.name)
  assert.match(manifest.description, /杭州创营 OPC 社区/)
  const html = read('index.html')
  assert.match(html, /<title>DN营里见<\/title>/)
  assert.match(html, /name="apple-mobile-web-app-title" content="DN营里见"/)
  assert.equal(openapi('https://community.example.invalid').info.title, manifest.name)
})

test('分享卡片标明产品，默认卡片同时标明社区，均使用固定公开封面', () => {
  const fallback = externalCard()
  assert.equal(fallback.title, 'DN营里见｜杭州创营 OPC 社区')
  assert.equal(fallback.imageUrl, '/static/art/lake-thumb.png')
  assert.deepEqual(externalCard({ kind: 'chat', id: 'hidden' }), fallback)
  for (const [kind, cover] of Object.entries({
    event: 'lake',
    topic: 'studio',
    note: 'coffee',
    listing: 'coffee',
  })) {
    const card = externalCard({ kind, id: 'example' })
    assert.match(card.title, /^DN营里见｜/)
    assert.equal(card.imageUrl, '/static/art/' + cover + '-thumb.png')
  }
})
