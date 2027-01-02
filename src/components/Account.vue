<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  act,
  confirm,
  detail,
  eventTime,
  go,
  isShared,
  logout,
  now,
  state,
  timeAgo,
  toast,
} from '@/lib/store'
import type { ClosedPayment, Entry } from '@/lib/model'
import { attendeeCount, eventRange, status as eventStatus } from '@/lib/events'
import { paymentLabels, priceLabel } from '@/lib/money'
import ProfileCard from '@/components/ProfileCard.vue'
import DnIcon from '@/components/Icon.vue'
// #ifdef MP-WEIXIN
import DeviceCode from '@/components/DeviceCode.vue'
// #endif
// #ifdef H5
import { useDeskViewState } from '@/lib/deskViewState'
import { androidAppVersion, checkAndroidUpdate } from '@/lib/webSurface'
import { checkWebUpdate, webUpdate } from '@/lib/webUpdate'
import DevicePair from '@/components/DevicePair.vue'
import InstallGuide from '@/components/InstallGuide.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'

const desktop = useDesktop()
const apkVersion = androidAppVersion()
const updateUnavailable = ref(false)
const icons = { event: 'calendar-days', topic: 'messages-square', note: 'image' }
// #endif

const emit = defineEmits<{ events: []; navigate: [page: string] }>()
const { historyIndex: selected, securityOpen, deviceCodeVersion } = useDeskViewState()
function openWithKey(event: KeyboardEvent) {
  if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
    event.preventDefault()
    go('/agents/access')
  }
}
const listingCount = computed(
  () => state.listings.filter((e) => e.authorId === state.me.id && e.status === 'active').length,
)
const heading = computed(() => {
  // #ifdef H5
  if (desktop.value) return '我的空间'
  // #endif
  return '我的'
})
const refunds = computed(() => (selected.value === 0 ? (state.eventRefunds ?? []) : []))
const closed = computed(() => (selected.value === 0 ? (state.closedPayments ?? []) : []))
const reporting = ref('')
const reportCount = computed(() => state.reports.length + state.chatReports.length)
const policies = [
  { doc: 'privacy', label: '隐私政策', icon: 'shield-check' },
  { doc: 'terms', label: '用户协议', icon: 'circle-check' },
  { doc: 'account', label: '注销账号', icon: 'user-round' },
]

async function reportClosed(bill: ClosedPayment) {
  if (reporting.value || bill.status !== 'cancelled_pending') return
  const owner = state.me.id
  reporting.value = bill.id
  try {
    const ok = await confirm(
      '补报已转账？',
      '仅在已向「' +
        bill.title +
        '」发起人支付 ' +
        priceLabel(bill.feeFen) +
        ' 时确认。平台不会扣款，也不会恢复报名。',
    )
    if (!ok || owner !== state.me.id) return
    const result = await act('reportPayment', {
      paymentId: bill.id,
      expectedStatus: bill.status,
      expectedUpdatedAt: bill.updatedAt,
    })
    if (result && owner === state.me.id) toast('已补报，等待发起人核实')
  } finally {
    reporting.value = ''
  }
}
const groups = computed(() => {
  const id = state.me.id
  const events = state.entries.filter((item) => item.kind === 'event')
  return [
    {
      label: '我的报名',
      empty: '还没有报名活动',
      items: events.filter(
        (item) =>
          item.attendees.includes(id) ||
          !!item.admission?.mine ||
          item.payments?.some((p) => p.memberId === id),
      ),
    },
    { label: '我发起的', empty: '还没有发起活动', items: events.filter((item) => item.authorId === id) },
    {
      label: '我的帖子',
      empty: '还没有发布帖子',
      items: state.entries.filter((item) => item.kind !== 'event' && item.authorId === id),
    },
  ]
})
const current = computed(() => groups.value[selected.value]!)
// #ifdef H5
const suggestions = ['浏览活动', '发起活动', '发布话题']
function openSuggestion() {
  if (selected.value === 0) return emit('events')
  go(selected.value === 1 ? '/pages/write?kind=event' : '/pages/write?kind=topic')
}
// #endif

