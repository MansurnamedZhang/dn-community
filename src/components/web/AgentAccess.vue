<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import { agentKeys, confirm, now, state, toast, type AgentKey } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'
import WebIcon from './WebIcon.vue'

const permissions: Record<string, string> = {
  'events:read': '查看活动及评论',
  'events:create': '发起活动',
  'events:rsvp': '报名或退出活动',
  'posts:read': '读话题、动态和评论',
  'posts:create': '发布话题或动态',
  'comments:create': '发表评论',
  'images:upload': '上传图片',
}
const defaults = ['events:read', 'events:create']
const mcp = location.origin + '/api/agent/mcp'
const api = location.origin + '/api/agent/v1'
const endpoints = { MCP: mcp, 'HTTP API': api, OpenAPI: api + '/openapi.json' }
const config = `[mcp_servers.dn_community]
url = "${mcp}"
bearer_token_env_var = "DN_COMMUNITY_TOKEN"`

const owner = state.me.id
const expanded = ref(false)
const guide = ref(false)
const name = ref('')
const scopes = ref([...defaults])
const imageTargets = computed(() => {
  const events = scopes.value.includes('events:create')
  const posts = scopes.value.includes('posts:create')
  if (events && posts) return '活动、话题和动态'
  if (events) return '活动'
  if (posts) return '话题和动态'
  return ''
})
const days = ref(30)
const keys = ref<AgentKey[]>()
const token = ref('')
const error = ref('')
const pending = ref<'list' | 'create' | 'revoke'>()
// Save only a random request reference while the response is uncertain. It carries no privileges.
const issueSlot = 'dn.issue.' + owner
let requestId = ''
try {
  requestId = sessionStorage.getItem(issueSlot) || ''
} catch {}
const unconfirmed = ref('')
function remember(value: string) {
  requestId = value
  if (!value) unconfirmed.value = ''
  try {
    if (value) sessionStorage.setItem(issueSlot, value)
    else sessionStorage.removeItem(issueSlot)
  } catch {}
}
function reconcile(result: { keys: AgentKey[]; issuedId?: string }) {
  keys.value = result.keys
  if (!result.issuedId) return
  if (result.keys.some((item) => item.id === result.issuedId)) unconfirmed.value = result.issuedId
  else remember('')
}
function listKeys() {
  return agentKeys('list', requestId ? { requestId } : {})
}
const nameLength = computed(() => [...name.value.trim()].length)
const atLimit = computed(() => (keys.value?.length ?? 0) >= 10)
const valid = computed(
  () =>
    !unconfirmed.value &&
    !atLimit.value &&
    nameLength.value > 0 &&
    nameLength.value <= 32 &&
    scopes.value.length > 0,
)
const current = () => expanded.value && state.me.active && state.me.id === owner

function close() {
  expanded.value = false
  token.value = ''
  keys.value = undefined
  guide.value = false
  error.value = ''
}
onHide(close)
onBeforeUnmount(close)

function toggle() {
  if (expanded.value) return close()
  if (pending.value) return
  expanded.value = true
  void request('list')
}

function scopeDisabled(scope: string) {
  return !!pending.value || (scope === 'images:upload' && !imageTargets.value)
}

function toggleScope(scope: string) {
  if (scopeDisabled(scope)) return
  scopes.value = scopes.value.includes(scope)
    ? scopes.value.filter((item) => item !== scope)
    : [...scopes.value, scope]
  if (!imageTargets.value) scopes.value = scopes.value.filter((item) => item !== 'images:upload')
}

