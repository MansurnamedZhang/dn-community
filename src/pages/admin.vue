<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import {
  act,
  back,
  confirm,
  detail,
  isShared,
  member,
  now,
  person,
  phase,
  state,
  timeAgo,
  toast,
} from '@/lib/store'
import type { ChatReport, Member, Report } from '@/lib/model'
import { badgeLabel } from '@/lib/memberBadges'
import AdminEvents from '@/components/AdminEvents.vue'
import AdmissionDesk from '@/components/AdmissionDesk.vue'
import Avatar from '@/components/Avatar.vue'
import BadgeEditor from '@/components/BadgeEditor.vue'
import DnIcon from '@/components/Icon.vue'
import MemberName from '@/components/MemberName.vue'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import { protectPageDraft } from '@/lib/pageRecovery'
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
const icons = ['users', 'megaphone', 'flag', 'calendar-days', 'monitor-smartphone']
// #endif

const allowed = computed(() => state.me.active && state.me.role === 'admin')
const owner = computed(() => allowed.value && state.me.management === 'owner')
const status = ref('全部')
const staffView = computed(() => status.value === '管理员')
const confirmingStaff = ref(false)
const reportCount = computed(() => state.reports.length + state.chatReports.length)
const tab = ref('成员管理')
const tabs = computed(() => [
  '成员管理',
  '社区公告',
  '举报处理',
  '活动管理',
  ...(isShared.value ? ['现场入驻'] : []),
])
const visible = ref(true)
onBeforeUnmount(() => (visible.value = false))
onHide(() => (visible.value = false))
onShow(() => (visible.value = true))
// #ifdef H5
const foreground = ref(!document.hidden)
function visibilityChange() {
  foreground.value = !document.hidden
}
document.addEventListener('visibilitychange', visibilityChange)
onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibilityChange))
// #endif
const showDesk = computed(() => {
  // #ifdef H5
  if (!foreground.value) return false
  // #endif
  return isShared.value && visible.value
})
const search = ref('')
const invite = ref('')
const loginCode = ref<{ memberId: string; code: string; expires: number; version: number }>()
let inviteCopied = false
let loginCopied = false
const registeredId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const announcement = ref('')
// #ifdef H5
protectPageDraft(
  () =>
    allowed.value &&
    (announcement.value !== state.announcement ||
      (!!invite.value && !inviteCopied) ||
      (!!loginCode.value && !loginCopied)),
)
// #endif
const pending = ref(false)
const editing = ref<{ adminId: string; memberId: string; version: number }>()
const confirmingBadge = ref(false)
const badgeBusy = computed(() => pending.value || confirmingBadge.value)
const activeCount = computed(() => state.members.filter((user) => user.active).length)
const members = computed(() => {
  const key = search.value.trim().toLowerCase()
  const matches = state.members.filter((user) => {
    if (staffView.value) {
      if (!user.active || (!owner.value && user.role !== 'admin')) return false
    } else if (status.value !== '全部' && user.active !== (status.value === '在册')) return false
    return (
      user.name.toLowerCase().includes(key) ||
      badgeLabel(user).toLowerCase().includes(key) ||
      user.id.toLowerCase().includes(key)
    )
  })
  if (!staffView.value) return matches
  return matches
    .filter((user) => user.role === 'admin')
    .concat(matches.filter((user) => user.role === 'member'))
})
const staffCount = computed(() => members.value.filter((user) => user.role === 'admin').length)
const editingUser = computed(() => {
  const session = editing.value
  if (
    !session ||
    !allowed.value ||
    session.adminId !== state.me.id ||
    tab.value !== '成员管理' ||
    staffView.value
  )
    return
  return members.value.find(
    (user) =>
      user.id === session.memberId && canEditBadge(user) && (user.badgeVersion ?? 0) === session.version,
  )
})
watch(editingUser, (user) => {
  if (!user) editing.value = undefined
})