function summary(item: Entry) {
  if (item.kind !== 'event')
    return [item.category, timeAgo(item.createdAt), item.likes.length + ' 人点赞'].join(' · ')
  const status = item.program
    ? eventStatus(item)
    : item.cancelled
      ? '已取消'
      : (item.startsAt || 0) <= now.value
        ? '已开始'
        : attendeeCount(item) + '/' + item.capacity + ' 人报名'
  const parts = [eventRange(item), status]
  if (item.admission?.mine?.needsReconfirm && !parts.includes('待确认安排')) parts.push('待确认安排')
  if (item.hidden && status !== '已下架') parts.unshift('已下架')
  if (item.program && item.authorId === state.me.id) {
    const count = item.admission?.requests?.filter((r) => r.status === 'pending').length
    parts.push(attendeeCount(item) + '/' + item.capacity + ' 人报名')
    if (count) parts.push(count + ' 份待审核')
  }
  if (item.feeFen) {
    parts.push(priceLabel(item.feeFen) + '/人')
    const payments = item.payments || []
    const mine = payments.find((p) => p.memberId === state.me.id)
    if (mine) parts.push(paymentLabels[mine.status])
    if (item.authorId === state.me.id) {
      const count = payments.filter((p) =>
        ['reported', 'reported_exit', 'refund_requested'].includes(p.status),
      ).length
      if (count) parts.push(count + ' 笔待处理')
    }
  }
  return parts.join(' · ')
}

let confirmingSignOut = false
function signOutWithKey(event: KeyboardEvent) {
  // uni.showModal confirms on document keyup. Let only a subsequent Enter reach it.
  if (confirmingSignOut) return
  event.stopPropagation()
  void signOut()
}
async function signOut() {
  if (confirmingSignOut) return
  const user = state.me
  let message = ['member', 'admin', 'other'].includes(user.id)
    ? '退出后可切换演示身份或使用邀请码加入。'
    : '退出将清除本机登录信息。如需再次登录，请向社区负责人申请一次性登录码。'
  if (isShared.value) {
    // #ifdef H5
    message = user.webLoginSet
      ? '退出后，可用登录名和密码重新登录。请确认已妥善保存备用码，以便忘记密码时恢复账号。'
      : '你还没有设置登录账号。建议先在「我的」设置登录名和密码，或保留另一台已登录设备。' +
        (user.management === 'admin'
          ? '若全部退出，请联系负责人先撤销管理权限，再核实身份补发登录码。'
          : user.role === 'admin'
            ? '若全部退出，请联系站点维护者恢复。'
            : '若全部退出，请联系社区负责人核实身份后恢复。')
    // #endif
    // #ifdef MP-WEIXIN
    message =
      user.management === 'admin'
        ? '已绑定微信可在小程序重新登录，也可用其他已登录设备生成登录码。如无法登录，请联系负责人先撤销管理权限，再核实身份补发登录码。'
        : user.role === 'admin'
          ? '已绑定微信可在小程序重新登录。否则请先保留另一台已登录设备，全部退出后需联系站点维护者恢复。'
          : '已绑定微信可在小程序重新登录，也可用其他已登录设备生成登录码。若两种方式都不可用，请联系社区负责人恢复。'
    // #endif
  }
  confirmingSignOut = true
  try {
    if ((await confirm('退出当前账号？', message)) && state.me.id === user.id) logout()
  } finally {
    confirmingSignOut = false
  }
}
</script>

