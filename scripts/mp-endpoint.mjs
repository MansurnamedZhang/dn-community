import { existsSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import config from '../cloudflare.config.ts'

// A direct deployment can rely on the single Worker domain. A separate WeChat
// gateway is configured locally and must preserve the exact path prefix.
const file = new URL('../.private/weixin-endpoint.json', import.meta.url)
const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const domains = config.worker.domains ?? []
export const origin =
  process.env.DN_MP_API_ORIGIN ?? settings.origin ?? (domains.length === 1 ? 'https://' + domains[0] : '')
if (settings.httpsOnly !== undefined && typeof settings.httpsOnly !== 'boolean')
  throw new Error('httpsOnly 须为 JSON 布尔值')
const gateway = origin.endsWith('/dn-community')
export const httpsOnly = process.env.DN_MP_HTTPS_ONLY ?? ((settings.httpsOnly ?? gateway) ? '1' : '0')
if (
  !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z0-9-]+(?:\/dn-community)?$/.test(origin) ||
  new URL(origin).href.replace(/\/$/, '') !== origin ||
  isIP(new URL(origin).hostname) ||
  !['0', '1'].includes(httpsOnly)
)
  throw new Error('请使用社区 HTTPS 域名，可选固定路径 /dn-community，不含端口、查询或凭据')
if (!gateway && !domains.includes(new URL(origin).hostname))
  throw new Error('独立微信域名必须指定 /dn-community 前缀，避免误用原站接口')
