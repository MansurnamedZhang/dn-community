<script setup lang="ts">
import { computed, ref } from 'vue'
import { act, detail, state, timeAgo } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'

const reading = ref(false)
const unread = computed(() => state.notices.filter((item) => !item.read).length)
const notices = computed(() => {
  const ids = new Set(state.entries.map((item) => item.id))
  return state.notices.map((item) => ({ ...item, available: !!item.entryId && ids.has(item.entryId) }))
})

async function markAllRead() {
  if (reading.value || !unread.value) return
  reading.value = true
  try {
    await act('read')
  } finally {
    reading.value = false
  }
}
</script>

<template>
  <view class="page">
    <view class="between heading">
      <view class="row">
        <text class="title">消息</text>
        <text v-if="unread" class="tag count">{{ unread }} 条未读</text>
      </view>
      <button v-if="unread" class="row read" :disabled="reading" @tap="markAllRead">
        <DnIcon name="check-check" color="green" :size="32" />
        全部已读
      </button>
    </view>
    <view v-if="!notices.length" class="panel empty">
      <view class="row symbol"><DnIcon name="bell" color="green" :size="44" /></view>
      <view class="section-title">暂无消息</view>
      <view class="hint caption">活动提醒和社区互动会显示在这里</view>
    </view>
    <view v-else class="panel messages">
      <view
        v-for="item in notices"
        :key="item.id"
        class="row notice"
        @tap="item.available && item.entryId && detail(item.entryId)"
      >
        <view class="dot" :class="{ unread: !item.read }"></view>
        <view class="content">
          <view :class="{ fresh: !item.read }">{{ item.text }}</view>
          <view class="hint caption">
            {{ timeAgo(item.createdAt)
            }}{{ item.removed || (item.entryId && !item.available) ? ' · 内容已移除' : '' }}
          </view>
        </view>
        <DnIcon v-if="item.available" name="chevron-right" color="muted" :size="32" />
      </view>
    </view>
  </view>
</template>

<style scoped>
.heading {
  min-height: 64rpx;
  margin-bottom: 28rpx;
}
.count {
  margin-left: 18rpx;
}
.read {
  margin: 0;
  padding: 0;
  gap: 10rpx;
  font-size: 26rpx;
  line-height: 64rpx;
  color: #167450;
  background: transparent;
}
.symbol {
  justify-content: center;
  margin: 0 auto 28rpx;
  width: 100rpx;
  height: 100rpx;
  background: #e4f2e8;
  border-radius: 50%;
}
.messages {
  padding-top: 0;
  padding-bottom: 0;
}
.notice {
  padding: 32rpx 0;
}
.notice + .notice {
  border-top: 1rpx solid #edf0ed;
}
.dot {
  align-self: flex-start;
  margin: 16rpx 20rpx 0 0;
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
}
.unread {
  background: #167450;
}
.content {
  flex: 1;
  min-width: 0;
  margin-right: 14rpx;
  font-size: 28rpx;
  line-height: 1.6;
  word-break: break-all;
}
.fresh {
  font-weight: 600;
}
.caption {
  margin-top: 10rpx;
}
</style>