watch(
  [() => state.me.id, allowed],
  () => {
    tab.value = '成员管理'
    status.value = '全部'
    search.value = ''
    invite.value = ''
    loginCode.value = undefined
    announcement.value = state.announcement
  },
  { immediate: true },
)
watch(
  () => state.members,
  (users) => {
    const issued = loginCode.value
    if (!issued) return
    const user = users.find((item) => item.id === issued.memberId)
    if (!user || !canReissue(user) || (user.staffVersion ?? 0) !== issued.version) loginCode.value = undefined
  },
)
watch(
  () => state.announcement,
  (value, previous) => {
    if (announcement.value === previous) announcement.value = value
  },
)
watch(now, (time) => {
  if (isShared.value && loginCode.value && time >= loginCode.value.expires) loginCode.value = undefined
})

async function request(type: string, params?: Record<string, unknown>) {
  if (!allowed.value || pending.value) return
  pending.value = true
  try {
    return await act(type, params)
  } finally {
    pending.value = false
  }
}

async function generate() {
  const message = isShared.value
    ? '请先保存当前邀请码。生成后只显示新码，未使用的旧码在原有效期内仍可使用。'
    : '请先保存当前邀请码。生成后将只显示新码，尚未使用的旧码仍然有效。'
  if (invite.value && !(await confirm('生成新邀请码？', message))) return
  const result = await request('invite')
  if (result?.invite) {
    inviteCopied = false
    invite.value = result.invite
  }
}

function canReissue(user: Member) {
  return owner.value && user.active && user.role === 'member' && registeredId.test(user.id)
}

function canSetStaff(user: Member) {
  return owner.value && user.active && user.id !== state.me.id && user.management !== 'owner'
}

async function setStaff(user: Member) {
  if (!canSetStaff(user) || pending.value || confirmingStaff.value) return
  const ownerId = state.me.id
  const { id: memberId, role, name, staffVersion: version = 0 } = user
  const grant = role === 'member'
  const operation = grant ? '设为管理员' : '撤销管理员'
  const effect = grant
    ? '可管理普通成员、公告、举报和活动' +
      (isShared.value ? '，审批现场入驻' : '') +
      '。' +
      (user.badge ? '现有马甲将移除。' : '')
    : '将恢复为普通成员，失去社区管理权限。'
  confirmingStaff.value = true
  try {
    const agreed = await confirm(
      operation + '？',
      `请核对「${name}」的成员编号\n${memberId}\n${effect}未用登录码和待确认的扫码授权将失效，已登录设备保持登录。`,
    )
    if (
      !agreed ||
      !visible.value ||
      state.me.id !== ownerId ||
      !owner.value ||
      !staffView.value ||
      tab.value !== '成员管理'
    )
      return
    const current = members.value.find((item) => item.id === memberId)
    if (
      !current ||
      !canSetStaff(current) ||
      current.name !== name ||
      current.role !== role ||
      current.badge?.label !== user.badge?.label ||
      (current.staffVersion ?? 0) !== version
    ) {
      return toast('成员信息已变化，请重新核对')
    }
    const result = await request('setStaff', { memberId, level: grant ? 'admin' : 'member', version })
    if (result && state.me.id === ownerId) toast('已' + operation)
  } finally {
    confirmingStaff.value = false
  }
}

function canEditBadge(user: Member) {
  return user.active && user.role === 'member'
}

function editBadge(user: Member) {
  if (!allowed.value || !canEditBadge(user) || badgeBusy.value) return
  editing.value =
    editing.value?.memberId === user.id
      ? undefined
      : { adminId: state.me.id, memberId: user.id, version: user.badgeVersion ?? 0 }
}

async function updateBadge(memberId: string, badge: NonNullable<Member['badge']> | null) {
  const session = editing.value
  const user = editingUser.value
  if (!session || !user || user.id !== memberId || badgeBusy.value) return
  if (!badge) {
    if (!user.badge) return
    confirmingBadge.value = true
    try {
      if (!(await confirm('撤销马甲？', '将移除「' + user.name + '」的「' + user.badge.label + '」马甲。')))
        return
    } finally {
      confirmingBadge.value = false
    }
    if (editing.value !== session || !editingUser.value) return
  }
  const result = await request('setBadge', { memberId, version: session.version, badge })
  if (!result || state.me.id !== session.adminId) return
  if (editing.value === session) editing.value = undefined
  toast(badge ? '马甲已保存' : '马甲已撤销')
}

