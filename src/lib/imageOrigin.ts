// Pin the client, signing code and web CSP to the same build-time origin.
// Never derive the target from an image URL or a member snapshot.
declare const __DN_IMAGE_CDN_ORIGIN__: string
const example = 'https://images.example.invalid'
export const imageOrigin = typeof __DN_IMAGE_CDN_ORIGIN__ === 'undefined' ? example : __DN_IMAGE_CDN_ORIGIN__

// Vite and the Worker build only receive this public HTTPS origin.
export function imageOriginForBuild(value: string = example): string {
  if (
    typeof value !== 'string' ||
    value.length > 261 ||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)
  )
    throw new Error('DN_IMAGE_CDN_ORIGIN 须是单个小写 HTTPS 域名，不带端口、路径或末尾斜杠')
  return value
}
