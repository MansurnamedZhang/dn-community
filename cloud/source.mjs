import { check } from '../server/input.mjs'
import { checkIdentityVersion } from '../server/access.mjs'

// WeChat supplies its own frame Referer and may omit Origin or report a cross-site fetch.
// This is routing metadata only. API, socket and image credentials are still verified in the hub.
export function checkSource(request, url, appid) {
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  const referer = request.headers.get('Referer') || ''
  const client = request.headers.get('X-DN-Client')
  if (client === 'weixin' || referer.startsWith('https://servicewechat.com/')) {
    check(client === 'weixin', '缺少小程序来源标记', 403)
    check(
      ['/api/state', '/api/action', '/api/login', '/api/logout'].includes(url.pathname),
      '小程序仅支持入驻与身份管理',
      403,
    )
    const frame = /^https:\/\/servicewechat\.com\/(wx[a-f0-9]{16})\/(?:devtools|\d+)\/page-frame\.html$/.exec(
      referer,
    )
    check(frame && frame[1] === appid, '小程序来源不匹配', 403)
    check(!origin || origin === 'https://servicewechat.com' || origin === url.origin, '不允许跨站访问', 403)
    checkIdentityVersion(url.pathname, request.headers.get('X-DN-Avatars'))
    return
  }
  check(!origin || origin === url.origin, '不允许跨站访问', 403)
  check(!site || site === 'same-origin' || site === 'none', '不允许跨站访问', 403)
  if (url.pathname === '/api/live') check(origin === url.origin, '仅允许本站连接', 403)
}
