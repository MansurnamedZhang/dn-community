#!/usr/bin/env node
// For clients that can only launch an MCP process. No dependencies, credentials on stdin or URL options.
import { createInterface } from 'node:readline'

// A self-hosted copy must never default to someone else's community.
const origin = process.env.DN_COMMUNITY_ORIGIN
let endpoint
try {
  if (!origin || !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(origin)) throw new Error()
  endpoint = new URL('/api/agent/mcp', origin)
} catch {
  console.error('请将 DN_COMMUNITY_ORIGIN 设为自己的社区 HTTPS 根地址。')
  process.exit(1)
}

const token = process.env.DN_COMMUNITY_TOKEN
if (!/^dn_agent_[A-Za-z0-9_-]{43}$/.test(token || '')) {
  console.error('请在 MCP 客户端的环境中设置 DN_COMMUNITY_TOKEN。')
  process.exit(1)
}

const reply = (message) => process.stdout.write(JSON.stringify(message) + '\n')
const fail = (id, code, message) => reply({ jsonrpc: '2.0', id, error: { code, message } })

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    fail(null, -32700, '无效的 JSON')
    continue
  }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    fail(null, -32600, '无效的 MCP 请求')
    continue
  }
  const { id } = message
  if (id === undefined && !message.method.startsWith('notifications/')) continue
  if (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id)) {
    fail(null, -32600, '无效的请求编号')
    continue
  }
  try {
    const response = await fetch(endpoint.href, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: line,
      signal: AbortSignal.timeout(20000),
    })
    if (id === undefined) {
      await response.body?.cancel()
      continue
    }
    const data = await response.json()
    if (data.jsonrpc === '2.0' && data.id === id) reply(data)
    else fail(id, -32000, typeof data.error === 'string' ? data.error : '社区接口返回异常')
  } catch {
    if (id !== undefined) fail(id, -32000, '无法确认请求结果，请先核对社区记录，重试时请使用原幂等键。')
  }
}
