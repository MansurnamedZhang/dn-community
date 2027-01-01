import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { onShow, onHide } from '@dcloudio/uni-app'
import {
  agentKeys,
  isShared,
  state,
  confirm,
  toast,
  now,
  loginGuard,
  type AgentAction,
  type AgentHistory,
  type AgentKey,
  type AgentResult,
} from '@/lib/store'

export const permissions = [
  { id: 'events:read', title: '查看活动', hint: '活动详情和讨论' },
  { id: 'events:create', title: '发起活动', hint: '发起免费活动' },
  { id: 'events:rsvp', title: '参与活动', hint: '报名或退出免费活动' },
  { id: 'posts:read', title: '查看帖子', hint: '话题、动态和评论' },
  { id: 'posts:create', title: '发布帖子', hint: '发起话题或分享动态' },
  { id: 'posts:edit', title: '编辑本人帖子', hint: '含你手动发布的旧帖' },
  { id: 'comments:create', title: '发表评论', hint: '参与讨论或回复' },
  { id: 'images:upload', title: '上传图片', hint: '发布时添加配图' },
]
export const presets = [
  { title: '只读助手', scopes: ['events:read', 'posts:read'] },
  { title: '活动助手', scopes: ['events:read', 'events:create'] },
  { title: '内容助手', scopes: ['posts:read', 'posts:create', 'comments:create'] },
]
export const label = (id: string) => permissions.find((p) => p.id === id)?.title || id
export const actions: Record<string, string> = {
  create: '创建授权',
  update: '调整授权',
  rotate: '换发令牌',
  pause: '暂停授权',
  resume: '恢复授权',
  revoke: '撤销授权',
  create_event: '发起活动',
  create_post: '发布帖子',
  edit_post: '编辑帖子',
  join_event: '报名活动',
  leave_event: '退出活动',
  comment: '发表评论',
}
export const dateTime = (ms: number) =>
  new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

