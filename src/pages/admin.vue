<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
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
import type { Member, Report } from '@/lib/model'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'

const allowed = computed(() => state.me.active && state.me.role === 'admin')
const tab = ref('成员管理')
const tabs = ['成员管理', '社区公告', '举报处理']
const search = ref('')
const invite = ref('')
const loginCode = ref<{ memberId: string; code: string; expires: number }>()
const registeredId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const announcement = ref('')
const pending = ref(false)
const activeCount = computed(() => state.members.filter((user) => user.active).length)
const members = computed(() => {
  const key = search.value.trim().toLowerCase()
  return state.members.filter((user) => user.name.toLowerCase().includes(key))
})

watch(
  () => state.me.id,
  () => {
    invite.value = ''
    loginCode.value = undefined
    announcement.value = state.announcement
  },
  { immediate: true },
)
watch(
  () => state.members,
  (users) => {
    if (loginCode.value && !users.some((user) => user.id === loginCode.value?.memberId && canReissue(user))) {
      loginCode.value = undefined
    }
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
  if (result?.invite) invite.value = result.invite
}

function canReissue(user: Member) {
  return user.active && user.role === 'member' && registeredId.test(user.id)
}

async function generateLoginCode(user: Member) {
  if (!canReissue(user) || pending.value) return
  const message = isShared.value
    ? '新码 10 分钟内有效，会替换旧恢复码。成员使用后，其他设备将退出该账号。'
    : '新码会替换旧码，成员使用后其他设备将退出该账号。'
  if (
    !(await confirm(
      '生成一次性登录码？',
      '请核实「' + user.name + '」的身份，只将登录码交给本人。' + message,
    ))
  )
    return
  const expires = Date.now() + 10 * 60_000
  const result = await request('invite', { memberId: user.id })
  if (!result?.invite) return
  loginCode.value = { memberId: user.id, code: result.invite, expires }
  await nextTick()
  uni.pageScrollTo({ selector: '#login-code-owner', duration: 200 })
}

function copyCode(code?: string) {
  if (code) uni.setClipboardData({ data: code, fail: () => toast('复制失败，请长按手动复制') })
}

async function setMembership(user: Member) {
  const active = !user.active
  const operation = active ? '恢复' : '停用'
  const message = active
    ? '恢复后可重新访问社区，之前取消的活动和报名不会自动恢复。'
    : '适用于正式离开的成员。停用后将禁止访问社区，释放未来报名名额并取消其发起的未开始活动。保留过往内容。'
  if (!(await confirm(operation + '成员资格？', '成员「' + user.name + '」。' + message))) return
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

async function resolve(report: Report, remove: boolean) {
  const target = report.commentId ? '评论' : '发布内容'
  const message = remove ? '移除后无法恢复，举报人将收到处理通知。' : '本次举报将办结，并通知举报人。'
  if (!(await confirm((remove ? '移除' : '保留') + '该' + target + '？', message))) return
  if (await request('resolve', { reportId: report.id, remove })) toast('举报已处理')
}
</script>

<template>
  <view v-if="allowed" class="page admin">
    <view class="row tabs">
      <view
        v-for="label in tabs"
        :key="label"
        class="tab"
        :class="{ selected: tab === label }"
        @tap="tab = label"
      >
        {{ label }}
        <text v-if="label === '举报处理' && state.reports.length" class="counter">
          {{ state.reports.length }}
        </text>
      </view>
    </view>

    <template v-if="tab === '成员管理'">
      <view class="panel block">
        <view class="between">
          <view class="section-title">邀请新成员</view>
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
        <view v-if="isShared" class="hint description">
          成员无法登录时，请核实身份后再签发登录码。登录码 10 分钟内有效，使用后其他设备将退出该账号。
        </view>
        <input v-model="search" class="field search" placeholder="搜索成员昵称" :maxlength="24" />
        <view v-if="!members.length" class="empty">没有找到该成员</view>
        <view
          v-for="user in members"
          :key="user.id"
          class="member"
          :id="loginCode && loginCode.memberId === user.id ? 'login-code-owner' : ''"
        >
          <view class="row">
            <view class="row profile" @tap="person(user.id)">
              <Avatar :user="user" :size="80" />
              <view class="identity">
                <view class="name">{{ user.name }}</view>
                <view class="hint">
                  {{ user.role === 'admin' ? '管理员' : user.active ? '在册成员' : '已停用' }}
                </view>
              </view>
            </view>
            <button
              v-if="canReissue(user)"
              class="secondary compact reissue"
              :disabled="pending"
              @tap="generateLoginCode(user)"
            >
              登录码
            </button>
            <button
              v-if="user.role !== 'admin'"
              class="secondary compact"
              :class="{ danger: user.active }"
              :disabled="pending"
              @tap="setMembership(user)"
            >
              {{ user.active ? '停用' : '恢复' }}
            </button>
          </view>
          <view v-if="loginCode && loginCode.memberId === user.id" class="invitation">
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

    <view v-else-if="tab === '社区公告'" class="panel">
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

    <template v-else>
      <view v-if="!state.reports.length" class="panel empty">暂无待处理的举报</view>
      <view v-for="report in state.reports" :key="report.id" class="panel block">
        <view class="between">
          <text class="tag">{{ report.commentId ? '评论举报' : '内容举报' }}</text>
          <text class="hint">{{ timeAgo(report.createdAt) }}</text>
        </view>
        <view class="reason">
          {{ member(report.reporterId).name }} 举报了{{ report.commentId ? '评论' : '内容' }}
        </view>
        <view class="reason-text">{{ report.reason }}</view>
        <view class="row quote" @tap="detail(report.entryId, report.commentId)">
          <view class="excerpt">{{ report.excerpt || '查看原文' }}</view>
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
  margin-left: 10rpx;
  font-size: 24rpx;
  color: #b8483d;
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
.reissue {
  margin-right: 14rpx;
  color: #167450;
  background: #e4f2e8;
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
.profile,
.identity,
.excerpt {
  flex: 1;
  min-width: 0;
}
.identity {
  margin: 0 18rpx 0 20rpx;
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
  margin: 24rpx 0 10rpx;
  font-weight: 600;
}
.reason-text {
  white-space: pre-wrap;
}
.quote {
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
</style>
