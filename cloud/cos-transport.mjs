import { createHash, createHmac } from 'node:crypto'
import { imageOrigin } from '../src/lib/imageOrigin.ts'

// Matches server/input.mjs and imageCdn.ts: both upper bounds are exclusive.
const byteLimit = 1.5 * 1024 ** 2 + 28
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value)
const hmac = (key, value) => createHmac('sha1', key).update(value).digest('hex')

function objectPath(id) {
  if (!matches(id, /^[0-9a-f]{48}$/)) throw new Error('Invalid image object')
  return `/dn-v1/${id}.bin`
}

// COS XML signing, with no query parameters. Fetch supplies Host from the
// fixed request URL. The second HMAC uses the first digest as ASCII hex.
// https://cloud.tencent.com/document/product/436/7778
export function authorize(method, path, headers, now, secretId, secretKey) {
  const names = Object.keys(headers).sort()
  const canonical = names.map((name) => name + '=' + encodeURIComponent(headers[name])).join('&')
  const request = [method.toLowerCase(), path, '', canonical, ''].join('\n')
  const hash = createHash('sha1').update(request).digest('hex')
  const time = `${now - 60};${now + 300}`
  const signature = hmac(hmac(secretKey, time), `sha1\n${time}\n${hash}\n`)
  return [
    'q-sign-algorithm=sha1',
    'q-ak=' + secretId,
    'q-sign-time=' + time,
    'q-key-time=' + time,
    'q-header-list=' + names.join(';'),
    'q-url-param-list=',
    'q-signature=' + signature,
  ].join('&')
}

export function createCosTransport(
  { bucket, region = 'ap-shanghai', secretId, secretKey, cdnKey } = {},
  fetcher = fetch,
  clock = Date.now,
) {
  if (
    !matches(bucket, /^[a-z0-9](?:[a-z0-9-]{0,47}[a-z0-9])?-[1-9][0-9]{8,11}$/) ||
    !matches(region, /^[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/) ||
    region.length > 32 ||
    !matches(secretId, /^[a-zA-Z0-9_-]+$/) ||
    !matches(secretKey, /^[!-~]+$/) ||
    !matches(cdnKey, /^[a-zA-Z0-9]{32,40}$/)
  )
    throw new Error('Invalid image transport configuration')
  const host = bucket + '.cos.' + region + '.myqcloud.com'
  function seconds() {
    const now = Math.floor(clock() / 1000)
    if (!Number.isFinite(now) || now < 1e9 || now >= 1e10) throw new Error('Invalid image transport time')
    return now
  }

  async function send(method, id, body) {
    const path = objectPath(id)
    const controller = new AbortController()
    let permanent = false
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error())
      }, 10_000)
    })
    try {
      const headers = {}
      if (method === 'PUT') {
        headers['content-type'] = 'application/octet-stream'
        headers['content-md5'] = createHash('md5').update(body).digest('base64')
      }
      headers.authorization = authorize(method, path, { ...headers, host }, seconds(), secretId, secretKey)
      async function request() {
        const response = await fetcher(`https://${host}${path}`, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: controller.signal,
        })
        const { status } = response
        const missing = method === 'DELETE' && status === 404
        permanent = !missing && status >= 400 && status < 500 && ![408, 409, 423, 425, 429].includes(status)
        await response.body?.cancel()
        if (response.redirected || (!response.ok && !missing)) {
          throw new Error()
        }
      }
      await Promise.race([request(), deadline])
    } catch {
      // Never propagate a URL, Authorization header or upstream diagnostic.
      const error = new Error('Image transport failed')
      if (permanent) error.permanent = true
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async put(id, bytes) {
      const body = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes
      // 12-byte IV, nonempty ciphertext and 16-byte tag.
      if (!(body instanceof Uint8Array) || body.byteLength <= 28 || body.byteLength >= byteLimit) {
        throw new Error('Invalid image payload')
      }
      await send('PUT', id, body)
    },
    async remove(id) {
      await send('DELETE', id)
    },
    url(id) {
      const path = objectPath(id)
      // Type D takes issuance time. The validity window is configured on CDN.
      // https://cloud.tencent.com/document/product/228/41625
      const t = seconds()
      const sign = createHash('md5')
        .update(cdnKey + path + t)
        .digest('hex')
      return `${imageOrigin}${path}?sign=${sign}&t=${t}`
    },
  }
}