async function generateLoginCode(user: Member) {
  if (!canReissue(user) || pending.value) return
  const ownerId = state.me.id
  const version = user.staffVersion ?? 0
  const message = isShared.value
    ? '新码 10 分钟内有效，会替换旧恢复码。使用后其他设备会退出，原登录名、密码、备用恢复码、微信绑定和 Agent 授权均失效，成员需重新设置网页登录。'
    : '新码会替换旧码，成员使用后其他设备将退出该账号。'
  if (
    !(await confirm(
      '生成一次性登录码？',
      `请核实「${user.name}」（编号 ${user.id.slice(-8)}）的身份，只将登录码交给本人。${message}`,
    ))
  )
    return
  if (ownerId !== state.me.id || !owner.value || !visible.value) return
  const current = member(user.id)
  if (!canReissue(current) || current.name !== user.name || (current.staffVersion ?? 0) !== version)
    return toast('成员信息已变化，请重新核对')
  const expires = Date.now() + 10 * 60_000
  const result = await request('invite', { memberId: user.id })
  if (!result?.invite || state.me.id !== ownerId || !owner.value) return
  loginCopied = false
  loginCode.value = { memberId: user.id, code: result.invite, expires, version }
  await nextTick()
  uni.pageScrollTo({ selector: '#login-code-owner', duration: 200 })
}

function copyCode(code?: string) {
  if (!code) return
  uni.setClipboardData({
    data: code,
    success() {
      if (code === invite.value) inviteCopied = true
      if (code === loginCode.value?.code) loginCopied = true
    },
    fail: () => toast('复制失败，请长按手动复制'),
  })
}

async function setMembership(user: Member) {
  if (user.role !== 'member') return
  const adminId = state.me.id
  const active = !user.active
  const operation = active ? '恢复' : '停用'
  const message = active
    ? '恢复后可重新访问社区，之前取消的活动、报名和撤销的马甲不会自动恢复。'
    : '停用后将禁止访问社区，撤销马甲、下架橱窗并取消其发起的未开始活动。已转账的报名待核实和退款后释放名额。请先与该成员核对其发起活动的收退款。'
  if (
    !(await confirm(
      operation + '成员资格？',
      `成员「${user.name}」（编号 ${user.id.slice(-8)}）。${message}`,
    ))
  )
    return
  if (adminId !== state.me.id || !visible.value || !allowed.value) return
  const current = member(user.id)
  if (
    current.id !== user.id ||
    current.role !== 'member' ||
    current.active === active ||
    current.name !== user.name
  )
    return toast('成员信息已变化，请重新核对')
  if (await request('membership', { memberId: user.id, active })) toast('已' + operation + '成员资格')
}

async function saveAnnouncement() {
  const text = announcement.value.trim()
  if (!text && !(await confirm('清空社区公告？', '社区内将不再显示当前公告。'))) return
  if (await request('announcement', { text })) {
    announcement.value = state.announcement
    toast(text ? '公告已更新' : '公告已清空')
  }
}

function reportedEntry(report: Report) {
  if (!report.commentId) return state.entries.find((item) => item.id === report.entryId)
}

function reportAction(report: Report) {
  const entry = reportedEntry(report)
  if (entry?.kind !== 'event' || entry.cancelled) return ''
  return entry.hidden ? '查看并恢复' : '查看并下架'
}

async function resolveChat(report: ChatReport, remove: boolean) {
  const admin = state.me.id
  const agreed = await confirm(
    remove ? '移除这条消息？' : '保留这条消息？',
    (remove ? '移除后无法恢复，发送人也会收到通知。' : '') +
      '这条消息的所有待处理举报将一起办结，并通知举报人。',
  )
  if (!agreed || admin !== state.me.id) return
  if (await request('resolveChatReport', { reportId: report.id, remove })) toast('聊天举报已处理')
}

