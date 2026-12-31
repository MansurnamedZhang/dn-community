import assert from 'node:assert/strict'

// Silent, changing color bars. Regenerate with FFmpeg, no encoder required at test time.
// ffmpeg -f lavfi -i "smptebars=size=160x90:rate=12:duration=2" -vf "hue=H=PI/2*floor(t*2)" -an -c:v libx264 -profile:v baseline -crf 32 -pix_fmt yuv420p -movflags +faststart clip.mp4
export const clip = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAOIbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAA' +
    'AQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAgAAArN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAA' +
    'AAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAIr' +
    'bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAwAAAAYABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRl' +
    'b0hhbmRsZXIAAAAB1m1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAA' +
    'AQAAAZZzdGJsAAAAvnN0c2QAAAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAA' +
    'AAABFUxhdmM2Mi4xMS4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBQsAK/+EAHGdCwArZAo35MBagQECoAAAD' +
    'AAgAAAMAwHiRMkABAAVoy4GSyAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAACqwAAAAAAAAABhzdHRzAAAAAAAAAAEA' +
    'AAAYAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAYAAAAAQAAAHRzdHN6AAAAAAAAAAAA' +
    'AAAYAAAEcwAAABgAAAAWAAAADAAAAAoAAAAKAAABxgAAABQAAAAKAAAACgAAAAoAAAAKAAABvAAAABsAAAAKAAAACgAAAAoA' +
    'AAAKAAABrAAAABEAAAANAAAACgAAAAwAAAAKAAAAFHN0Y28AAAAAAAAAAQAAA7gAAABhdWR0YQAAAFltZXRhAAAAAAAAACFo' +
    'ZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYyLjMuMTAw' +
    'AAAACGZyZWUAAAq0bWRhdAAAAnEGBf//bdxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAt' +
    'IEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94' +
    'MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4' +
    'IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVs' +
    'bGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhy' +
    'ZWFkcz0zIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0w' +
    'IGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlp' +
    'bnRfbWluPTEyIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNy' +
    'Zj0zMi4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAB' +
    '+mWIhA7yYoAAiVREEgOF+IAAYAsRURBKKAbRGKAAIUscAARnI4AAizxEEgOF+IAAYAsRURBKKbRGKAAISccAARnI4AAkGREE' +
    'gOF+IAAYAsRURBKKbRGKAAIT8cAARnI4AAiz109PT09PT09PT109PT09PT09PT//x+C0FWKAATxAEiKsHhmQeGZ00xceEQBP' +
    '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' +
    'r0kAAAAGQZrgM8Hs',
  'base64',
)

export const videoUrl = (data) => 'data:video/mp4;base64,' + data.toString('base64')
export const post = {
  type: 'createVideoPost',
  clientPostId: 'video_1234567890',
  kind: 'topic',
  topicType: 'feedback',
  title: '投影仪色彩测试',
  category: '日常闲聊',
  body: '请检查彩条变化',
  images: [
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  ],
  video: videoUrl(clip),
}

export function apiClient(origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  return async (path, data, token, status = 200) => {
    const response = await fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(data),
    })
    const result = await response.json()
    assert.equal(response.status, status, result.error || path)
    return result
  }
}

export function media(origin, path, headers = {}, method = 'GET') {
  return fetch(origin + path, { method, headers, signal: AbortSignal.timeout(5000), redirect: 'error' })
}

export async function checkPlayback(origin, path, headers = {}) {
  assert.match(path, /^\/api\/images\/[a-f0-9]{48}\?access=\d+\.[a-f0-9]{64}&video=1$/)
  const size = clip.length
  const get = (Range) => media(origin, path, { ...headers, Range })
  for (const [range, start, end] of [
    ['bytes=0-1', 0, 1],
    ['bytes=64-255', 64, 255],
    ['bytes=-24', size - 24, size - 1],
    ['bytes=168-', 168, size - 1],
    ['bytes=2000-9999', 2000, size - 1],
  ]) {
    const response = await get(range)
    assert.equal(response.status, 206, range)
    assert.equal(response.headers.get('content-type'), 'video/mp4')
    assert.equal(response.headers.get('accept-ranges'), 'bytes')
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${size}`)
    assert.equal(response.headers.get('content-length'), String(end - start + 1))
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), clip.subarray(start, end + 1))
  }
  for (const range of ['bytes=' + size + '-', 'bytes=20-10', 'bytes=-0', 'bytes=0-1,20-21']) {
    const outside = await get(range)
    assert.equal(outside.status, 416, range)
    assert.equal(outside.headers.get('content-range'), 'bytes */' + size)
  }
  for (const extra of [{}, { Range: 'bytes=0-1' }, { Range: 'bytes=' + size + '-' }]) {
    const head = await media(origin, path, { ...headers, ...extra }, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), String(size))
    assert.equal(head.headers.get('content-range'), null)
    assert.equal((await head.arrayBuffer()).byteLength, 0)
  }
}

// Append a valid ISO BMFF free-space box. Leave all original sample offsets intact.
export function paddedClip(size) {
  const box = Buffer.alloc(size - clip.length)
  box.writeUInt32BE(box.length)
  box.write('free', 4)
  for (let i = 8; i < box.length; i++) box[i] = i % 251
  return Buffer.concat([clip, box])
}

export async function checkVideoLimit(origin, send) {
  const input = { ...post, clientPostId: 'limit_1234567890' }
  const limit = 5 * 1024 * 1024
  const size = limit - Buffer.from(post.images[0].split(',')[1], 'base64').length
  await send({ ...input, images: [], video: videoUrl(paddedClip(limit + 1)) }, 413)
  await send({ ...input, video: videoUrl(paddedClip(size + 1)) }, 413)
  const data = paddedClip(size)
  const { state, entryId } = await send({ ...input, video: videoUrl(data) })
  const path = state.entries.find((entry) => entry.id === entryId).video
  for (const start of [0, 524287, 524288, size - 2]) {
    const probe = await media(origin, path, { Range: `bytes=${start}-${start + 1}` })
    assert.equal(probe.status, 206)
    assert.deepEqual(Buffer.from(await probe.arrayBuffer()), data.subarray(start, start + 2))
  }
  const result = await media(origin, path, { Range: 'bytes=524270-1048600' })
  assert.equal(result.status, 206)
  assert.equal(result.headers.get('content-range'), 'bytes 524270-1048600/' + size)
  assert.ok(Buffer.from(await result.arrayBuffer()).equals(data.subarray(524270, 1048601)))
  const full = await media(origin, path)
  assert.equal(full.status, 200)
  assert.ok(Buffer.from(await full.arrayBuffer()).equals(data))
}
