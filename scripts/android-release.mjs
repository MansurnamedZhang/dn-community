// Windows / JDK 21. Prepare is entirely offline. Upload is explicit and never deploys the Worker.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { apkPath, apkUrl, releasePayload } from '../cloud/android-distribution.mjs'
import { authorize, createCosTransport } from '../cloud/cos-transport.mjs'
import { previewSigner, versionCode, versionName } from './android-version.mjs'
import { androidEndpoints, androidSettings } from './android-settings.mjs'
import { readAndroidReleases } from './android-catalog.mjs'

const root = resolve(import.meta.dirname, '..')
const output = join(root, '.qa/android/preview-' + versionCode)
const apk = join(output, 'yinglijian-preview.apk')
const candidate = join(output, 'releases.json')
const catalog = join(root, '.private/android/releases.json')
const { applicationId: androidPackage, images, origin } = androidSettings(process.env)
const pin = previewSigner(process.env)
requireValid(
  pin &&
    process.env.DN_ANDROID_APPLICATION_ID &&
    process.env.DN_WEB_ORIGIN &&
    process.env.DN_IMAGE_CDN_ORIGIN,
  'Set the Android package, certificate SHA-256, web and CDN origins before preparing a release',
)
const sdk = process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk')
const tools = join(sdk, 'build-tools', process.env.DN_ANDROID_TOOLS || '36.0.0')
const java = join(process.env.JAVA_HOME, 'bin/java.exe')
const digest = (data) => createHash('sha256').update(Buffer.from(data)).digest('hex')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
function requireValid(condition, message) {
  if (!condition) throw Error(message)
}

function run(command, args, input) {
  const p = spawnSync(command, args, { input, cwd: root, encoding: 'utf8', windowsHide: true })
  requireValid(p.status === 0, 'Failed to verify or sign release locally')
  return p.stdout
}

function prepare(body, notes, previous) {
  const signer = run(java, [
    '-jar',
    join(tools, 'lib/apksigner.jar'),
    'verify',
    '--verbose',
    '--print-certs-pem',
    apk,
  ])
  const cert = signer.match(/^Signer #1 certificate SHA-256 digest: ([\da-f]{64})\r?$/im)?.[1]
  requireValid(cert?.toLowerCase() === pin, 'Signature differs from the existing preview channel')
  requireValid(
    cert && /Number of signers: 1\s/.test(signer) && /Verified using v2 scheme .*: true/.test(signer),
    'Invalid signer',
  )
  const aapt = join(tools, 'aapt.exe')
  const pkg = run(aapt, ['dump', 'badging', apk])
  const expected =
    "package: name='" +
    androidPackage +
    "' versionCode='" +
    versionCode +
    "' versionName='" +
    versionName +
    "'"
  const manifest = run(aapt, ['dump', 'xmltree', apk, 'AndroidManifest.xml'])
  requireValid(
    pkg.startsWith(expected) &&
      !pkg.includes('application-debuggable') &&
      /android:usesCleartextTraffic\([^)]*\)=\(type 0x12\)0x0\s/.test(manifest) &&
      manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES') &&
      manifest.includes('.UpdateFileProvider') &&
      manifest.includes(androidPackage + '.updates'),
    'Wrong APK, invalid manifest or local test package',
  )
  requireValid(
    !previous.some((item) => item.versionCode >= versionCode || item.versionName === versionName),
    'A published release cannot be replaced or downgraded',
  )
  const release = {
    packageName: androidPackage,
    versionCode,
    versionName,
    size: body.length,
    sha256: digest(body),
    notes,
  }
  const certificate = signer.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)?.[0]
  requireValid(certificate, 'APK certificate missing')
  const signature = run(
    java,
    ['scripts/android/SignRelease.java', cert, apk, androidEndpoints({ origin, images })],
    releasePayload(release),
  )
  requireValid(
    /^[A-Za-z0-9+/]{342,684}={0,2}$/.test(signature) && digest(readFileSync(apk)) === release.sha256,
    'Invalid signature or package changed',
  )
  return { release: { ...release, signature }, certificate }
}

async function publish(release, body) {
  const config = json(join(root, '.private/dn-images.json'))
  createCosTransport(config) // enforce the same private bucket, region and credential format
  const { bucket, region = 'ap-shanghai', secretId, secretKey, cdnKey } = config
  const host = bucket + '.cos.' + region + '.myqcloud.com'
  const path = apkPath(release)
  const headers = {
    'content-type': 'application/vnd.android.package-archive',
    'content-disposition': 'attachment; filename=' + path.split('/').pop(),
    'content-md5': createHash('md5').update(body).digest('base64'),
    'cache-control': 'public, max-age=31536000, immutable',
    'x-cos-forbid-overwrite': 'true',
  }
  headers.authorization = authorize(
    'PUT',
    path,
    { ...headers, host },
    Math.floor(Date.now() / 1000),
    secretId,
    secretKey,
  )
  const put = await fetch('https://' + host + path, {
    method: 'PUT',
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(90000),
  }).catch(() => null)
  await put?.body?.cancel()
  // An interrupted upload may have succeeded. Existing objects are never overwritten.
  requireValid(put && [200, 409, 412].includes(put.status), 'COS upload failed ' + (put?.status ?? 'network'))
  console.log('COS', put.status)
  const cdn = await fetch(apkUrl(release, cdnKey, Date.now(), images), {
    redirect: 'manual',
    signal: AbortSignal.timeout(90000),
    headers: { 'accept-encoding': 'identity' },
  }).catch(() => null)
  requireValid(
    cdn?.status === 200 &&
      cdn.headers.get('content-type')?.startsWith(headers['content-type']) &&
      Number(cdn.headers.get('content-length')) === body.length,
    'Invalid CDN response ' + (cdn?.status ?? 'network'),
  )
  requireValid(digest(await cdn.arrayBuffer()) === release.sha256, 'CDN verification failed')
  console.log('CDN verified', release.versionName, release.size, release.sha256)
}

const [action, value] = process.argv.slice(2)
const previous = readAndroidReleases(root, process.env)
const body = readFileSync(apk)
if (action === 'prepare' && value) {
  const { release } = prepare(body, value, previous)
  writeFileSync(candidate, JSON.stringify([release, ...previous], null, 2) + '\n')
  console.log('Prepared offline', release.versionName, release.size, release.sha256)
} else if (action === 'upload' && value?.toLowerCase() === digest(body)) {
  const releases = json(candidate)
  const { release, certificate } = prepare(body, releases[0].notes, previous)
  const expected = JSON.stringify([release, ...previous], null, 2) + '\n'
  requireValid(JSON.stringify(releases, null, 2) + '\n' === expected, 'Release changed after preparation')
  await publish(release, body)
  requireValid(
    JSON.stringify(readAndroidReleases(root, process.env)) === JSON.stringify(previous),
    'Catalog changed',
  )
  writeFileSync(catalog, JSON.stringify({ cdnOrigin: images, certificate, releases }, null, 2) + '\n')
  console.log('Ready for separate Worker deployment')
} else throw Error('Use prepare "release notes" or upload <verified apk sha256>')
