import { createServer as httpServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { login, logout, authenticated } from './community.mjs'
import { noteBrowser, webAccounts } from './web-account.mjs'
import { checkIdentityVersion, checkSessionRoute, identityRestriction } from './access.mjs'
import { identityAction } from './identity.mjs'
import { readImage } from './image-access.mjs'
import { readVideo } from './video.mjs'
import { chatRequest } from './chat.mjs'
import { withImageMetadata } from './image-index.mjs'
import { openDatabase } from './database.mjs'
import { ApiError, check } from './input.mjs'
import { seedData } from './seed.mjs'
import { dueReminders } from './reminders.mjs'
import { sweepAdmissions } from './event-program.mjs'

const webRoot = resolve(import.meta.dirname, '../dist/build/h5')
const weixinProject = resolve(import.meta.dirname, '../dist/build/mp-weixin/project.config.json')
const defaultDb = resolve(import.meta.dirname, 'data/community.sqlite')
const maxBody = 7 * 1024 * 1024
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

async function body(req) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']), '请使用 JSON 请求', 415)
  check(!(Number(req.headers['content-length']) > maxBody), '请求内容超过 7 MB', 413)
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    check(size <= maxBody, '请求内容超过 7 MB', 413)
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new ApiError(400, '请求格式不正确')
  }
  check(data && typeof data === 'object' && !Array.isArray(data), '请求参数应为对象')
  return data
}

async function serveWeb(res, path) {
  const name = path === '/' ? 'index.html' : path.slice(1)
  const type = mime[extname(name)]
  check(
    type && /^[\w./-]+$/.test(name) && !name.split('/').some((part) => part.startsWith('.')),
    '文件不存在',
    404,
  )
  try {
    const file = await realpath(resolve(webRoot, name))
    check(file.startsWith(webRoot + sep), '文件不存在', 404)
    const content = await readFile(file)
    res.writeHead(200, { 'Content-Type': type })
    res.end(content)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) {
      throw new ApiError(404, name === 'index.html' ? '请先运行 npm run build:web 构建网页' : '文件不存在')
    }
    throw error
  }
}

// The simulator uses another loopback port, strips Origin and sets a WeChat frame referer.
// Read the imported project at request time so a test ID selected after startup also works.
async function fromLocalSimulator(req, configFile) {
  const headers = req.headers
  if (
    req.socket.remoteAddress !== '127.0.0.1' ||
    headers.origin !== undefined ||
    headers['sec-fetch-site'] !== 'same-site' ||
    !/\bwechatdevtools\/\d/i.test(headers['user-agent'] || '')
  )
    return false
  try {
    const { appid } = JSON.parse(await readFile(configFile, 'utf8'))
    return (
      /^wx[a-f0-9]{16}$/.test(appid) &&
      headers.referer === 'https://servicewechat.com/' + appid + '/devtools/page-frame.html'
    )
  } catch {
    return false
  }
}

