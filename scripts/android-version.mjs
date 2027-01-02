export const versionCode = 10005
export const versionName = '1.0.0-preview.5'

// The pin identifies a public signing certificate. No key material goes into the source tree.
export function previewSigner(env) {
  const pin = env.DN_ANDROID_CERT_SHA256
  if (pin === undefined) return ''
  if (!/^[\da-f]{64}$/i.test(pin)) throw Error('DN_ANDROID_CERT_SHA256 must be a SHA-256 certificate digest')
  return pin.toLowerCase()
}