async function request(action: 'list' | 'create' | 'revoke', key?: AgentKey) {
  if (pending.value || !current()) return
  if (action === 'create' && (!valid.value || token.value || !keys.value)) return
  // Hold the lock through the confirmation and any in-flight request, even when collapsed.
  pending.value = action
  error.value = ''
  try {
    let input: Record<string, unknown> | undefined
    if (action === 'revoke') {
      if (
        !key ||
        !(await confirm('撤销授权？', '「' + key.name + '」将立即失去此令牌的所有权限。')) ||
        !current()
      )
        return
      input = { id: key.id }
    } else if (action === 'create') {
      if (!requestId) remember(crypto.randomUUID())
      input = { name: name.value.trim(), scopes: [...scopes.value], days: days.value, requestId }
    }
    const result = await (action === 'list' ? listKeys() : agentKeys(action, input))
    if (!current()) return
    reconcile(result)
    if (action === 'create') {
      if (!result.token) throw new Error('未收到令牌，请检查授权列表并撤销无法使用的授权。')
      token.value = result.token
      remember('')
      name.value = ''
      scopes.value = [...defaults]
      days.value = 30
      await nextTick()
      if (current()) document.querySelector<HTMLElement>('.agent-issued')?.focus()
    } else if (action === 'revoke') {
      if (key?.id === unconfirmed.value) remember('')
      toast('已撤销授权')
    }
  } catch (reason) {
    if (!current()) return
    error.value =
      reason instanceof Error && !(reason instanceof TypeError) ? reason.message : '请求失败，请检查网络。'
    if (action === 'create') {
      // If the response was lost the grant may exist, but its token cannot be retrieved.
      error.value += ' 请核对下方列表，撤销没有保存令牌的授权。'
      try {
        const refreshed = await listKeys()
        if (current()) reconcile(refreshed)
      } catch {
        if (current()) error.value += ' 网络恢复后请先刷新。'
      }
    }
  } finally {
    pending.value = undefined
  }
}

async function copy(value: string) {
  if (!value || !current()) return
  try {
    await navigator.clipboard.writeText(value)
    if (current()) toast('已复制')
  } catch {
    if (current()) toast('请选中内容手动复制')
  }
}

function dateTime(ms: number) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}
</script>

