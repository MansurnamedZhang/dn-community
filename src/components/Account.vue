<script setup lang="ts">
import { computed, ref } from 'vue'
import { confirm, detail, eventTime, go, isShared, logout, now, state, timeAgo } from '@/lib/store'
import type { Entry } from '@/lib/model'
import ProfileCard from '@/components/ProfileCard.vue'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import DeviceCode from '@/components/DeviceCode.vue'
import InstallGuide from '@/components/InstallGuide.vue'
// #endif

const selected = ref(0)
const groups = computed(() => {
  const id = state.me.id
  const events = state.entries.filter((item) => item.kind === 'event')
  return [
    {
      label: '我的报名',
      empty: '还没有报名活动',
      items: events.filter((item) => item.attendees.includes(id)),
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

function summary(item: Entry) {
  if (item.kind !== 'event')
    return [item.category, timeAgo(item.createdAt), item.likes.length + ' 人点赞'].join(' · ')
  const status = item.cancelled
    ? '已取消'
    : (item.startsAt || 0) <= now.value
      ? '已开始'
      : item.attendees.length + '/' + item.capacity + ' 人报名'
  return eventTime(item.startsAt!) + ' · ' + status
}

async function signOut() {
  const user = state.me
  let message = ['member', 'admin', 'other'].includes(user.id)
    ? '退出后可切换演示身份或使用邀请码加入。'
    : '退出将清除本机登录信息。如需再次登录，请向社区管理员申请一次性登录码。'
  if (isShared.value) {
    message =
      user.role === 'admin'
        ? '请先在另一台设备上保持登录。若所有设备均已退出，需联系站点维护者重新签发管理员登录码。'
        : '退出后，可在其他已登录设备的「我的」生成个人登录码。若所有设备均已退出，请联系管理员恢复登录。'
  }
  if ((await confirm('退出当前账号？', message)) && state.me.id === user.id) logout()
}
</script>

<template>
  <view class="page">
    <view class="title heading">我的</view>
    <ProfileCard :user="state.me" editable />
    <view v-if="state.me.role === 'admin'" class="panel between management" @tap="go('/pages/admin')">
      <view class="row action">
        <DnIcon name="shield-check" color="green" :size="38" />
        社区管理
      </view>
      <view class="row">
        <text v-if="state.reports.length" class="pending">{{ state.reports.length }} 条待处理</text>
        <DnIcon name="chevron-right" color="muted" :size="34" />
      </view>
    </view>
    <view class="panel history">
      <view class="between">
        <view
          v-for="(group, index) in groups"
          :key="group.label"
          class="tab"
          :class="{ active: selected === index }"
          @tap="selected = index"
        >
          {{ group.label }}
          <text class="count">{{ group.items.length }}</text>
        </view>
      </view>
      <view v-if="!current.items.length" class="empty">{{ current.empty }}</view>
      <view v-for="item in current.items" :key="item.id" class="between entry" @tap="detail(item.id)">
        <view class="main">
          <view class="subject">{{ item.title || item.body || '图片分享' }}</view>
          <view class="hint">{{ summary(item) }}</view>
        </view>
        <DnIcon name="chevron-right" color="muted" :size="32" />
      </view>
    </view>
    <!-- #ifdef H5 -->
    <template v-if="isShared">
      <DeviceCode :key="state.me.id" />
      <InstallGuide />
    </template>
    <!-- #endif -->
    <button class="row sign-out" @tap="signOut">
      <DnIcon name="log-out" color="muted" :size="32" />
      {{ isShared ? '退出登录' : '切换身份 / 退出登录' }}
    </button>
  </view>
</template>

<style scoped>
.heading {
  margin-bottom: 28rpx;
}
.management,
.history {
  margin-top: 24rpx;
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
</style>