async function resolve(report: Report, remove: boolean) {
  const listing = state.listings.find((item) => item.id === report.entryId)
  const updatedAt = listing?.updatedAt
  const entry = reportedEntry(report)
  const event = entry?.kind === 'event' ? entry : undefined
  const version = event && remove ? (event.eventVersion ?? 0) : entry?.topic?.version
  const postVersion = entry?.postVersion
  const target = listing ? '橱窗内容' : report.commentId ? '评论' : event ? '活动' : '发布内容'
  const current = listing
    ? (listing.updatedAt > report.createdAt ? '举报后内容有更新。' : '') +
      '当前为「' +
      listing.title +
      '」' +
      listing.body.slice(0, 60) +
      (listing.body.length > 60 ? '…' : '') +
      '\n'
    : event
      ? ((event.editedAt ?? 0) > report.createdAt ? '举报后活动有更新。' : '') +
        '当前活动「' +
        event.title +
        '」\n'
      : (entry && (entry.editedAt ?? 0) > report.createdAt
          ? '举报后内容有更新。当前内容：' +
            [entry.title, entry.body].filter(Boolean).join(' · ').slice(0, 80) +
            '\n'
          : '') + (entry?.topic && remove ? '话题及其进度记录和评论将一起删除。' : '')
  const message =
    current + (remove ? '移除后无法恢复，举报人将收到处理通知。' : '本次举报将办结，并通知举报人。')
  if (!(await confirm((remove ? '移除' : '保留') + '该' + target + '？', message))) return
  if (await request('resolve', { reportId: report.id, remove, updatedAt, version, postVersion }))
    toast('举报已处理')
}
</script>

