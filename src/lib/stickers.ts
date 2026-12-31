// These exact codes are stored as ordinary chat and comment text. Never reuse one for
// a different picture. Older clients and moderation tools can read it as-is.
function sticker(id: string, character: '营宝儿' | '见见' | 'DN', label: string) {
  return {
    id,
    label,
    code: '[表情·' + character + '·' + label + ']',
    wide: character === 'DN',
    src: '/room/static/stickers/' + id + '.png',
  }
}

export const stickerPacks = [
  {
    name: '营宝儿和见见',
    items: [
      sticker('a01', '营宝儿', '今晚谁来'),
      sticker('a02', '营宝儿', '搞定啦'),
      sticker('a03', '营宝儿', '电量告急'),
      sticker('a04', '见见', '算我一个'),
      sticker('a05', '见见', '有点东西'),
      sticker('a06', '见见', '给你续上'),
      sticker('a07', '营宝儿', '马上到'),
      sticker('a08', '营宝儿', '收到'),
      sticker('a09', '营宝儿', '开饭啦'),
      sticker('a10', '见见', '我到了'),
      sticker('a11', '见见', '谢谢啦'),
      sticker('a12', '见见', '探个头'),
      sticker('a13', '营宝儿', '抱抱'),
      sticker('a14', '营宝儿', '加油'),
      sticker('a15', '营宝儿', '对不起'),
      sticker('a16', '见见', '有点尬'),
      sticker('a17', '见见', '晕了'),
      sticker('a18', '见见', '晚安'),
    ],
  },
  {
    name: '橙红 D 和蓝色 N',
    items: [
      sticker('b01', 'DN', '笑出声'),
      sticker('b02', 'DN', '你也没看懂'),
      sticker('b03', 'DN', '懂你'),
      sticker('b04', 'DN', '沉默是金'),
      sticker('b05', 'DN', '笑到飙泪'),
      sticker('b06', 'DN', '一起掉线'),
      sticker('b07', 'DN', '太棒了'),
      sticker('b08', 'DN', '眼神确认'),
      sticker('b09', 'DN', '冲呀'),
      sticker('b10', 'DN', '糟了'),
      sticker('b11', 'DN', '大哭'),
      sticker('b12', 'DN', '稳了'),
      sticker('b13', 'DN', '有主意了'),
      sticker('b14', 'DN', '好耶'),
      sticker('b15', 'DN', '贴贴'),
      sticker('b16', 'DN', '转晕了'),
      sticker('b17', 'DN', '拼了'),
      sticker('b18', 'DN', '没电了'),
    ],
  },
]

// Only bundled images are addressable. A URL or an unknown code stays text.
const byCode = new Map(stickerPacks.flatMap((pack) => pack.items.map((item) => [item.code, item] as const)))
export function readSticker(body: string) {
  return byCode.get(body)
}

// A comment may include one sticker on its own final line. Older clients,
// notifications and reports can always show the original human-readable code.
// Do not interpret a code embedded in prose, a URL or a user-supplied path.
export function commentParts(body: string) {
  const start = body.lastIndexOf('\n') + 1
  const item = readSticker(body.slice(start))
  return item ? { text: start ? body.slice(0, start - 1) : '', code: item.code } : { text: body, code: '' }
}

export function makeComment(text: string, code: string) {
  const body = text.trim()
  if (!readSticker(code)) return body
  return body ? body + '\n' + code : code
}

// Match the server's code point count, including the separator and saved code.
export function commentLength(text: string, code: string) {
  return [...makeComment(text, code)].length
}

export function commentSummary(body: string) {
  const { text, code } = commentParts(body)
  return code ? [text, '[表情] ' + readSticker(code)!.label].filter(Boolean).join(' ') : body
}