<template>
  <view class="page account">
    <view class="title heading between">
      {{ heading }}
      <!-- #ifdef H5 -->
      <DevicePair v-if="isShared && state.me.active" :key="state.me.id + ':' + deviceCodeVersion" />
      <!-- #endif -->
    </view>
    <view class="owner">
      <ProfileCard :user="state.me" editable />
      <!-- #ifdef H5 -->
      <view
        v-if="isShared && state.me.active"
        class="panel security-card"
        :class="{ invitation: !state.me.webLoginSet }"
      >
        <button
          v-if="state.me.webLoginSet"
          v-bind="keyboardButton"
          class="row account-security-open"
          @tap="securityOpen = true"
        >
          <DnIcon name="shield-check" color="green" :size="38" aria-hidden="true" />
          账号与安全
          <WebIcon name="chevron-right" color="#78837d" :size="18" />
        </button>
        <template v-else>
          <view class="row card-title">
            <DnIcon name="shield-check" color="green" :size="38" aria-hidden="true" />
            账号与安全
          </view>
          <view class="card-copy">设置登录名和密码，换设备也能登录。忘记密码时可用备用码找回账号。</view>
          <button v-bind="keyboardButton" class="primary account-setup" @tap="securityOpen = true">
            设置登录账号
          </button>
        </template>
      </view>
      <!-- #endif -->
      <button
        class="panel between my-showcase"
        role="button"
        tabindex="0"
        @keydown.enter.prevent="emit('navigate', 'my-showcase')"
        @keydown.space.prevent="emit('navigate', 'my-showcase')"
        @tap="emit('navigate', 'my-showcase')"
      >
        <view class="row action">
          <!-- #ifdef H5 -->
          <WebIcon name="tag" color="#167450" :size="19" />
          <!-- #endif -->
          我的橱窗
        </view>
        <view class="row hint">
          {{ listingCount ? '展示中 ' + listingCount + ' 件' : '展示产品、服务或闲置' }}
          <DnIcon name="chevron-right" color="muted" :size="34" />
        </view>
      </button>
      <!-- #ifdef H5 -->
      <view v-if="!desktop" class="row web-links">
        <button v-bind="keyboardButton" class="row" @tap="emit('navigate', 'members')">
          <WebIcon name="users" :size="18" />
          成员广场
        </button>
        <button v-bind="keyboardButton" class="row" @tap="emit('navigate', 'saved')">
          <WebIcon name="bookmark" :size="18" />
          收藏夹
        </button>
      </view>
      <!-- #endif -->
      <view
        v-if="state.me.active && state.me.role === 'admin'"
        class="panel between management"
        role="button"
        tabindex="0"
        @tap="go('/pages/admin')"
        @keydown.enter.prevent="go('/pages/admin')"
        @keydown.space.prevent="go('/pages/admin')"
      >
        <view class="row action">
          <DnIcon name="shield-check" color="green" :size="38" />
          社区管理
        </view>
        <view class="row">
          <text v-if="reportCount" class="pending">{{ reportCount }} 条待处理</text>
          <text v-else-if="state.me.management === 'owner'" class="hint">负责人</text>
          <DnIcon name="chevron-right" color="muted" :size="34" />
        </view>
      </view>
      <!-- #ifdef H5 -->
      <view v-if="apkVersion" class="panel between apk-version" :class="{ online: webUpdate.current }">
        <view>
          <view class="version-name">应用版本</view>
          <view class="version-id">{{ apkVersion }}</view>
        </view>
        <view class="version-action">
          <button
            class="apk-update-check"
            v-bind="keyboardButton"
            @tap="updateUnavailable = !checkAndroidUpdate()"
          >
            <WebIcon name="rotate-ccw" :size="15" />
            {{ webUpdate.current ? '检查应用更新' : '检查更新' }}
          </button>
          <view v-if="updateUnavailable" class="version-status" role="status">
            无法检查更新，请重新打开应用后重试
          </view>
        </view>
      </view>
      <view v-if="isShared && webUpdate.current" class="panel between web-version">
        <view>
          <view class="version-name">网页版本</view>
          <view class="version-id">{{ webUpdate.current.slice(0, 8) }}</view>
        </view>
        <view class="version-action">
          <button
            class="web-update-check"
            v-bind="keyboardButton"
            :disabled="webUpdate.checking || webUpdate.applying"
            @tap="checkWebUpdate(true)"
          >
            <WebIcon name="rotate-ccw" :size="15" />
            {{
              webUpdate.checking
                ? '检查中…'
                : webUpdate.target
                  ? '查看更新'
                  : apkVersion
                    ? '检查网页更新'
                    : '检查更新'
            }}
          </button>
          <view v-if="webUpdate.status" class="version-status" role="status">{{ webUpdate.status }}</view>
        </view>
      </view>
      <!-- #endif -->
      <view class="panel policy-menu">
        <button
          v-for="item in policies"
          :key="item.doc"
          class="between policy-item"
          :class="'policy-' + item.doc"
          role="button"
          tabindex="0"
          @tap="go('/pages/legal?doc=' + item.doc)"
          @keydown.enter.prevent="go('/pages/legal?doc=' + item.doc)"
          @keydown.space.prevent="go('/pages/legal?doc=' + item.doc)"
        >
          <view class="row policy-label">
            <DnIcon :name="item.icon" :color="item.doc === 'account' ? 'muted' : 'green'" :size="34" />
            {{ item.label }}
          </view>
          <DnIcon name="chevron-right" color="muted" :size="32" />
        </button>
      </view>
    </view>
    <view class="records">
      <view class="panel history">
        <view class="between history-tabs">
          <view
            v-for="(group, index) in groups"
            :key="group.label"
            class="tab"
            :class="{ active: selected === index }"
            role="button"
            tabindex="0"
            :aria-pressed="selected === index"
            @tap="selected = index"
            @keydown.enter.prevent="selected = index"
            @keydown.space.prevent="selected = index"
          >
            {{ group.label }}
            <text class="count">
              {{
                group.items.length +
                (index === 0 ? (state.eventRefunds?.length ?? 0) + (state.closedPayments?.length ?? 0) : 0)
              }}
            </text>
          </view>
        </view>
        <view v-for="bill in closed" :key="bill.id" class="closed-receipt">
          <view class="between receipt-heading">
            <text class="receipt-state">{{ paymentLabels[bill.status] }}</text>
            <text>{{ priceLabel(bill.feeFen) }}</text>
          </view>
          <view class="receipt-title">{{ bill.title }}</view>
          <view class="hint">名额已释放 · {{ eventTime(bill.closedAt) }}</view>
          <view v-if="bill.hostInactive" class="receipt-help">
            发起人账号已停用。请保留转账凭证，联系管理员协助核对。发起人恢复账号后可处理账单。
          </view>
          <view v-if="bill.status === 'cancelled_pending'" class="receipt-help">
            如已付款，请补报转账。未付款请勿再付，联系发起人核实未收款。账单核清后才能注销。
          </view>
          <view v-else class="receipt-help">
            {{
              bill.status === 'reported_exit'
                ? '已补报，请等待发起人核实，无需重复付款。'
                : '发起人已确认收款，请留意线下退款。'
            }}
          </view>
          <button
            v-if="bill.status === 'cancelled_pending'"
            class="secondary receipt-action"
            role="button"
            tabindex="0"
            :disabled="!!reporting"
            @tap="reportClosed(bill)"
            @keydown.enter.prevent="reportClosed(bill)"
            @keydown.space.prevent="reportClosed(bill)"
          >
            补报已转账
          </button>
        </view>
        <view v-if="!current.items.length && !refunds.length && !closed.length" class="empty">
          <!-- #ifdef H5 -->
          <view v-if="desktop" class="row placeholder">
            <WebIcon :name="selected === 2 ? 'messages-square' : 'calendar-days'" :size="24" />
          </view>
          <!-- #endif -->
          {{ current.empty }}
          <!-- #ifdef H5 -->
          <button
            v-if="desktop"
            tabindex="0"
            role="button"
            class="quick-create"
            @tap="openSuggestion"
            @keydown.enter.prevent="openSuggestion"
            @keydown.space.prevent="openSuggestion"
          >
            {{ suggestions[selected] }}
          </button>
          <!-- #endif -->
        </view>
        <view
          v-for="item in current.items"
          :key="item.id"
          class="between entry"
          role="button"
          tabindex="0"
          @keydown.enter.prevent="detail(item.id)"
          @keydown.space.prevent="detail(item.id)"
          @tap="detail(item.id)"
        >
          <!-- #ifdef H5 -->
          <view v-if="desktop" class="row icon" :class="item.kind">
            <WebIcon :name="icons[item.kind]" :size="19" />
          </view>
          <!-- #endif -->
          <view class="main">
            <view class="subject">{{ item.title || item.body || '图片分享' }}</view>
            <view class="hint">{{ summary(item) }}</view>
          </view>
          <DnIcon name="chevron-right" color="muted" :size="32" />
        </view>
        <view v-for="refund in refunds" :key="refund.id" class="refund-record">
          <view class="subject">{{ refund.title }}</view>
          <view class="hint">
            已下架 · 已登记退款 {{ priceLabel(refund.feeFen) }} · {{ eventTime(refund.updatedAt) }}
          </view>
        </view>
      </view>
      <!-- #ifdef MP-WEIXIN -->
      <DeviceCode v-if="isShared" :key="state.me.id" />
      <!-- #endif -->
      <button
        v-if="isShared && state.me.active && state.agentAccess"
        class="panel row agent-open"
        role="button"
        tabindex="0"
        @keydown="openWithKey"
        @tap="go('/agents/access')"
      >
        <view class="agent-symbol"><DnIcon name="shield-check" color="green" :size="39" /></view>
        <view class="agent-summary">
          <view>Agent 授权</view>
          <view class="agent-caption">连接 Codex、OpenBot，管理权限与使用记录</view>
        </view>
        <DnIcon name="chevron-right" color="muted" :size="32" />
      </button>
      <!-- #ifdef H5 -->
      <InstallGuide v-if="isShared" class="account-install" />
      <!-- #endif -->
    </view>
    <button
      class="row sign-out"
      role="button"
      tabindex="0"
      @keyup.enter.prevent="signOutWithKey"
      @keydown.space.prevent="signOut"
      @tap="signOut"
    >
      <DnIcon name="log-out" color="muted" :size="32" />
      {{ isShared ? '退出登录' : '切换身份 / 退出登录' }}
    </button>
  </view>
