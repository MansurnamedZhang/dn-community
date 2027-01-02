// Local Windows preview packaging. No publishing, deployment or production credentials.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { join, resolve, relative, dirname, extname, delimiter } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { androidEndpoints, androidSettings } from './android-settings.mjs'
import { previewSigner, versionCode, versionName } from './android-version.mjs'

const root = resolve(import.meta.dirname, '..')
const flags = process.argv.slice(2)
const loopback = flags.find((x) => x.startsWith('--qa-port='))
assert.ok(flags.length === Number(!!loopback), 'Only --qa-port=PORT is supported')
const port = loopback && Number(loopback.slice(10))
const { origin, images, applicationId, alias } = androidSettings(process.env, port)
const input = join(root, 'android/app/src/main')
const sdk = process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk')
const tools = join(sdk, 'build-tools', process.env.DN_ANDROID_TOOLS || '36.0.0')
const platform = join(sdk, 'platforms', process.env.DN_ANDROID_PLATFORM || 'android-37.0', 'android.jar')
const java = process.env.JAVA_HOME
assert.ok(java && existsSync(join(java, 'bin/javac.exe')), 'Set JAVA_HOME to a local JDK')
const jdk = (name) => join(java, 'bin', name + '.exe')
const out = join(root, '.qa/android/preview-' + versionCode)
const pin = port ? '' : previewSigner(process.env)
const keys = join(root, '.private/android')
for (const path of [out, keys]) mkdirSync(path, { recursive: true })
const tmp = mkdtempSync(join(tmpdir(), 'dn-apk-'))
const path = (p) => join(tmp, p)
function dir(p) {
  mkdirSync(path(p), { recursive: true })
  return path(p)
}
function run(cmd, args, extra = {}, cwd = root) {
  const child = spawnSync(cmd, args, {
    cwd,
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, PATH: join(java, 'bin') + delimiter + process.env.PATH, ...extra },
  })
  if (child.status !== 0) throw child.error || new Error('构建失败 ' + cmd)
}
function sources(directory, extension) {
  return readdirSync(directory, { recursive: true })
    .filter((s) => extname(s) === extension)
    .map((s) => join(directory, s))
}
const key = join(keys, 'local-preview.p12')
const passFile = join(keys, 'local-preview.pass')
function signer() {
  if (pin) assert.ok(existsSync(key) && existsSync(passFile), 'Restore the original preview signing files')
  if (!existsSync(key)) {
    if (!existsSync(passFile))
      writeFileSync(passFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
    run(jdk('keytool'), [
      '-genkeypair',
      '-keystore',
      key,
      '-storetype',
      'pkcs12',
      '-alias',
      'preview',
      '-storepass:file',
      passFile,
      '-keyalg',
      'RSA',
      '-keysize',
      '3072',
      '-validity',
      '3650',
      '-dname',
      'CN=DN Android local preview',
    ])
  }
}
try {
  const build = dir('web')
  const env = {
    UNI_OUTPUT_DIR: build,
    VITE_DN_MODE: 'shared',
    DN_CHUNK_MANIFEST: '1',
    DN_ANDROID_EMBEDDED: '1',
    DN_WEB_ORIGIN: port ? '' : process.env.DN_WEB_ORIGIN || origin,
    DN_WEB_ALIAS_ORIGIN: alias,
    DN_IMAGE_CDN_ORIGIN: images,
  }
  run(process.execPath, ['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', 'build', '-p', 'h5'], env)
  run(process.execPath, ['scripts/pwa.mjs'], env)
  const version = JSON.parse(readFileSync(join(build, 'version.json'))).version
  const site = dir('assets/site')
  writeFileSync(path('assets/android-build.json'), androidEndpoints({ origin, images }))
  const allowed =
    /^(?:(?:assets|static|room\/static)\/[\w./@-]+\.(?:js|mjs|css|png|webp|jpe?g|gif|avif|svg|ico|woff2?|ttf|otf)|index\.html|version\.json|manifest\.webmanifest|(?:apple-touch-icon|icon-192|icon-512|icon-maskable)\.png)$/
  for (const item of readdirSync(build, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue
    const from = join(item.parentPath, item.name)
    const name = relative(build, from).replaceAll('\\', '/')
    if (!allowed.test(name) || /(^|\/)\./.test(name)) continue
    const to = join(site, name)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
  }
  const html = readFileSync(join(site, 'index.html'), 'utf8')
  assert.ok(html.includes('content="' + version + '"'))
  for (const [, asset] of html.matchAll(/(?:src|href)="\/([^"]+)"/g))
    assert.ok(existsSync(join(site, asset)), asset)
  const manifest = readFileSync(join(input, 'AndroidManifest.xml'), 'utf8').replace(
    'android:authorities="org.example.yinglijian.updates"',
    'android:authorities="' + applicationId + '.updates"',
  )
  assert.ok(manifest.includes('android:authorities="' + applicationId + '.updates"'))
  writeFileSync(
    path('AndroidManifest.xml'),
    port
      ? manifest.replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"')
      : manifest,
  )
  const aapt = join(tools, 'aapt2.exe')
  run(aapt, ['compile', '--dir', join(input, 'res'), '-o', path('res.zip')])
  const res = dir('icon/drawable-nodpi')
  copyFileSync(join(build, 'icon-512.png'), join(res, 'dn_icon.png'))
  run(aapt, ['compile', '--dir', path('icon'), '-o', path('icon.zip')])
  run(aapt, [
    'link',
    '-o',
    path('raw.apk'),
    '-I',
    platform,
    '--manifest',
    path('AndroidManifest.xml'),
    '--rename-manifest-package',
    applicationId,
    '--version-code',
    String(versionCode),
    '--version-name',
    versionName,
    '--java',
    dir('generated'),
    path('res.zip'),
    path('icon.zip'),
  ])
  writeFileSync(
    path('generated/BuildConfig.java'),
    'package org.example.yinglijian; final class BuildConfig { static final String ORIGIN = "' +
      origin +
      '"; static final String IMAGES = "' +
      images +
      '"; static final boolean QA = ' +
      !!port +
      '; static final int VERSION_CODE = ' +
      versionCode +
      '; static final String VERSION_NAME = "' +
      versionName +
      '"; }',
  )
  run(jdk('javac'), [
    '-encoding',
    'UTF-8',
    '-source',
    '8',
    '-target',
    '8',
    '-Xlint:-options',
    '-bootclasspath',
    join(tools, 'core-lambda-stubs.jar') + delimiter + platform,
    '-d',
    dir('classes'),
    ...sources(path('generated'), '.java'),
    ...sources(join(input, 'java'), '.java'),
  ])
  run(jdk('java'), [
    '-cp',
    join(tools, 'lib/d8.jar'),
    'com.android.tools.r8.D8',
    '--min-api',
    '26',
    '--lib',
    platform,
    '--output',
    dir('dex'),
    ...sources(path('classes'), '.class'),
  ])
  // On Windows aapt2 -A can write backslashes. AssetManager only opens slash-separated paths.
  run(jdk('jar'), ['uf', path('raw.apk'), '-C', path('dex'), 'classes.dex', '-C', tmp, 'assets'])
  const entries = spawnSync(jdk('jar'), ['tf', path('raw.apk')], { encoding: 'utf8', windowsHide: true })
  assert.equal(entries.status, 0)
  const names = new Set(entries.stdout.split(/\r?\n/))
  assert.ok(names.has('assets/site/index.html') && names.has('classes.dex') && !entries.stdout.includes('\\'))
  for (const file of readdirSync(site, { recursive: true, withFileTypes: true })) {
    if (file.isFile())
      assert.ok(names.has(relative(tmp, join(file.parentPath, file.name)).replaceAll('\\', '/')), file.name)
  }
  run(join(tools, 'zipalign.exe'), ['-f', '4', path('raw.apk'), path('aligned.apk')])
  signer()
  const apksigner = join(tools, 'lib/apksigner.jar')
  const result = join(out, port ? 'yinglijian-qa.apk' : 'yinglijian-preview.apk')
  run(jdk('java'), [
    '-jar',
    apksigner,
    'sign',
    '--ks',
    key,
    '--ks-pass',
    'file:' + passFile,
    '--ks-key-alias',
    'preview',
    '--v4-signing-enabled',
    'false',
    '--out',
    path('app.apk'),
    path('aligned.apk'),
  ])
  const verify = spawnSync(
    jdk('java'),
    ['-jar', apksigner, 'verify', '--verbose', '--print-certs', path('app.apk')],
    { encoding: 'utf8', windowsHide: true },
  )
  assert.equal(verify.status, 0, 'APK signature verification failed')
  if (pin) {
    const digest = verify.stdout.match(/^Signer #1 certificate SHA-256 digest: ([\da-f]{64})\r?$/im)?.[1]
    assert.ok(digest?.toLowerCase() === pin, 'Different preview signing certificate')
  }
  copyFileSync(path('app.apk'), result)
  console.log('APK verified', result, version)
} finally {
  if (dirname(tmp) === resolve(tmpdir()) && /^dn-apk-[a-zA-Z0-9]+$/.test(tmp.slice(dirname(tmp).length + 1)))
    rmSync(tmp, { recursive: true, force: true })
}