<template>
  <view class="panel agent-access" @keydown.esc.stop="close">
    <button
      v-bind="keyboardButton"
      class="row agent-open"
      :aria-expanded="expanded"
      :disabled="!expanded && !!pending"
      @tap="toggle"
    >
      <WebIcon name="network" />
      Agent 授权
      <WebIcon class="chevron" :name="expanded ? 'chevron-up' : 'chevron-down'" :size="17" />
    </button>
    <template v-if="expanded">
      <view v-if="token" class="agent-issued" tabindex="-1" role="status">
        <view class="label">令牌仅显示这一次</view>
        请先复制并妥善保存，关闭后无法再次查看。请勿分享或粘贴到对话中。
        <code class="agent-token">{{ token }}</code>
        <view class="row">
          <button v-bind="keyboardButton" class="solid agent-copy-token" @tap="copy(token)">复制令牌</button>
          <button v-bind="keyboardButton" class="agent-hide" @tap="token = ''">关闭</button>
        </view>
      </view>
      <view v-else class="section">
        <view class="label heading">新建授权</view>
        Agent 会以你的身份操作，发布的内容对社区成员公开。请只授予它需要的权限。
        <view class="row fields">
          <view class="name-field">
            <view class="label">
              Agent 名称
              <text class="limit" :class="{ error: nameLength > 32 }">{{ nameLength }}/32 字</text>
            </view>
            <input
              v-model="name"
              class="agent-name"
              aria-label="Agent 名称"
              placeholder="例如，活动助手"
              :maxlength="64"
              :disabled="!!pending"
            />
          </view>
          <view>
            <view class="label">有效期</view>
            <select v-model.number="days" class="agent-days" aria-label="有效期" :disabled="!!pending">
              <option v-for="day in [7, 30, 90]" :key="day" :value="day">{{ day }} 天</option>
            </select>
          </view>
        </view>
        <view class="between">
          <view class="label">权限范围</view>
          <text class="limit">已选 {{ scopes.length }} 项</text>
        </view>
        <view class="scopes" role="group" aria-label="权限范围">
          <button
            v-for="(label, scope) in permissions"
            v-bind="keyboardButton"
            :key="scope"
            :data-scope="scope"
            :aria-label="label"
            :aria-pressed="scopes.includes(scope)"
            :aria-disabled="scopeDisabled(scope)"
            :disabled="scopeDisabled(scope)"
            :aria-describedby="scope === 'images:upload' ? 'agent-image-hint' : undefined"
            class="row agent-scope"
            @tap="toggleScope(scope)"
          >
            <view class="row box"><WebIcon v-if="scopes.includes(scope)" name="check" :size="14" /></view>
            {{ label }}
            <text v-if="scope === 'images:upload'" class="limit">可选 · 最多 3 张</text>
          </button>
        </view>
        <view id="agent-image-hint" class="image-hint" aria-live="polite">
          <template v-if="imageTargets">
            {{ scopes.includes('images:upload') ? '可为' : '勾选后可为' }}{{ imageTargets }}配图。
            <template v-if="scopes.includes('events:create')">首张图用作活动封面。</template>
            每张小于 1.5 MiB。
          </template>
          <template v-else>先选择「发起活动」或「发布话题或动态」，才能上传图片。</template>
          评论不支持配图。
        </view>
        <button
          v-bind="keyboardButton"
          class="solid agent-create"
          :disabled="!!pending || !valid || !keys"
          @tap="request('create')"
        >
          {{ pending === 'create' ? '正在创建…' : '创建授权' }}
        </button>
      </view>
      <view v-if="error" role="alert" class="error">{{ error }}</view>
      <view class="section">
        <view class="between">
          <view class="label heading">我的授权{{ keys ? ' · ' + keys.length : '' }}</view>
          <button v-bind="keyboardButton" class="agent-refresh" :disabled="!!pending" @tap="request('list')">
            {{ pending === 'list' ? '读取中…' : '刷新' }}
          </button>
        </view>
        <view v-if="token">请先关闭上方令牌，再撤销授权。</view>
        <view v-if="keys && !keys.length">还没有授权任何 Agent</view>
        <view v-if="atLimit" class="agent-renew" role="status">
          已有 10 个授权。请先撤销一个不再使用的授权，或等授权到期后刷新列表，再创建新授权。
        </view>
        <view v-else-if="keys?.length" class="agent-renew">
          旧授权不会自动获得新权限。要调整权限，请新建授权，在 Agent 中换用新令牌，确认可用后撤销旧授权。
        </view>
        <view v-for="key in keys" :key="key.id" class="agent-key">
          <view v-if="key.id === unconfirmed" class="error">
            上次未收到令牌。请先撤销此授权，再重新创建。
          </view>
          <view class="between">
            <view class="label">{{ key.name }}</view>
            <button
              v-bind="keyboardButton"
              class="agent-revoke"
              :disabled="!!pending || !!token"
              :aria-label="'撤销 ' + key.name + ' 的授权'"
              @tap="request('revoke', key)"
            >
              撤销
            </button>
          </view>
          <view class="granted-scopes">
            <text v-for="scope in key.scopes" :key="scope">{{ permissions[scope] || scope }}</text>
          </view>
          <view>
            创建于 {{ dateTime(key.createdAt) }} · {{ key.expiresAt <= now ? '已过期' : '有效至' }}
            {{ dateTime(key.expiresAt) }}
          </view>
          <view>最近使用 {{ key.lastUsedAt ? dateTime(key.lastUsedAt) : '暂无记录' }}</view>
        </view>
      </view>
      <button v-bind="keyboardButton" class="row agent-guide" :aria-expanded="guide" @tap="guide = !guide">
        <WebIcon name="code-xml" :size="18" />
        连接 Codex 与其他 Agent
        <WebIcon class="chevron" :name="guide ? 'chevron-up' : 'chevron-down'" :size="16" />
      </button>
      <view v-if="guide" class="instructions">
        <view v-for="(url, label) in endpoints" :key="label" class="row agent-endpoint">
          <view>
            <view class="label">{{ label }}</view>
            <code>{{ url }}</code>
          </view>
          <button v-bind="keyboardButton" :aria-label="'复制 ' + label + ' 地址'" @tap="copy(url)">
            复制
          </button>
        </view>
        <view>
          在启动 Codex 的环境中设置 DN_COMMUNITY_TOKEN，值为刚复制的令牌。将以下内容加入 ~/.codex/config.toml
          后重启 Codex。
        </view>
        <code class="config">{{ config }}</code>
        <button v-bind="keyboardButton" @tap="copy(config)">复制 Codex 配置</button>
        <view>
          其他 Agent 可使用远程 MCP（Streamable HTTP），在客户端的授权设置中填写 Bearer 令牌。
          先试试「请列出社区近期活动」。发起活动时可要求只预览（dryRun 为 true），确认后再发布。
        </view>
        <view class="image-guide">
          <view class="label">如何发布带图内容</view>
          同时勾选「上传图片」和对应的发布权限。请让 Agent 先用 dryRun 预览，核对图片张数后再发布。
          <view>
            通过 MCP 调用 create_event、create_post，或通过 HTTP 调用 POST /events、POST /posts 时， 用 images
            数组按顺序传入最多 3 张 JPEG、PNG 或 WebP 图片，每张小于 1.5 MiB。
          </view>
          <view>请在本地将图片编码为以下格式，无需把编码粘贴到聊天里。接口不接受网址或文件路径。</view>
          <code class="config">data:image/png;base64,...</code>
        </view>
        <view>使用 HTTP 接口时，可先检查当前授权。</view>
        <code class="config">
          GET {{ api }}/me
          <br />
          Authorization: Bearer &lt;你的令牌&gt;
        </code>
      </view>
    </template>
  </view>
