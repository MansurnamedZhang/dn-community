import { digest } from '../server/access.mjs'
import { ApiError, check } from '../server/input.mjs'

export function enabled(env) {
  return !!(env.DN_MP_APPID && env.DN_MP_LOGIN_SECRET)
}

export async function wechatIdentity(env, code) {
  check(enabled(env), '微信登录暂未开通，请使用成员登录码', 503)
  check(typeof code === 'string' && /^[a-zA-Z0-9_-]{5,256}$/.test(code), '微信登录凭证无效，请重新登录')
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.search = new URLSearchParams({
    appid: env.DN_MP_APPID,
    secret: env.DN_MP_LOGIN_SECRET,
    js_code: code,
    grant_type: 'authorization_code',
  }).toString()
  let result
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(7000) })
    if (!response.ok) throw new Error()
    result = await response.json()
  } catch {
    // The upstream URL contains credentials and must never reach logs or responses.
    throw new ApiError(503, '暂时无法连接微信，请稍后再试')
  }
  check(
    result &&
      !result.errcode &&
      typeof result.openid === 'string' &&
      /^[a-zA-Z0-9_-]{8,128}$/.test(result.openid),
    '无法验证微信身份，请重试或改用成员登录码',
    403,
  )
  // App-specific, stable across secret rotations. Never store the upstream session key.
  return digest('dn-member-wx/' + env.DN_MP_APPID + '/' + result.openid)
}
