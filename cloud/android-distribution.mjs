import { createHash } from 'node:crypto'

import { imageOrigin, imageOriginForBuild } from '../src/lib/imageOrigin.ts'

export const previewPath = '/api/android/preview'
const versionPattern = /^\d{1,5}(\.\d{1,5}){2}-preview\.[1-9]\d{0,5}$/

// This exact UTF-8 payload is verified against the installed APK's signing certificate.
// A CDN ticket expires independently of the signed, immutable release metadata.
export function releasePayload(release) {
  const { packageName, versionCode, versionName, size, sha256, notes } = release
  if (
    typeof packageName !== 'string' ||
    packageName.length > 220 ||
    !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(packageName) ||
    !Number.isSafeInteger(versionCode) ||
    versionCode < 1 ||
    versionCode > 2100000000 ||
    typeof versionName !== 'string' ||
    !versionPattern.test(versionName) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 96 * 1024 * 1024 ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    typeof notes !== 'string' ||
    !notes.trim() ||
    notes.length > 600 ||
    notes.includes('\r')
  )
    throw Error('Invalid Android release')
  return [packageName, versionCode, versionName, size, sha256, notes].join('\n')
}

export function apkPath(release) {
  releasePayload(release)
  return '/dn-v1/android/preview/' + release.sha256 + '/DN-Yinglijian-' + release.versionName + '.apk'
}

export function apkUrl(release, cdnKey, now = Date.now(), origin = imageOrigin) {
  const t = Math.floor(now / 1000)
  if (!/^\d{10}$/.test(String(t)) || typeof cdnKey !== 'string' || !/^[a-zA-Z0-9]{32,40}$/.test(cdnKey))
    throw Error('Invalid distribution configuration')
  const path = apkPath(release)
  const sign = createHash('md5')
    .update(cdnKey + path + t)
    .digest('hex')
  return imageOriginForBuild(origin) + path + '?sign=' + sign + '&t=' + t
}

// The only public objects are the built-in, signed releases. Request parameters,
// paths, cookies and arbitrary object keys can never be passed to the URL signer.
export function androidResponse(request, pathname, secret, releases, headers) {
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET')
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
  const manifest = pathname === previewPath
  const release =
    manifest || pathname === previewPath + '.apk'
      ? releases[0]
      : releases.find((item) => pathname === '/api/android/' + item.versionName + '.apk')
  if (!release) return new Response(null, { status: 404, headers })
  try {
    const { mode, cdnKey } = JSON.parse(secret)
    const { packageName, versionCode, versionName, size, sha256, notes, signature } = release
    if (mode !== 'live' || typeof signature !== 'string' || !/^[A-Za-z0-9+/]{342,684}={0,2}$/.test(signature))
      throw Error('Release unavailable')
    const downloadUrl = apkUrl(release, cdnKey)
    if (!manifest) return new Response(null, { status: 302, headers: { ...headers, Location: downloadUrl } })
    const data = { packageName, versionCode, versionName, size, sha256, notes, signature, downloadUrl }
    return new Response(head ? null : JSON.stringify(data), {
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
    })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