<template>
  <!-- #ifdef H5 -->
  <PageBar title="社区管理" />
  <!-- #endif -->
  <view v-if="allowed" class="page admin">
    <view class="row tabs" :class="{ shared: isShared }">
      <view
        v-for="(label, index) in tabs"
        :key="label"
        class="tab"
        role="button"
        tabindex="0"
        :aria-pressed="tab === label"
        :class="{ selected: tab === label }"
        @tap="tab = label"
        @keydown.enter.prevent="tab = label"
        @keydown.space.prevent="tab = label"
      >
        <!-- #ifdef H5 -->
        <WebIcon v-if="desktop" :name="icons[index]" :size="18" />
        <!-- #endif -->
        {{ label }}
        <text v-if="label === '举报处理' && reportCount" class="counter">
          {{ reportCount > 99 ? '99+' : reportCount }}
        </text>
      </view>
    </view>

    <template v-if="tab === '成员管理'">
      <view class="panel block invite">
        <view class="between">
          <view class="section-title row">
            <!-- #ifdef H5 -->
            <WebIcon v-if="desktop" name="user-plus" color="#126b50" :size="20" />
            <!-- #endif -->
            邀请新成员
          </view>
          <button class="primary compact" :disabled="pending" @tap="generate">生成邀请码</button>
        </view>
        <view class="hint description">
          {{
            isShared
              ? '邀请码 7 天内有效，仅可使用一次，请在离开页面前保存。'
              : '每个邀请码仅可注册一次，请在离开页面前保存。'
          }}
        </view>
        <view v-if="invite" class="between invitation">
          <text user-select class="code">{{ invite }}</text>
          <button class="row copy" @tap="copyCode(invite)">
            <DnIcon name="copy" color="green" :size="30" />
            复制
          </button>
        </view>
      </view>
      <view class="panel directory">
        <view class="between">
          <view class="section-title">成员名单</view>
          <text class="hint">{{ activeCount }} 在册 · {{ state.members.length - activeCount }} 已停用</text>
        </view>
        <view v-if="staffView" class="hint description">
          {{
            owner
              ? '只有负责人可任免管理员和补发登录码。请先核对成员编号，点击头像可查看资料。'
              : '仅社区负责人可任免管理员和补发登录码。'
          }}
        </view>
        <view v-else-if="isShared && owner" class="hint description">
          <view v-if="state.me.webLoginCount !== undefined" class="web-login-count">
            已设置网页登录 {{ state.me.webLoginCount }} / {{ activeCount }} 人
          </view>
          忘记密码时可用备用码找回。只有确认身份且无法自行找回时，才补发一次性登录码。使用后需重设网页登录。
        </view>
        <view class="member-tools">
          <input v-model="search" class="field search" placeholder="搜索昵称、马甲或编号" :maxlength="64" />
          <view class="row statuses" role="group" aria-label="成员筛选">
            <button
              v-for="option in ['全部', '在册', '已停用', '管理员']"
              :key="option"
              role="button"
              tabindex="0"
              :aria-pressed="status === option"
              :class="{ active: status === option, 'staff-filter': option === '管理员' }"
              @tap="status = option"
              @keydown.enter.prevent="status = option"
              @keydown.space.prevent="status = option"
            >
              {{ option === '管理员' && owner ? '管理员设置' : option }}
            </button>
          </view>
        </view>
        <view v-if="!members.length" class="empty">没有找到该成员</view>
        <view
          v-for="(user, index) in members"
          :key="user.id"
          class="member"
          :class="{ 'staff-row': staffView }"
          :id="loginCode && loginCode.memberId === user.id ? 'login-code-owner' : ''"
        >
          <view v-if="staffView && (index === 0 || index === staffCount)" class="staff-heading">
            {{
              user.role === 'admin'
                ? '现任管理员 · ' + staffCount
                : '可任命成员 · ' + (members.length - staffCount)
            }}
          </view>
          <view class="row member-summary">
            <view class="row profile" @tap="person(user.id)">
              <Avatar :user="user" :size="80" />
              <view class="identity">
                <view class="name"><MemberName :user="user" wrap /></view>
                <view v-if="staffView" class="hint staff-id">
                  {{ user.management === 'owner' ? '负责人 · ' : '' }}编号 {{ user.id.slice(-8) }}
                </view>
                <view v-else class="hint" :class="{ inactive: !user.active }">
                  {{ user.active ? '在册成员' : '已停用' }}
                </view>
              </view>
            </view>
            <button
              v-if="staffView && canSetStaff(user)"
              class="secondary compact"
              :class="user.role === 'admin' ? 'danger staff-revoke' : 'staff-grant'"
              role="button"
              tabindex="0"
              :disabled="pending || confirmingStaff"
              @tap="setStaff(user)"
              @keydown.enter.prevent="setStaff(user)"
              @keydown.space.prevent="setStaff(user)"
            >
              {{ user.role === 'admin' ? '撤销管理员' : '设为管理员' }}
            </button>
            <button
              v-if="!staffView && canEditBadge(user)"
              class="secondary compact badge-edit"
              :aria-expanded="editingUser && editingUser.id === user.id"
              :disabled="badgeBusy"
              @tap="editBadge(user)"
            >
              {{ user.badge ? '编辑马甲' : '设置马甲' }}
            </button>
            <button
              v-if="!staffView && canReissue(user)"
              class="secondary compact reissue"
              :disabled="pending"
              @tap="generateLoginCode(user)"
            >
              登录码
            </button>
            <button
              v-if="!staffView && user.role !== 'admin'"
              class="secondary compact"
              :class="{ danger: user.active }"
              :disabled="pending"
              @tap="setMembership(user)"
            >
              {{ user.active ? '停用' : '恢复' }}
            </button>
          </view>
          <BadgeEditor
            v-if="editingUser && editingUser.id === user.id"
            :user="user"
            :busy="badgeBusy"
            @cancel="editing = undefined"
            @save="updateBadge(user.id, $event)"
          />
          <view v-if="!staffView && owner && loginCode && loginCode.memberId === user.id" class="invitation">
            <view class="between">
              <text user-select class="code">{{ loginCode.code }}</text>
              <button class="row copy" @tap="copyCode(loginCode?.code)">
                <DnIcon name="copy" color="green" :size="30" />
                复制
              </button>
            </view>
            <view class="instructions">
              请私下转交给「{{ user.name }}」本人。{{
                isShared ? '登录码 10 分钟内有效，' : '登录码'
              }}仅可使用一次，登录后其他设备将退出该账号。
            </view>
          </view>
        </view>
      </view>
    </template>

    <template v-else-if="tab === '社区公告'">
      <view class="panel announcement">
        <view class="between">
          <view class="section-title">社区公告</view>
          <text class="hint">{{ announcement.length }}/300</text>
        </view>
        <textarea
          v-model="announcement"
          class="field editor"
          placeholder="填写面向全体成员的公告"
          :maxlength="300"
          :disabled="pending"
        />
        <view class="hint">保存后全体成员可见，留空保存可撤下公告。</view>
        <button
          class="primary save"
          :disabled="pending || announcement.trim() === state.announcement"
          @tap="saveAnnouncement"
        >
          {{ announcement.trim() ? '保存公告' : '清空公告' }}
        </button>
      </view>
      <!-- #ifdef H5 -->
      <view v-if="desktop" class="panel current">
        <view class="section-title">当前公告</view>
        <view class="published">{{ state.announcement || '暂未发布公告' }}</view>
      </view>
      <!-- #endif -->
    </template>

    <AdminEvents v-else-if="tab === '活动管理'" />

    <template v-else-if="tab === '现场入驻'">
      <AdmissionDesk v-if="isShared" :key="state.me.id" :visible="showDesk" />
    </template>

    <template v-else>
      <view v-if="!reportCount" class="panel empty reports">
        <!-- #ifdef H5 -->
        <view v-if="desktop" class="row placeholder"><WebIcon name="badge-check" :size="26" /></view>
        <!-- #endif -->
        暂无待处理的举报
      </view>
      <view v-for="report in state.chatReports" :key="report.id" class="panel block reports chat-report">
        <view class="between">
          <text class="tag">{{ report.kind === 'event' ? '活动群举报' : '私聊举报' }}</text>
          <text class="hint">{{ timeAgo(report.createdAt) }}</text>
        </view>
        <view class="row reason">
          <view class="cut"><MemberName :user="member(report.reporterId)" /></view>
          <text>举报了</text>
          <view class="cut"><MemberName :user="member(report.senderId)" /></view>
          <text>的消息</text>
        </view>
        <view class="reason-text">{{ report.reason }}</view>
        <view class="chat-quote reason-text" selectable user-select>{{ report.body }}</view>
        <view class="row actions">
          <button
            class="secondary decision"
            role="button"
            tabindex="0"
            :disabled="pending"
            @tap="resolveChat(report, false)"
            @keydown.enter.prevent="resolveChat(report, false)"
            @keydown.space.prevent="resolveChat(report, false)"
          >
            保留消息
          </button>
          <button
            class="secondary danger decision"
            role="button"
            tabindex="0"
            :disabled="pending"
            @tap="resolveChat(report, true)"
            @keydown.enter.prevent="resolveChat(report, true)"
            @keydown.space.prevent="resolveChat(report, true)"
          >
            移除消息
          </button>
        </view>
      </view>
      <view v-for="report in state.reports" :key="report.id" class="panel block reports">
        <view class="between">
          <text class="tag">{{ report.commentId ? '评论举报' : '内容举报' }}</text>
          <text class="hint">{{ timeAgo(report.createdAt) }}</text>
        </view>
        <view class="row reason">
          <view class="cut"><MemberName :user="member(report.reporterId)" /></view>
          <text>举报了{{ report.commentId ? '评论' : '内容' }}</text>
        </view>
        <view class="reason-text">{{ report.reason }}</view>
        <view
          class="row quote"
          role="button"
          tabindex="0"
          @tap="detail(report.entryId, report.commentId)"
          @keydown.enter.prevent="detail(report.entryId, report.commentId)"
          @keydown.space.prevent="detail(report.entryId, report.commentId)"
        >
          <view class="excerpt">{{ report.excerpt || '查看原文' }}</view>
          <text v-if="reportAction(report)" class="report-event">{{ reportAction(report) }}</text>
          <DnIcon name="chevron-right" color="muted" :size="32" />
        </view>
        <view class="row actions">
          <button class="secondary decision" :disabled="pending" @tap="resolve(report, false)">
            保留内容
          </button>
          <button class="secondary danger decision" :disabled="pending" @tap="resolve(report, true)">
            移除{{ report.commentId ? '评论' : '内容' }}
          </button>
        </view>
      </view>
    </template>
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">仅社区管理员可访问，点此返回</view>
</template>

