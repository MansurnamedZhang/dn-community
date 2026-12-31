import { check } from './input.mjs'

// Validate self-contained MP4 files before storing them. This checks the container
// and sample boundaries, not whether every frame decodes on a particular device.
function valid(condition) {
  check(condition, '请选择完整的非分片 MP4 视频（H.264 或 HEVC）')
}

// All slices share the original Buffer, so chunk offsets can be checked against
// actual mdat payloads even with fast-start, multiple mdats or extended box sizes.
function boxes(data) {
  const result = []
  for (let offset = 0; offset < data.length; ) {
    const remaining = data.length - offset
    valid(remaining >= 8 && result.length < 1024)
    const type = data.toString('latin1', offset + 4, offset + 8)
    let size = data.readUInt32BE(offset) || remaining
    const header = size === 1 ? 16 : 8
    if (header === 16) {
      valid(remaining >= header && data.readUInt32BE(offset + 8) === 0)
      size = data.readUInt32BE(offset + 12)
    }
    valid(size >= header && size <= remaining)
    result.push({ type, data: data.subarray(offset + header, offset + size) })
    offset += size
  }
  return result
}

function required(items, name, min) {
  const data = items.find((box) => box.type === name)?.data
  valid(data && data.length >= min)
  return data
}

function records(data, width) {
  const count = data.readUInt32BE(4)
  valid(count && data.length === 8 + width * count)
  return count
}

function unitType(data, pos, length, hevc) {
  valid(length > (hevc ? 2 : 1) && (data[pos] & 0x80) === 0)
  if (hevc) {
    valid(data[pos + 1] & 7) // nuh_temporal_id_plus1
    return (data[pos] >> 1) & 63
  }
  const type = data[pos] & 31
  valid(type && type < 24)
  return type
}

// avc1/hvc1 carry parameter sets in the decoder configuration. avc3/hev1
// may instead carry them in the sample before the first coded picture.
function decoder({ type, data }) {
  valid(['avc1', 'avc3', 'hvc1', 'hev1'].includes(type))
  valid(data.length >= 78 && data.readUInt16BE(24) && data.readUInt16BE(26))
  const hevc = type === 'hvc1' || type === 'hev1'
  const config = boxes(data.subarray(78))
  const record = hevc ? required(config, 'hvcC', 23) : required(config, 'avcC', 7)
  const width = (record[hevc ? 21 : 4] & 3) + 1
  valid(record[0] === 1 && width !== 3)
  const missing = new Set(hevc ? [32, 33, 34] : [7, 8])
  let pos = hevc ? 23 : 6
  function readUnits(count, expected) {
    for (let i = 0; i < count; i++) {
      valid(pos + 2 <= record.length)
      const length = record.readUInt16BE(pos)
      pos += 2
      valid(pos + length <= record.length && unitType(record, pos, length, hevc) === expected)
      missing.delete(expected)
      pos += length
    }
  }
  if (hevc) {
    for (let i = 0; i < record[22]; i++) {
      valid(pos + 3 <= record.length)
      const expected = record[pos] & 63
      const count = record.readUInt16BE(pos + 1)
      pos += 3
      readUnits(count, expected)
    }
    valid(pos === record.length)
  } else {
    readUnits(record[5] & 31, 7)
    valid(pos < record.length)
    readUnits(record[pos++], 8)
  }
  if (type === 'avc1' || type === 'hvc1') valid(!missing.size)
  return { hevc, width, missing }
}

function checkUnits(file, start, end, { hevc, width, missing }) {
  let picture = false
  for (let pos = start; pos < end; ) {
    valid(pos + width < end)
    const length = file.readUIntBE(pos, width)
    pos += width
    valid(pos + length <= end)
    const type = unitType(file, pos, length, hevc)
    missing.delete(type)
    if (hevc ? type <= 9 || (type >= 16 && type <= 21) : type <= 5) {
      valid(!missing.size)
      picture = true
    }
    pos += length
  }
  valid(picture)
}