// The request reference has no authority. Only the server generates tokens.
function reference() {
  // #ifdef H5
  if (typeof globalThis.crypto?.randomUUID === 'function') return crypto.randomUUID()
  // #endif
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16)
    return (c === 'x' ? n : (n & 3) | 8).toString(16)
  })
}
type Screen = 'list' | 'history' | 'guide' | 'form' | 'issued'
export function useAccess() {
  const allowed = computed(() =>
    isShared.value && state.me.active && state.agentAccess === true ? state.me.id : '',
  )
  const screen = ref<Screen>('list')
  const pending = ref<AgentAction>()
  const error = ref('')
  const keys = ref<AgentKey[]>([])
  const loaded = ref(false)
  const history = ref<AgentHistory[]>([])
  const unconfirmed = ref('')
  const editing = ref<AgentKey>()
  const renew = ref(false)
  const name = ref('')
  const days = ref(30)
  const scopes = ref<string[]>([])
  const previewOnly = ref(false)
  const copied = ref(false)
  const issuedName = ref('')
  const issuedPaused = ref(false)
  const selectedPreset = computed(() => presets.findIndex((p) => same(p.scopes, scopes.value)))
  const target = computed(() => {
    const events = scopes.value.includes('events:create'),
      posts = scopes.value.includes('posts:create')
    return events && posts ? '活动、话题和动态' : events ? '活动' : posts ? '话题和动态' : ''
  })
  const scopeOptions = computed(() =>
    permissions.map((p) => ({
      ...p,
      checked: scopes.value.includes(p.id),
      disabled: p.id === 'images:upload' && !target.value,
    })),
  )
  const hasWrite = computed(() => scopes.value.some((s) => !s.endsWith(':read')))
  const expanded = computed(() => {
    const old = editing.value
    return (
      !!old && ((old.previewOnly && !previewOnly.value) || scopes.value.some((s) => !old.scopes.includes(s)))
    )
  })
  const rotating = computed(() => expanded.value || renew.value)
  const nameLength = computed(() => [...name.value.trim()].length)
  const valid = computed(() => {
    if (
      !loaded.value ||
      pending.value ||
      !scopes.value.length ||
      nameLength.value < 1 ||
      nameLength.value > 32
    )
      return false
    const old = editing.value
    if (!old) return !unconfirmed.value && keys.value.length < 10
    if (old.expiresAt <= now.value) return false
    if (rotating.value) return !unconfirmed.value || unconfirmed.value === old.id
    return (
      name.value.trim() !== old.name ||
      previewOnly.value !== old.previewOnly ||
      !same(scopes.value, old.scopes)
    )
  })

  // Keep the credential out of Vue, the rendered WeChat data tree and all storage.
  let secret = ''
  let slot = ''
  let requestId = ''
  // Keep the previous unresolved grant id while its replacement is in flight.
  // A second lost response or rate limit must not hide the first warning.
  let previousId = ''
  const manualAvailable = ref(false)
  let visible = false
  let generation = 0
  function wipe() {
    secret = ''
    manualAvailable.value = false
    issuedName.value = ''
    copied.value = false
    issuedPaused.value = false
  }
  function remember(value: string, previous = '') {
    requestId = value
    previousId = previous
    const refValue = previous ? value + '|' + previous : value
    if (!value) unconfirmed.value = ''
    try {
      // #ifdef H5
      if (value) sessionStorage.setItem(slot, refValue)
      else sessionStorage.removeItem(slot)
      // #endif
      // #ifdef MP-WEIXIN
      if (value) uni.setStorageSync(slot, refValue)
      else uni.removeStorageSync(slot)
      // #endif
    } catch {}
  }
  function readReference() {
    requestId = ''
    slot = 'dn.issue.' + allowed.value
    try {
      // #ifdef H5
      requestId = sessionStorage.getItem(slot) || ''
      // #endif
      // #ifdef MP-WEIXIN
      requestId = uni.getStorageSync(slot) || ''
      // #endif
    } catch {}
    const [request, previous] = String(requestId).split('|')
    requestId = request
    previousId = /^[a-f0-9]{64}$/.test(previous) ? previous : ''
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)) requestId = ''
  }
  function changeScreen(next: Screen) {
    wipe()
    error.value = ''
    screen.value = next
    if (next !== 'form') editing.value = undefined
    uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  }
  function start(key?: AgentKey, replace = false) {
    if (pending.value || !loaded.value) return
    editing.value = key
    renew.value = replace
    name.value = key?.name ?? ''
    scopes.value = [...(key?.scopes ?? presets[0].scopes)]
    previewOnly.value = key?.previewOnly ?? false
    days.value = 30
    changeScreen('form')
  }
  function select(id: string) {
    if (pending.value) return
    const current = new Set(scopes.value)
    if (current.has(id)) {
      current.delete(id)
      if (id === 'posts:read') current.delete('posts:edit')
    } else {
      if (id === 'images:upload' && !target.value) return
      if (id === 'posts:edit') current.add('posts:read')
      current.add(id)
    }
    if (!current.has('events:create') && !current.has('posts:create')) current.delete('images:upload')
    scopes.value = permissions.filter((p) => current.has(p.id)).map((p) => p.id)
  }

  function reconcile(data: AgentResult) {
    loaded.value = true
    keys.value = data.keys
    history.value = data.history
    if (data.issuedId) unconfirmed.value = data.issuedId
    else if (previousId) unconfirmed.value = previousId
    if (unconfirmed.value && !data.keys.some((k) => k.id === unconfirmed.value)) remember('')
  }
  function list() {
    return agentKeys('list', requestId ? { requestId } : {})
  }
  async function request(action: AgentAction, key?: AgentKey) {
    if (!allowed.value || !visible || pending.value) return
    const issuing = action === 'create' || action === 'rotate'
    const editingForm = issuing || action === 'update'
    if (editingForm && (!valid.value || screen.value !== 'form')) return
    const version = generation
    const session = loginGuard()
    const current = () => generation === version && visible && allowed.value && session()
    const fields = { name: name.value.trim(), scopes: [...scopes.value], previewOnly: previewOnly.value }
    const replacingLost = action === 'rotate' && key?.id === unconfirmed.value
    pending.value = action
    error.value = ''
    let sent = false
    try {
      const input: Record<string, unknown> = key ? { id: key.id, revision: key.revision } : {}
      if (editingForm) {
        Object.assign(input, fields)
        const edit = fields.scopes.includes('posts:edit')
        if (action === 'rotate' || (action === 'create' && edit)) {
          const warning = action === 'rotate' ? '旧令牌会立即失效，需要在工具里重新配置。' : ''
          const permission = edit
            ? fields.previewOnly
              ? '允许预览本人帖子修改。'
              : '允许修改你发布的所有话题和动态，包括手动发布的旧帖。'
            : ''
          const impact = fields.previewOnly
            ? '仅预览，不会写入社区。'
            : hasWrite.value
              ? '可执行已勾选的操作。'
              : '仅可读取。'
          if (
            !(await confirm(
              action === 'rotate' ? '确认换发令牌？' : '允许编辑本人帖子？',
              warning + permission + impact,
            ))
          )
            return
        }
        if (!current()) return
        if (issuing) {
          if (replacingLost && previousId !== key?.id) remember(reference(), key?.id)
          else if (!requestId) remember(reference())
          input.requestId = requestId
          input.days = days.value
        }
      } else if (key && action !== 'pause') {
        const revoke = action === 'revoke'
        if (
          !(await confirm(
            revoke ? '撤销授权？' : '恢复授权？',
            '「' + key.name + '」' + (revoke ? '的令牌将立即作废，无法恢复。' : '将重新获得列表中的权限。'),
          ))
        )
          return
      }
      if (!current()) return
      sent = true
      const result = await (action === 'list' ? list() : agentKeys(action, input))
      if (!current()) return
      if (issuing && !result.token) throw new Error('未收到令牌，请核对授权。')
      reconcile(result)
      if (issuing) {
        changeScreen('issued')
        secret = result.token!
        issuedName.value = fields.name
        issuedPaused.value = !!key?.paused
      } else if (action !== 'list') {
        if (action === 'update') changeScreen('list')
        toast(
          (
            { update: '授权已更新', pause: '已暂停', resume: '已恢复', revoke: '已撤销授权' } as Record<
              string,
              string
            >
          )[action],
        )
      }
    } catch (reason) {
      if (!current()) return
      const message = reason instanceof Error ? reason.message : '操作失败，请刷新后重试。'
      if (sent && action !== 'list') {
        // Never repeat a write on timeout. Fetch the owner's actual grants instead.
        const status = (reason as { status?: number })?.status
        if (status === 400 || status === 429) {
          error.value = message
          return
        }
        changeScreen('list')
        loaded.value = false
        try {
          const latest = await list()
          if (!current()) return
          reconcile(latest)
        } catch {
          if (current()) error.value = '网络中断，请先刷新并核对授权状态。'
          return
        }
      }
      if (current()) error.value = message
    } finally {
      if (version === generation) pending.value = undefined
    }
  }
  function save() {
    return request(!editing.value ? 'create' : rotating.value ? 'rotate' : 'update', editing.value)
  }

  async function copy(value?: string) {
    const tokenCopy = value === undefined
    const data = tokenCopy ? secret : value
    if (!visible || !allowed.value || !data || !loginGuard()()) return
    const version = generation
    try {
      // #ifdef H5
      await navigator.clipboard.writeText(data)
      // #endif
      // #ifdef MP-WEIXIN
      await new Promise<void>((resolve, reject) =>
        uni.setClipboardData({ data, showToast: false, success: () => resolve(), fail: reject }),
      )
      // #endif
      if (generation !== version) return
      if (tokenCopy && secret === data) {
        remember('')
        manualAvailable.value = false
        copied.value = true
      }
      toast(tokenCopy ? '令牌已复制' : '已复制')
    } catch {
      if (generation !== version) return
      if (tokenCopy && secret === data) manualAvailable.value = true
      toast('复制失败，请允许访问剪贴板后重试')
    }
  }
  function manualCopy() {
    // #ifdef H5
    if (!manualAvailable.value || !visible || !secret || !allowed.value || !loginGuard()()) return
    // Avoid a plaintext reactive property or any token in the page DOM.
    const response = window.prompt('请在安全环境中复制令牌。完成后按「确定」，无需输入其他内容。', secret)
    if (response === secret && secret) {
      remember('')
      manualAvailable.value = false
      copied.value = true
    }
    // #endif
  }
  function reset() {
    generation++
    pending.value = undefined
    wipe()
    keys.value = []
    history.value = []
    loaded.value = false
    editing.value = undefined
    unconfirmed.value = ''
    name.value = ''
    screen.value = 'list'
    error.value = ''
    if (visible && allowed.value) {
      readReference()
      void request('list')
    }
  }
  function show() {
    if (visible) return
    visible = true
    reset()
  }
  function hide() {
    visible = false
    reset()
  }
  watch(allowed, reset, { flush: 'sync' })
  onShow(show)
  onHide(hide)
  onBeforeUnmount(hide)
  // #ifdef H5
  function visibility() {
    if (document.hidden) hide()
    else if (getCurrentPages().slice(-1)[0]?.route === 'agents/access') show()
  }
  document.addEventListener('visibilitychange', visibility)
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibility))
  // #endif
  return {
    allowed,
    screen,
    keys,
    history,
    editing,
    issuedName,
    issuedPaused,
    copied,
    manualAvailable,
    manualCopy,
    loaded,
    pending,
    error,
    unconfirmed,
    selectedPreset,
    target,
    scopeOptions,
    previewOnly,
    scopes,
    name,
    nameLength,
    days,
    hasWrite,
    rotating,
    expanded,
    valid,
    changeScreen,
    start,
    select,
    request,
    save,
    copy,
  }
}