</template>

<style scoped>
.agent-access {
  margin-top: 24rpx;
  padding: 8px 16px;
  color: #586961;
  font-size: 14px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
button {
  min-height: 44px;
  color: #126b50;
  font-weight: 600;
  flex-shrink: 0;
}
button:not(.row) {
  display: flex;
  align-items: center;
  justify-content: center;
}
button:focus-visible,
.agent-name:focus-within,
.agent-days:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.agent-open,
.agent-guide {
  width: 100%;
  gap: 10px;
}
.agent-open {
  font-size: 16px;
}
.chevron {
  margin-left: auto;
}
.section,
.agent-guide,
.agent-key {
  padding: 10px 0;
  border-top: 1px solid #e5eae7;
}
.label {
  color: #192d26;
  font-size: 14px;
  font-weight: 600;
}
.heading {
  font-size: 15px;
  margin: 4px 0;
}
.limit {
  color: #586961;
  font-size: 12px;
  font-weight: 400;
}
.fields {
  margin: 14px 0;
  gap: 12px;
}
.name-field {
  flex: 1;
  min-width: 0;
}
.agent-name,
.agent-days {
  margin-top: 5px;
  padding: 0 10px;
  height: 42px;
  color: #192d26;
  border: 1px solid #dce5df;
  border-radius: 9px;
  background: #f6f9f7;
  font-size: 15px;
}
.scopes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 8px 0;
}
.agent-scope {
  gap: 6px;
  padding: 6px 7px;
  border: 1px solid #dce5df;
  border-radius: 9px;
  text-align: left;
  font-size: 13px;
  font-weight: 400;
  color: #42594d;
  line-height: 1.45;
  white-space: normal;
}
.agent-scope[aria-pressed='true'] {
  background: #ecf5ef;
  border-color: #94c6af;
  color: #09583f;
}
.agent-scope[data-scope='images:upload'] {
  grid-column: 1 / -1;
}
.agent-scope .limit {
  margin-left: auto;
}
.image-hint,
.agent-renew {
  margin-bottom: 14px;
  font-size: 13px;
}
.image-guide {
  margin: 14px 0;
  padding-top: 12px;
  border-top: 1px solid #e5eae7;
}
.granted-scopes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.granted-scopes text {
  padding: 3px 8px;
  border-radius: 6px;
  background: #ecf5ef;
  color: #126b50;
  font-size: 12px;
}
.box {
  flex: none;
  justify-content: center;
  width: 17px;
  height: 17px;
  border: 1px solid #afc3b7;
  border-radius: 5px;
  color: white;
}
.agent-scope[aria-pressed='true'] .box,
.solid {
  border-color: #126b50;
  background: #126b50;
  color: white;
}
.solid {
  padding: 0 18px;
  border-radius: 10px;
  font-size: 14px;
}
.solid:not([disabled]):hover {
  background: #09583f;
}
.error,
.agent-revoke {
  color: #ae4338;
}
.error,
.instructions {
  padding-bottom: 12px;
}
.agent-issued {
  padding: 14px;
  background: #ecf5ef;
  border-radius: 12px;
  scroll-margin-top: 90px;
}
code {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: all;
  -webkit-user-select: all;
}
.agent-token,
.config {
  margin: 10px 0;
  padding: 10px;
  background: #f6f9f7;
  color: #192d26;
  border-radius: 8px;
}
.agent-issued .row,
.between,
.agent-endpoint {
  gap: 16px;
}
.agent-endpoint {
  justify-content: space-between;
  margin-bottom: 12px;
}
@media screen and (min-width: 600px) and (max-width: 959px), screen and (min-width: 1200px) {
  .scopes {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media screen and (min-width: 960px) {
  .agent-access {
    margin-top: 14px;
    padding: 8px 22px;
    font-size: 13px;
  }
  .agent-open {
    font-size: 15px;
  }
  .agent-create {
    width: fit-content;
  }
}
</style>
