import { imageOriginForBuild } from '../src/lib/imageOrigin.ts'
import { isWebOrigin, webOriginsForBuild } from '../src/lib/webOrigins.ts'

// These two public URLs are baked into BuildConfig. Keep the same values inside
// the signed APK so a release cannot accidentally target a different site.
export function androidEndpoints({ origin, images }) {
  return JSON.stringify({ origin, images })
}

// Only public build inputs belong in the APK. The signing key stays on the build machine.
export function androidSettings(env, port) {
  const applicationId = env.DN_ANDROID_APPLICATION_ID || 'org.example.yinglijian'
  if (!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(applicationId) || applicationId.length > 220)
    throw new Error('DN_ANDROID_APPLICATION_ID 应使用由点分隔的 Android 应用 ID')
  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('无效的本机端口')
    return { applicationId, origin: 'http://127.0.0.1:' + port, images: imageOriginForBuild(), alias: '' }
  }
  const primary = env.DN_WEB_ORIGIN || 'https://main.example.invalid'
  const alias = env.DN_WEB_ALIAS_ORIGIN || ''
  const images = imageOriginForBuild(env.DN_IMAGE_CDN_ORIGIN)
  if (!isWebOrigin(primary) || primary === images) throw new Error('DN_WEB_ORIGIN 应为独立的 HTTPS 站点域名')
  const sites = webOriginsForBuild(primary, alias, images)
  return { applicationId, origin: sites[1] || primary, images, alias }
}
