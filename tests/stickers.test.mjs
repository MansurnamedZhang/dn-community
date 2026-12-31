import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  readSticker,
  stickerPacks,
  commentParts,
  makeComment,
  commentLength,
  commentSummary,
} from '../src/lib/stickers.ts'

test('两组表情的 36 个独立短码只指向聊天分包中的对应图片', () => {
  assert.deepEqual(
    stickerPacks.map((pack) => pack.items.length),
    [18, 18],
  )
  const codes = new Set()
  for (const [index, pack] of stickerPacks.entries()) {
    for (const [position, sticker] of pack.items.entries()) {
      const key = (index ? 'b' : 'a') + String(position + 1).padStart(2, '0')
      assert.equal(sticker.src, '/room/static/stickers/' + key + '.png')
      assert.equal(sticker.wide, Boolean(index))
      assert.match(sticker.code, /^\[表情·(?:营宝儿|见见|DN)·[^·\]]{1,10}\]$/)
      codes.add(sticker.code)
      assert.equal(readSticker(sticker.code), sticker)
      const bytes = readFileSync(new URL('../src' + sticker.src, import.meta.url))
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], index ? [352, 176] : [256, 256])
    }
  }
  assert.equal(codes.size, 36)
  assert.equal(readSticker('[表情·营宝儿·马上到]')?.id, 'a07')
  assert.equal(readSticker('[表情·见见·晚安]')?.id, 'a18')
  assert.equal(readSticker('[表情·DN·笑出声]')?.id, 'b01')
})

test('嵌入文字、未知短码和任意路径都按普通文字展示', () => {
  for (const body of [
    '哈哈[表情·DN·笑出声]',
    '[表情·DN·笑出声]!',
    '[表情·DN·笑出声]\n',
    '[表情·DN·未知款]',
    '[表情·DN·../a01.png]',
    '[表情·DN·https://example.invalid/x.png]',
    '/room/static/stickers/b01.png',
    '__proto__',
    'constructor',
    '',
  ])
    assert.equal(readSticker(body), undefined)
})

test('评论可单发表情或图文同发，旧端仍能显示原文，聊天匹配规则不变', () => {
  for (const { items } of stickerPacks) {
    for (const { code, label } of items) {
      assert.equal(makeComment('  ', code), code)
      assert.deepEqual(commentParts(code), { text: '', code })
      const text = '周六见！\n我也参加🧋'
      const body = makeComment(' ' + text + '\n', code)
      assert.equal(body, text + '\n' + code)
      assert.deepEqual(commentParts(body), { text, code })
      assert.equal(commentSummary(body), text + ' [表情] ' + label)
      assert.equal(readSticker(body), undefined)
      const limit = '🧋'.repeat(499 - [...code].length)
      assert.equal(commentLength(limit, code), 500)
      assert.equal(commentLength(limit + '哈', code), 501)
    }
  }
})

test('评论只渲染完整的白名单末行，未知短码、内嵌标记及链接保留文字', () => {
  for (const text of [
    '内嵌[表情·见见·谢谢啦]',
    '[表情·见见·谢谢啦]在开头',
    'hello\n[表情·DN·未知款]',
    '[表情·DN·../a01.png]',
    '[表情·见见·https://example.invalid/a.png]',
    '__proto__',
    '',
  ]) {
    assert.deepEqual(commentParts(text), { text, code: '' })
    assert.equal(makeComment(text, 'unknown'), text)
    assert.equal(commentSummary(text), text)
  }
  const code = '[表情·见见·谢谢啦]'
  assert.deepEqual(commentParts(code + '\n' + code), { text: code, code })
})