function checkSamples(table, media, file, budget) {
  const descriptions = required(table, 'stsd', 8)
  const formats = boxes(descriptions.subarray(8))
  valid(formats.length && descriptions.readUInt32BE(4) === formats.length)
  const decoders = formats.map(decoder)

  const sizes = required(table, 'stsz', 12)
  const fixed = sizes.readUInt32BE(4)
  const total = sizes.readUInt32BE(8)
  valid(total > 0 && total <= file.length && sizes.length === 12 + (fixed ? 0 : 4 * total))
  const times = required(table, 'stts', 8)
  const runs = records(times, 8)
  let timed = 0
  for (let i = 0; i < runs; i++) timed += times.readUInt32BE(8 + i * 8)
  valid(timed === total)

  const mapping = required(table, 'stsc', 8)
  const rows = records(mapping, 12)
  const wide = table.some((box) => box.type === 'co64')
  const offsets = required(table, wide ? 'co64' : 'stco', 8)
  const count = records(offsets, wide ? 8 : 4)
  // Each mapping row describes a contiguous run of chunks (1-based indices).
  let sample = 0
  for (let row = 0; row < rows; row++) {
    const pos = 8 + row * 12
    const first = mapping.readUInt32BE(pos)
    const perChunk = mapping.readUInt32BE(pos + 4)
    const format = mapping.readUInt32BE(pos + 8)
    const next = row + 1 < rows ? mapping.readUInt32BE(pos + 12) : count + 1
    valid((row || first === 1) && next > first && next <= count + 1)
    valid(perChunk && format && format <= formats.length)
    for (let chunk = first; chunk < next; chunk++) {
      valid(sample + perChunk <= total)
      const index = 8 + (chunk - 1) * (wide ? 8 : 4)
      if (wide) valid(offsets.readUInt32BE(index) === 0)
      const offset = offsets.readUInt32BE(index + (wide ? 4 : 0))
      const payload = media.find(({ start, end }) => offset >= start && offset < end)
      valid(payload)
      let cursor = offset
      for (let i = sample; i < sample + perChunk; i++) {
        const length = fixed || sizes.readUInt32BE(12 + i * 4)
        budget.remaining -= length
        valid(length > 0 && cursor + length <= payload.end && budget.remaining >= 0)
        checkUnits(file, cursor, cursor + length, decoders[format - 1])
        cursor += length
      }
      sample += perChunk
    }
  }
  valid(sample === total)
}

export function validateMp4(file) {
  const root = boxes(file)
  valid(!root.some(({ type }) => type === 'moof'))
  const brands = required(root, 'ftyp', 8)
  valid(brands.length % 4 === 0 && brands.length <= 4096)
  const mp4 = /^(?:isom|iso[2-9]|mp4[12]|avc1|hvc1|hev1|M4V |MSNV|F4V )$/
  let compatible = false
  for (let i = 0; i < brands.length; i += 4)
    if (i !== 4 && mp4.test(brands.toString('latin1', i, i + 4))) compatible = true
  valid(compatible)
  const media = root
    .filter(({ type }) => type === 'mdat')
    .map(({ data }) => {
      const start = data.byteOffset - file.byteOffset
      return { start, end: start + data.length }
    })
  valid(media.length && media.length <= 32)
  const movie = boxes(required(root, 'moov', 8))
  valid(!movie.some(({ type }) => type === 'mvex'))
  required(movie, 'mvhd', 100)
  // Bound sample parsing work even if many tracks point at the same bytes.
  const budget = { remaining: file.length }
  let video = false
  for (const track of movie.filter(({ type }) => type === 'trak')) {
    const parts = boxes(track.data)
    required(parts, 'tkhd', 84)
    const mdia = boxes(required(parts, 'mdia', 8))
    const handler = required(mdia, 'hdlr', 24)
    if (handler.toString('latin1', 8, 12) !== 'vide') continue
    required(mdia, 'mdhd', 24)
    const info = boxes(required(mdia, 'minf', 8))
    checkSamples(boxes(required(info, 'stbl', 8)), media, file, budget)
    video = true
  }
  valid(video)
}
