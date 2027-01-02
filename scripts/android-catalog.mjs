import { readFileSync } from 'node:fs'
import { createHash, verify, X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { releasePayload } from '../cloud/android-distribution.mjs'
import { androidSettings } from './android-settings.mjs'
import { previewSigner } from './android-version.mjs'

// The machine-local file is never a Worker asset. Only known public fields can
// cross the build boundary. New checkouts do not point at another site's APKs.
export function readAndroidReleases(project, env) {
  let text
  try {
    text = readFileSync(join(project, '.private/android/releases.json'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  let catalog
  try {
    catalog = JSON.parse(text)
  } catch {
    throw Error('Invalid Android release catalog JSON')
  }
  const { applicationId, images } = androidSettings(env)
  if (!env.DN_IMAGE_CDN_ORIGIN || !env.DN_ANDROID_APPLICATION_ID)
    throw Error('Android release catalog requires a configured application ID and CDN origin')
  if (catalog.cdnOrigin !== images) throw Error('Android release catalog CDN mismatch')
  const cert = new X509Certificate(catalog.certificate)
  if (createHash('sha256').update(cert.raw).digest('hex') !== previewSigner(env))
    throw Error('Android catalog signer mismatch')
  return validateReleases(catalog.releases, applicationId, cert.publicKey)
}

export function validateReleases(list, applicationId, publicKey) {
  if (!Array.isArray(list) || !list.length) throw Error('Invalid Android release catalog')
  const versions = new Set()
  let last = Infinity
  return list.map((release) => {
    const { packageName, versionCode, versionName, size, sha256, notes, signature } = release
    const entry = { packageName, versionCode, versionName, size, sha256, notes, signature }
    const payload = releasePayload(entry)
    if (
      Object.keys(release).length !== Object.keys(entry).length ||
      packageName !== applicationId ||
      versionCode >= last ||
      versions.has(versionName) ||
      typeof signature !== 'string' ||
      !/^[A-Za-z0-9+/]{342,684}={0,2}$/.test(signature) ||
      Buffer.from(signature, 'base64').toString('base64') !== signature ||
      !verify('sha256', Buffer.from(payload), publicKey, Buffer.from(signature, 'base64'))
    )
      throw Error('Invalid Android release fields, application or version order')
    last = versionCode
    versions.add(versionName)
    return entry
  })
}