export function createServer({ dbPath = defaultDb, seed = seedData, projectFile = weixinProject } = {}) {
  const sql = openDatabase(dbPath, seed)
  const webAccount = webAccounts(sql, (fn) => sql.transaction(true, fn))
  const server = httpServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cache-Control', 'no-store')
    try {
      const { host, origin, authorization } = req.headers
      check(/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(host), '仅允许本机访问', 403)
      const path = req.url.split('?', 1)[0]
      check(path.startsWith('/') && !path.startsWith('//'), '路径无效')
      if (!path.startsWith('/api/')) {
        check(['GET', 'HEAD'].includes(req.method), '不支持的请求方式', 405)
        return await serveWeb(res, path)
      }
      const weixin =
        req.headers['x-dn-client'] === 'weixin' ||
        req.headers.referer?.startsWith('https://servicewechat.com/') === true
      const webIdentityVersion =
        !weixin && req.headers['x-dn-avatars'] === 'web-identity-v1' ? 'v1' : undefined
      if (path.startsWith('/api/images/')) {
        checkSessionRoute(sql, path, authorization, weixin)
        check(['GET', 'HEAD'].includes(req.method), '不支持的请求方式', 405)
        const query = new URLSearchParams(req.url.slice(path.length))
        if (query.get('video') === '1') {
          check(!query.has('delivery'), '视频请求无效')
          const video = sql.transaction(false, () =>
            readVideo(sql, req.url, path, req.method, req.headers.range),
          )
          res.writeHead(video.status, video.headers)
          res.end(video.body)
          return
        }
        const image = sql.transaction(false, () => readImage(sql, req.url, path))
        res.writeHead(200, { 'Content-Type': image.mime })
        res.end(image.data)
        return
      }
      // Browser requests must be same-origin. Native clients may omit Origin.
      check(origin === undefined || origin === 'http://' + host, '不允许跨站访问', 403)
      if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
        check(await fromLocalSimulator(req, projectFile), '不允许跨站访问', 403)
      }
      checkSessionRoute(sql, path, authorization, weixin)
      if (weixin) checkIdentityVersion(path, req.headers['x-dn-avatars'])
      check(path !== '/api/changes', identityRestriction, 403)
      check(['/api/login', '/api/logout', '/api/state', '/api/action'].includes(path), '接口不存在', 404)
      const write = path !== '/api/state'
      check(req.method === (write ? 'POST' : 'GET'), '不支持的请求方式', 405)
      if (path === '/api/logout') {
        if (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']) await body(req)
        return json(
          res,
          200,
          sql.transaction(true, () => logout(sql, authorization)),
        )
      }
      const input = write ? await body(req) : undefined
      const ua = req.headers['user-agent']
      if (input?.type === 'webAccount') {
        const result = await webAccount(input, {
          memberRoute: path === '/api/action',
          auth: authorization,
          mp: weixin,
          ua,
          ip: req.socket.remoteAddress,
        })
        return json(res, 200, result.state ? withImageMetadata(sql, result, authorization) : result)
      }
      if (input?.type === 'identity') {
        // The local simulator has no WeChat exchange secret. Never silently
        // finish an admission with an explicitly requested binding omitted.
        if (input.op === 'venueJoin' && (input.bindWechat === true || input.wxCode !== undefined))
          check(false, '微信登录暂未开通，请取消绑定选项后重试', 503)
        const result = sql.transaction(true, () =>
          noteBrowser(
            sql,
            identityAction(sql, authorization, input, {
              memberRoute: path === '/api/action',
              identityOnly: weixin,
              webIdentityVersion,
            }),
            ua,
          ),
        )
        return json(res, 200, withImageMetadata(sql, result, authorization))
      }
      if (weixin && path === '/api/login') check(input.type === undefined, identityRestriction, 403)
      if (path === '/api/action' && input?.type === 'chat') {
        const { chat } = sql.transaction(true, () => chatRequest(sql, authorization, input))
        return json(res, 200, { chat })
      }
      const result = sql.transaction(write, () =>
        path === '/api/login'
          ? noteBrowser(sql, login(sql, input, { identityOnly: weixin }), ua)
          : authenticated(sql, authorization, input, { weixin, webIdentityVersion }),
      )
      json(res, 200, result.closed ? result : withImageMetadata(sql, result, authorization))
    } catch (error) {
      req.resume()
      if (error instanceof ApiError) json(res, error.status, { error: error.message })
      else {
        console.error('本地社区服务异常', error)
        json(res, 500, { error: '本地服务异常，请稍后重试' })
      }
    }
  })
  const remind = () => {
    try {
      dueReminders(sql)
      sql.transaction(true, () => sweepAdmissions(sql))
    } catch (error) {
      console.error('活动提醒写入失败', error)
    }
  }
  server.once('listening', remind)
  const timer = setInterval(remind, 30000)
  timer.unref()
  server.once('close', () => {
    clearInterval(timer)
    sql.close()
  })
  return server
}