</template>

<style scoped>
.agent-open {
  width: 100%;
  margin-top: 22rpx;
  gap: 22rpx;
  text-align: left;
  color: #1c352c;
}
.agent-symbol {
  border-radius: 24rpx;
  padding: 16rpx;
  background: #eaf5ee;
}
.agent-summary {
  flex: 1;
  font-weight: 650;
  line-height: 1.5;
}
.agent-caption {
  font-weight: 400;
  color: #64776e;
  font-size: 24rpx;
  margin-top: 5rpx;
}
.closed-receipt {
  margin: 14px 0;
  border-radius: 14px;
  padding: 14px;
  background: #f3f8f4;
  border: 1px solid #dceae1;
  overflow-wrap: anywhere;
}
.receipt-heading {
  font-weight: 650;
  color: #155e47;
  font-size: 16px;
}
.receipt-state {
  font-size: 13px;
}
.receipt-title {
  font-size: 15px;
  font-weight: 600;
  margin: 8px 0 2px;
}
.receipt-help {
  color: #4f655c;
  margin-top: 8px;
  font-size: 13px;
}
.receipt-action {
  min-height: 42px;
  margin-top: 12px;
  background: white;
  color: #126448;
  border: 1px solid #b7d3c2;
  font-size: 14px;
}
.refund-record {
  padding: 16px 0;
  border-top: 1px solid #edf0ed;
  overflow-wrap: anywhere;
}
.heading {
  margin-bottom: 28rpx;
}
/* #ifdef MP-WEIXIN */
/* Keep the login code within reach even when the member has a long history. */
.records {
  display: flex;
  flex-direction: column-reverse;
}
/* #endif */
.my-showcase,
.management,
.history {
  margin-top: 24rpx;
}
.policy-menu {
  margin-top: 16px;
  padding: 4px 16px;
}
/* #ifdef H5 */
.apk-version,
.web-version {
  margin-top: 16px;
  padding: 12px 16px;
  gap: 8px;
}
.version-name {
  font-size: 15px;
  font-weight: 600;
}
.version-id {
  margin-top: 3px;
  color: #617469;
  font:
    13px/1.4 ui-monospace,
    monospace;
}
.apk-version .version-id {
  overflow-wrap: anywhere;
}
.apk-version .version-action {
  max-width: 50%;
}
.apk-version.online {
  border-radius: 14px 14px 0 0;
}
.apk-version.online .apk-update-check,
.apk-version.online + .web-version .web-update-check {
  padding: 0 8px;
}
.apk-version.online + .web-version {
  margin-top: 0;
  border-top: 1px solid #edf0ed;
  border-radius: 0 0 14px 14px;
}
.version-action {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
}
.apk-update-check,
.web-update-check {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  gap: 6px;
  padding: 0 14px;
  border-radius: 22px;
  color: #126b50;
  background: #eaf5ef;
  font-size: 14px;
  font-weight: 600;
}
.version-status {
  margin-top: 4px;
  color: #52695f;
  font-size: 12px;
}
/* #endif */
.policy-label {
  gap: 10px;
}
.policy-item {
  min-height: 48px;
  width: 100%;
  font-size: 14px;
}
.policy-item + .policy-item {
  border-top: 1px solid #edf0ed;
  border-radius: 0;
}
.policy-account {
  color: #963e32;
}
.my-showcase {
  width: 100%;
}
.action {
  gap: 16rpx;
  font-weight: 600;
}
.pending {
  margin-right: 10rpx;
  font-size: 24rpx;
  color: #b8483d;
}
.history {
  padding-top: 0;
  padding-bottom: 0;
}
.tab {
  position: relative;
  padding: 30rpx 0;
  font-size: 27rpx;
  color: #78837d;
  font-weight: 500;
}
.active {
  color: #167450;
  font-weight: 700;
}
.active::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 50%;
  width: 48rpx;
  margin-left: -24rpx;
  height: 6rpx;
  background: #167450;
  border-radius: 6rpx;
}
.count {
  margin-left: 8rpx;
  font-size: 24rpx;
}
.entry {
  padding: 28rpx 0;
  border-top: 1rpx solid #edf0ed;
}
.main {
  flex: 1;
  min-width: 0;
  margin-right: 20rpx;
}
.subject {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  margin-bottom: 10rpx;
  font-size: 29rpx;
  font-weight: 600;
}
.sign-out {
  gap: 12rpx;
  justify-content: center;
  margin-top: 24rpx;
  color: #78837d;
  font-size: 26rpx;
  background: transparent;
  line-height: 88rpx;
}
/* #ifdef H5 */
.security-card {
  margin-top: 15px;
  padding: 6px 16px;
  color: #1c352c;
  font-size: 15px;
}
.security-card.invitation {
  background: #eef8f1;
  border: 1px solid #cde5d6;
  padding: 16px;
}
.my-showcase,
.management {
  padding-inline: 16px;
}
.my-showcase .web-icon {
  flex-basis: 38rpx;
}
.action,
.card-title,
.account-security-open {
  gap: 9px;
  font-weight: 650;
}
.account-security-open {
  width: 100%;
  min-height: 44px;
}
.account-security-open .web-icon {
  margin-left: auto;
}
.card-copy {
  font-size: 13px;
  margin: 8px 0 14px;
  color: #486658;
  line-height: 1.65;
}
.security-card .primary,
.security-card .secondary {
  font-size: 15px;
  min-height: 44px;
  padding: 8px 14px;
  width: 100%;
}
.web-links {
  gap: 12px;
  margin-top: 14px;
}
.web-links button {
  gap: 8px;
  justify-content: center;
  color: #126b50;
  background: white;
  border-radius: 12px;
  flex: 1;
  min-height: 46px;
  font-size: 14px;
  font-weight: 600;
}
@media screen and (min-width: 960px) {
  .closed-receipt {
    margin: 16px 20px;
  }
  .receipt-action {
    width: max-content;
  }
  .account {
    display: grid;
    grid-template-columns: clamp(265px, 33%, 348px) minmax(0, 1fr);
    gap: 20px;
    align-items: start;
    max-width: none;
    padding: 0;
  }
  .heading {
    align-self: center;
    margin: 0;
    font-size: 25px;
  }
  .sign-out {
    grid-area: 1 / 2;
    justify-self: end;
    line-height: 38px;
    padding: 0 12px;
    gap: 7px;
    margin: 0;
    font-size: 13px;
    border-radius: 9px;
  }
  .sign-out:hover {
    background: #edf0ee;
    color: #192d26;
  }
  .my-showcase,
  .management {
    padding-block: 18px;
    margin-top: 16px;
    font-size: 15px;
    cursor: pointer;
  }
  .my-showcase:hover,
  .management:hover {
    border-color: #bedace;
    color: #126b50;
  }
  .history {
    max-height: clamp(340px, 52vh, 620px);
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: #cfddd5 transparent;
    padding: 0;
    margin: 0;
  }
  .history-tabs {
    position: sticky;
    top: 0;
    z-index: 1;
    background: white;
    justify-content: flex-start;
    gap: clamp(16px, 2vw, 32px);
    padding: 0 20px;
    border-bottom: 1px solid #e5eae7;
  }
  .tab {
    display: flex;
    align-items: center;
    height: 58px;
    padding: 0;
    font-size: 14px;
    cursor: pointer;
  }
  .tab:hover,
  .active {
    color: #126b50;
  }
  .active::after {
    left: 0;
    width: 100%;
    margin-left: 0;
    height: 2px;
  }
  .count {
    margin-left: 7px;
    padding: 1px 7px;
    font-size: 12px;
    background: #f2f5f3;
    border-radius: 10px;
  }
  .active .count,
  .placeholder {
    background: #e5f4ed;
    color: #126b50;
  }
  .entry {
    padding: 18px 20px;
    border-top: 0;
    cursor: pointer;
  }
  .entry + .entry {
    border-top: 1px solid #edf0ed;
  }
  .entry:hover,
  .quick-create:hover {
    background: #f5faf7;
  }
  .subject {
    margin-bottom: 5px;
    font-size: 15px;
  }
  .empty {
    padding: 60px 24px;
  }
  .icon,
  .placeholder {
    justify-content: center;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: #ecf5ef;
    color: #126b50;
    margin-right: 14px;
  }
  .placeholder {
    width: 54px;
    height: 54px;
    margin: 0 auto 14px;
    border-radius: 50%;
  }
  .icon.topic {
    color: #735da0;
    background: #f4f0fc;
  }
  .icon.note {
    color: #b0742f;
    background: #fcf4e6;
  }
  .quick-create {
    width: fit-content;
    margin: 10px auto 0;
    padding: 6px 12px;
    font-size: 14px;
    font-weight: 600;
    color: #126b50;
  }
  .account-install {
    margin-top: 14px;
  }
}
/* #endif */
</style>
