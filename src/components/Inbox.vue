<script setup lang="ts">
import { computed, ref } from 'vue'
import { act, detail, state, timeAgo } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
const filters = ['全部', '未读', '已读'] as const
const filter = ref<(typeof filters)[number]>('全部')
// #endif

const heading = computed(() => {
  // #ifdef H5
  if (desktop.value) return '消息中心'
  // #endif
  return '消息'
})
const reading = ref(false)
const unread = computed(() => state.notices.filter((item) => !item.read).length)
const notices = computed(() => {
  const ids = new Set(state.entries.map((item) => item.id))
  for (const listing of state.listings) ids.add(listing.id)
  let items = state.notices
  // #ifdef H5
  if (desktop.value && filter.value !== '全部')
    items = items.filter((item) => item.read === (filter.value === '已读'))
  // #endif
  return items.map((item) => ({ ...item, available: !!item.entryId && ids.has(item.entryId) }))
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
  <view class="page inbox">
    <view class="between heading">
      <view class="row">
        <text class="title">{{ heading }}</text>
        <text v-if="unread" class="tag count">{{ unread }} 条未读</text>
      </view>
      <button v-if="unread" class="row read" :disabled="reading" @tap="markAllRead">
        <DnIcon name="check-check" color="green" :size="32" />
        全部已读
      </button>
    </view>
    <!-- #ifdef H5 -->
    <view v-if="desktop && state.notices.length" class="panel row filters">
      <button
        v-for="option in filters"
        :key="option"
        role="button"
        tabindex="0"
        :class="{ selected: filter === option }"
        :aria-pressed="filter === option"
        @tap="filter = option"
        @keydown.enter.prevent="filter = option"
        @keydown.space.prevent="filter = option"
      >
        {{ option }}
        <text>
          {{
            option === '全部'
              ? state.notices.length
              : option === '未读'
                ? unread
                : state.notices.length - unread
          }}
        </text>
      </button>
    </view>
    <view v-if="desktop && state.notices.length && !notices.length" class="panel empty filtered">
      <view class="row symbol"><WebIcon name="inbox" :size="26" /></view>
      <view class="section-title">{{ filter === '未读' ? '消息已全部读完' : '暂无已读消息' }}</view>
      <button
        class="show-all"
        role="button"
        tabindex="0"
        @tap="filter = '全部'"
        @keydown.enter.prevent="filter = '全部'"
        @keydown.space.prevent="filter = '全部'"
      >
        查看全部消息
      </button>
    </view>
    <!-- #endif -->
    <view v-if="!state.notices.length" class="panel empty">
      <view class="row symbol"><DnIcon name="bell" color="green" :size="44" /></view>
      <view class="section-title">暂无消息</view>
      <view class="hint caption">活动提醒和社区互动会显示在这里</view>
    </view>
    <view v-else-if="notices.length" class="panel messages">
      <view
        v-for="item in notices"
        :key="item.id"
        class="row notice"
        :class="{ available: item.available, unseen: !item.read }"
        @tap="item.available && item.entryId && detail(item.entryId)"
      >
        <!-- #ifdef H5 -->
        <view v-if="desktop" class="row envelope">
          <WebIcon :name="item.read ? 'mail-open' : 'mail'" :size="19" />
        </view>
        <!-- #endif -->
        <view class="dot" :class="{ unread: !item.read }"></view>
        <view class="content">
          <view :class="{ fresh: !item.read }">{{ item.text }}</view>
          <view class="hint caption">
            {{ timeAgo(item.createdAt)
            }}{{ item.removed ? ' · 内容已移除' : item.entryId && !item.available ? ' · 内容暂不可见' : '' }}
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
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .inbox {
    max-width: none;
    padding: 0;
  }
  .heading {
    min-height: 38px;
    margin-bottom: 20px;
  }
  .count {
    margin-left: 12px;
  }
  .title {
    font-size: 25px;
  }
  .read,
  .show-all {
    color: #126b50;
    font-size: 14px;
    font-weight: 600;
    line-height: 36px;
    border-radius: 9px;
    padding: 0 12px;
    gap: 7px;
  }
  .read:hover,
  .show-all:hover {
    background: #e4f2eb;
  }
  .inbox .filters {
    border-radius: 16px 16px 0 0;
    padding: 0 24px;
    gap: 30px;
  }
  .filters button {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 58px;
    font-size: 14px;
    color: #607169;
    border-radius: 0;
    border-bottom: 2px solid transparent;
  }
  .filters button:hover,
  .filters .selected {
    color: #126b50;
  }
  .filters .selected {
    border-color: currentColor;
    font-weight: 650;
  }
  .filters text {
    font-size: 12px;
    padding: 1px 7px;
    border-radius: 10px;
    background: #f2f5f3;
  }
  .selected text,
  .unseen .envelope {
    color: #126b50;
    background: #e5f4ed;
  }
  .inbox .messages,
  .inbox .filtered {
    border-radius: 0 0 16px 16px;
    border-top: 0;
    overflow: hidden;
  }
  .messages {
    padding: 0;
  }
  .notice {
    padding: 19px 24px;
    gap: 16px;
    position: relative;
  }
  .notice.available {
    cursor: pointer;
  }
  .notice.available:hover {
    background: #f5faf7;
  }
  .envelope {
    justify-content: center;
    color: #72827a;
    background: #f3f6f4;
    border-radius: 12px;
    width: 40px;
    height: 40px;
  }
  .dot {
    position: absolute;
    left: 54px;
    top: calc(50% - 21px);
    width: 11px;
    height: 11px;
    margin: 0;
    border: 2px solid #fff;
  }
  .dot:not(.unread) {
    display: none;
  }
  .content {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    margin: 0;
    font-size: 15px;
    color: #596960;
  }
  .fresh,
  .empty .section-title {
    color: #192d26;
  }
  .content .caption {
    margin: 0;
    flex-shrink: 0;
  }
  .notice:not(.available) .content {
    margin-right: 32px;
  }
  .empty {
    padding: 84px 20px;
  }
  .symbol {
    width: 56px;
    height: 56px;
    margin-bottom: 18px;
    color: #126b50;
  }
  .show-all {
    width: fit-content;
    margin: 10px auto 0;
  }
}
/* #endif */
</style>