<style scoped>
.admin {
  padding-top: 24rpx;
  padding-bottom: calc(56rpx + env(safe-area-inset-bottom));
}
.tabs {
  padding: 8rpx;
  margin-bottom: 28rpx;
  border-radius: 22rpx;
  background: #e9ede8;
}
.tab {
  flex: 1;
  white-space: nowrap;
  line-height: 72rpx;
  text-align: center;
  color: #78837d;
  font-weight: 600;
  font-size: 27rpx;
}
.selected {
  background: #fff;
  border-radius: 16rpx;
  color: #167450;
}
.counter {
  margin-left: 6rpx;
  font-size: 24rpx;
  color: #b8483d;
}
@media screen and (max-width: 959px) {
  .shared .tab {
    position: relative;
    font-size: 25rpx;
    min-width: 0;
  }
  .shared .counter {
    position: absolute;
    top: -9rpx;
    right: -5rpx;
    z-index: 1;
    border-radius: 18rpx;
    padding: 0 7rpx;
    line-height: 28rpx;
    font-size: 20rpx;
    background: #b8483d;
    color: #fff;
  }
}
.block {
  margin-bottom: 24rpx;
  word-break: break-all;
}
.compact,
.copy {
  flex-shrink: 0;
  margin: 0;
  padding: 0 24rpx;
  min-height: 64rpx;
  line-height: 64rpx;
  font-size: 26rpx;
  border-radius: 36rpx;
}
.badge-edit,
.reissue {
  margin-right: 14rpx;
  color: #167450;
  background: #e4f2e8;
}
.badge-edit {
  background: #e9f3ff;
  color: #255b94;
}
.instructions {
  padding-bottom: 8rpx;
  color: #365e4b;
  font-size: 24rpx;
  word-break: break-all;
}
.description {
  margin-top: 18rpx;
}
.invitation {
  margin-top: 24rpx;
  border-radius: 18rpx;
  padding: 14rpx 22rpx;
  background: #e4f2e8;
}
.code {
  font-size: 32rpx;
  font-weight: 700;
  letter-spacing: 3rpx;
}
.copy {
  padding: 0;
  gap: 10rpx;
  color: #167450;
  background: transparent;
}
.directory {
  padding-bottom: 8rpx;
}
.search {
  margin: 22rpx 0 8rpx;
}
.member {
  padding: 24rpx 0;
}
.member + .member {
  border-top: 1rpx solid #edf0ed;
}
.member-summary {
  flex-wrap: wrap;
  justify-content: flex-end;
  row-gap: 16rpx;
}
.profile,
.identity,
.excerpt {
  flex: 1;
  min-width: 0;
}
.identity {
  margin: 0 18rpx 0 20rpx;
}
.member-summary .profile {
  flex-basis: 100%;
}
.staff-row .profile {
  flex-basis: 0;
}
.staff-grant {
  background: #e4f2e8;
  color: #126b50;
}
.staff-heading {
  margin-bottom: 14px;
  color: #126b50;
  font-size: 14px;
  font-weight: 650;
}
.staff-id {
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.statuses .active {
  background: #dfeee6;
  color: #126b50;
  font-weight: 650;
}
@media screen and (max-width: 959px) {
  .statuses {
    gap: 4px;
    margin-top: 12px;
  }
  .statuses button {
    flex: 1;
    min-height: 38px;
    line-height: 38px;
    font-size: 13px;
    color: #607169;
    border-radius: 9px;
    white-space: nowrap;
  }
  .statuses .staff-filter {
    flex: 1.6;
  }
  .staff-row .compact {
    min-height: 40px;
    font-size: 13px;
    padding: 0 12px;
  }
}
.name {
  margin-bottom: 6rpx;
  font-weight: 600;
  word-break: break-all;
}
.editor {
  margin: 26rpx 0 16rpx;
  height: 360rpx;
  width: 100%;
}
.save {
  margin-top: 36rpx;
}
.reason {
  gap: 6px;
  flex-wrap: wrap;
  margin: 24rpx 0 10rpx;
  font-weight: 600;
}
.reason-text {
  white-space: pre-wrap;
}
.quote,
.chat-quote {
  background: #f6f7f4;
  padding: 24rpx;
  border-radius: 18rpx;
  margin: 24rpx 0;
}
.excerpt {
  margin-right: 20rpx;
  font-size: 26rpx;
  line-height: 1.6;
}
.report-event {
  flex: none;
  font-size: 26rpx;
  font-weight: 600;
  color: #126b50;
}
.actions {
  gap: 20rpx;
}
.decision {
  flex: 1;
  margin: 0;
}
.danger {
  background: #fff1ee;
  color: #b8483d;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .admin {
    width: min(1120px, 100% - 64px);
    max-width: none;
    padding: 28px 0 64px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(286px, 30%);
    align-items: start;
    gap: 22px;
    font-size: 15px;
  }
  .admin .panel {
    padding: 24px;
    margin: 0;
  }
  .admin .section-title {
    font-size: 18px;
    gap: 10px;
  }
  .tabs {
    grid-column: 1 / -1;
    margin: 0;
    padding: 0;
    border-radius: 0;
    background: transparent;
    gap: 12px;
  }
  .tab {
    flex: none;
    display: flex;
    gap: 8px;
    align-items: center;
    line-height: 40px;
    background: transparent;
    padding: 0 16px;
    font-size: 15px;
    cursor: pointer;
    color: #56675e;
    border-radius: 10px;
  }
  .tab:hover,
  .statuses button:hover {
    background: #edf2ef;
  }
  .tab.selected {
    background: #dfeee6;
    color: #126b50;
    font-weight: 650;
  }
  .counter {
    font-size: 12px;
    margin: 0;
    padding: 0 7px;
    background: #b8483d;
    color: white;
    line-height: 19px;
    border-radius: 12px;
  }
  .admin .directory {
    grid-area: 2 / 1;
    padding-bottom: 8px;
  }
  .description,
  .admin .hint,
  .instructions {
    font-size: 13px;
    line-height: 1.65;
  }
  .member-tools {
    margin: 18px 0 6px;
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .search {
    margin: 0;
    flex: 1;
    min-width: 0;
    height: 40px;
    font-size: 14px;
  }
  .field:focus-within {
    box-shadow: 0 0 0 2px #c4dfd0;
  }
  .statuses {
    gap: 4px;
  }
  .statuses button {
    font-size: 14px;
    color: #607169;
    padding: 0 13px;
    border-radius: 9px;
    line-height: 34px;
  }
  .member {
    padding: 16px 0;
    scroll-margin-top: 90px;
  }
  .member-summary .profile {
    flex-basis: 0;
    cursor: pointer;
  }
  .profile:hover .name {
    color: #126b50;
  }
  .identity {
    margin: 0 14px;
  }
  .name {
    margin-bottom: 2px;
  }
  .identity .hint {
    font-size: 12px;
  }
  .identity .inactive {
    color: #7b645d;
  }
  .badge-edit,
  .reissue {
    margin-right: 8px;
  }
  .compact,
  .decision,
  .save {
    font-size: 14px;
    border-radius: 9px;
    padding: 0 16px;
    line-height: 1.5;
    min-height: 36px;
  }
  .secondary:hover {
    filter: brightness(0.97);
  }
  .invite {
    grid-area: 2 / 2;
    display: grid;
    position: sticky;
    top: 100px;
  }
  .invite > .between:first-child {
    display: contents;
  }
  .invite .primary {
    order: 1;
    margin-top: 18px;
    min-height: 40px;
  }
  .invitation {
    padding: 10px 14px;
    margin-top: 14px;
    gap: 8px;
    border-radius: 10px;
  }
  .code {
    font-family: ui-monospace, monospace;
    font-size: 17px;
    letter-spacing: 1px;
    user-select: all;
    overflow-wrap: anywhere;
  }
  .copy:hover {
    text-decoration: underline;
  }
  .editor {
    margin: 18px 0 12px;
    height: 200px;
    font-size: 15px;
  }
  .save {
    margin: 24px 0 0 auto;
    width: 126px;
    min-height: 40px;
  }
  .published {
    margin-top: 14px;
    color: #54695f;
    font-size: 14px;
    line-height: 1.75;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .reports {
    grid-column: 1 / -1;
  }
  .reports.empty {
    padding: 90px 24px;
  }
  .placeholder {
    margin: 0 auto 14px;
    border-radius: 50%;
    width: 56px;
    height: 56px;
    justify-content: center;
    color: #126b50;
    background: #e5f4ed;
  }
  .reason {
    margin: 18px 0 8px;
  }
  .quote,
  .chat-quote {
    margin: 18px 0;
    padding: 15px 18px;
  }
  .quote {
    cursor: pointer;
  }
  .quote:hover {
    background: #edf5ef;
  }
  .excerpt,
  .report-event {
    font-size: 14px;
  }
  .actions {
    justify-content: flex-end;
    gap: 12px;
  }
  .decision {
    flex: none;
  }
}
/* #endif */
</style>
