<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Notice } from '@/lib/model'
import { act, chatUnreadCount, detail, openChat, state, timeAgo } from '@/lib/store'
import DnIcon from './Icon.vue'
import TopicFollows from './TopicFollows.vue'
import ChatPicker from './ChatPicker.vue'
import ConversationList from './ConversationList.vue'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'
const desktop = useDesktop()
// #endif

const picking = ref(false)
const list = ref<'conversations' | 'notices'>('conversations')
const filtersOpen = ref(false)
function choose(key: typeof list.value) {
  list.value = key
  picking.value = false
}
const compact = computed(() => {
  // #ifdef H5
  if (desktop.value) return false
  // #endif
  return true
})
const chatUnread = computed(chatUnreadCount)
function startDirect(id: string) {
  picking.value = false
  openChat('direct', id)
}
const opening = new Set<string>()
let recentId = ''
let recentAt = 0
function openNotice(item: Notice & { available: boolean }) {
  const now = Date.now()
  if (opening.has(item.id) || (recentId === item.id && now - recentAt < 500)) return
  recentId = item.id
  recentAt = now
  if (!item.read) {
    opening.add(item.id)
    void act('readNotice', { noticeId: item.id }).finally(() => opening.delete(item.id))
  }
  if (item.available && item.entryId) detail(item.entryId)
}
const filters = ['全部通知', '未读', '已读'] as const
const filter = ref<(typeof filters)[number]>('全部通知')
const reading = ref(false)
const unread = computed(() => state.notices.reduce((n, item) => n + Number(!item.read), 0))
const messageTabs = computed(
  () =>
    [
      { key: 'conversations', name: '会话', count: chatUnread.value },
      { key: 'notices', name: '通知', count: unread.value },
    ] as const,
)
const noticeItems = computed(() => {
  const ids = new Set(state.entries.map((item) => item.id))
  for (const listing of state.listings) ids.add(listing.id)
  return state.notices.map((item) => ({ ...item, available: !!item.entryId && ids.has(item.entryId) }))
})
const notices = computed(() => {
  if (filter.value === '全部通知') return noticeItems.value
  const read = filter.value === '已读'
  return noticeItems.value.filter((item) => item.read === read)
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
  <view v-if="state.me.active" class="page inbox">
    <view class="between heading">
      <!-- #ifdef H5 -->
      <view v-if="compact" class="row message-tabs" role="group" aria-label="消息类型">
        <button
          v-for="option in messageTabs"
          :key="option.key"
          class="message-tab row"
          role="button"
          tabindex="0"
          :aria-pressed="list === option.key"
          @tap="choose(option.key)"
          @keydown.enter.space.prevent="choose(option.key)"
        >
          {{ option.name }}
          <text v-if="option.count" class="tab-unread">{{ option.count > 99 ? '99+' : option.count }}</text>
        </button>
      </view>
      <button
        v-if="compact && list === 'conversations' && !picking"
        class="tools-toggle row"
        role="button"
        tabindex="0"
        aria-label="会话筛选与搜索"
        :aria-expanded="filtersOpen"
        @tap="filtersOpen = !filtersOpen"
        @keydown.enter.space.prevent="filtersOpen = !filtersOpen"
      >
        <WebIcon :name="filtersOpen ? 'x' : 'sliders-horizontal'" :size="19" />
      </button>
      <!-- #endif -->
      <view v-if="!compact" class="row">
        <text class="title">{{ compact ? '消息' : '消息中心' }}</text>
        <text v-if="chatUnread + unread" class="tag count">{{ chatUnread + unread }} 条提醒</text>
      </view>
      <button
        v-if="!compact || list === 'conversations'"
        class="new-chat"
        :class="picking ? 'secondary' : 'primary'"
        role="button"
        tabindex="0"
        @tap="picking = !picking"
        @keydown.enter.space.prevent="picking = !picking"
      >
        <DnIcon v-if="!picking" name="plus" color="white" :size="32" />
        {{ picking ? '取消' : '发起私聊' }}
      </button>
    </view>
    <view class="columns">
      <ChatPicker v-if="picking" @select="startDirect" @close="picking = false" />
      <ConversationList
        v-else
        v-show="!compact || list === 'conversations'"
        :compact="compact"
        :tools-visible="!compact || filtersOpen"
        :unread="chatUnread"
      />
      <view v-show="!compact || list === 'notices'" class="panel notifications">
        <TopicFollows v-if="state.topicTools" inbox />
        <view class="row filters">
          <button
            v-for="option in filters"
            class="filter-tab"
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
            <text v-if="option === '未读' && unread" class="filter-total">
              {{ unread > 99 ? '99+' : unread }}
            </text>
          </button>
          <button
            v-if="unread"
            class="row read filter-tab"
            :disabled="reading"
            aria-label="将全部通知标为已读"
            role="button"
            tabindex="0"
            @tap="markAllRead"
            @keydown.enter.prevent="markAllRead"
            @keydown.space.prevent="markAllRead"
          >
            <DnIcon name="check-check" color="green" :size="30" />
            全部已读
          </button>
        </view>
        <view v-if="state.notices.length && !notices.length" class="empty filtered">
          <view class="row symbol"><DnIcon name="bell" color="green" :size="44" /></view>
          <view class="section-title">{{ filter === '未读' ? '通知已全部读完' : '暂无已读通知' }}</view>
          <button
            class="show-all"
            role="button"
            tabindex="0"
            @tap="filter = '全部通知'"
            @keydown.enter.prevent="filter = '全部通知'"
            @keydown.space.prevent="filter = '全部通知'"
          >
            查看全部通知
          </button>
        </view>
        <view v-else-if="!state.notices.length" class="empty">
          <view class="row symbol"><DnIcon name="bell" color="green" :size="44" /></view>
          <view class="section-title">暂无通知</view>
          <view class="hint caption">活动提醒和社区互动会显示在这里</view>
        </view>
        <view v-else class="messages">
          <view
            v-for="item in notices"
            :key="item.id"
            class="row notice"
            :class="{ available: item.available, unseen: !item.read }"
            :role="item.available || !item.read ? 'button' : undefined"
            :tabindex="item.available || !item.read ? 0 : undefined"
            @tap="openNotice(item)"
            @keydown.enter.space.prevent="openNotice(item)"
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
                }}{{
                  item.removed ? ' · 内容已移除' : item.entryId && !item.available ? ' · 内容暂不可见' : ''
                }}
              </view>
            </view>
            <DnIcon v-if="item.available" name="chevron-right" color="muted" :size="32" />
          </view>
        </view>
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
.new-chat {
  gap: 8rpx;
  padding: 0 26rpx;
  min-height: 72rpx;
  font-size: 27rpx;
}
.filter-total {
  padding: 0 10rpx;
  border-radius: 20rpx;
  background: #e5f4ed;
  color: #126b50;
  font-size: 22rpx;
  line-height: 36rpx;
}
.columns {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 28rpx;
}
.notifications {
  padding: 0;
  overflow: hidden;
}
.filters {
  gap: 30rpx;
  padding: 0 28rpx;
  border-bottom: 1rpx solid #edf0ed;
}
.filters .filter-tab {
  display: flex;
  align-items: center;
  gap: 6rpx;
  height: 96rpx;
  white-space: nowrap;
  font-size: 27rpx;
  color: #607169;
  border-radius: 0;
  border-bottom: 4rpx solid transparent;
}
.filters .selected {
  color: #126b50;
  border-color: currentColor;
  font-weight: 650;
}
.filters .read {
  color: #167450;
  margin-left: auto;
  font-size: 25rpx;
}
.show-all {
  color: #167450;
  font-size: 26rpx;
  line-height: 84rpx;
}
.empty {
  padding: 40rpx 24rpx;
}
.empty .section-title {
  font-size: 29rpx;
  color: #304b41;
}
.symbol {
  justify-content: center;
  margin: 0 auto 18rpx;
  width: 84rpx;
  height: 84rpx;
  background: #e4f2e8;
  color: #167450;
  border-radius: 50%;
}
.notice {
  padding: 28rpx;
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
  .new-chat {
    min-height: 40px;
    padding: 0 18px;
    font-size: 14px;
    border-radius: 10px;
  }
  .filter-total {
    font-size: 12px;
  }
  .columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
  }
  .filters {
    padding: 0 18px;
    gap: clamp(12px, 1.6vw, 26px);
  }
  .filters .filter-tab {
    height: 56px;
    font-size: 14px;
  }
  .filters .read {
    font-size: 13px;
  }
  .filters .filter-tab:hover {
    color: #126b50;
  }
  .unseen .envelope {
    color: #126b50;
    background: #e5f4ed;
  }
  .notice {
    padding: 16px 18px;
    gap: 14px;
    position: relative;
  }
  .notice[role='button'] {
    cursor: pointer;
  }
  .show-all:hover,
  .notice[role='button']:hover {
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
    left: 48px;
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
    margin: 0;
    font-size: 14px;
    color: #596960;
  }
  .fresh,
  .empty .section-title {
    color: #192d26;
  }
  .content .caption {
    margin-top: 4px;
  }
  .empty {
    padding: 48px 20px;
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
/* #ifdef H5 */
@media (max-width: 959px) {
  .page.inbox {
    padding: 4px 0 0;
    background: #fff;
    min-height: calc(100vh - 133px);
  }
  .heading {
    min-height: 56px;
    padding: 0 clamp(14px, 4.6vw, 28px);
    margin: 0;
    gap: 5px;
    border-bottom: 1px solid #e9eee9;
  }
  .message-tabs {
    gap: clamp(12px, 4.8vw, 24px);
    margin-right: auto;
  }
  .message-tab {
    position: relative;
    height: 55px;
    border-radius: 0;
    gap: 4px;
    font-size: clamp(16px, 4.5vw, 19px);
    font-weight: 600;
    color: #65776e;
  }
  .message-tab[aria-pressed='true'] {
    color: #113e30;
    font-weight: 750;
  }
  .message-tab[aria-pressed='true']::before {
    content: '';
    position: absolute;
    bottom: 0;
    left: 1px;
    width: 32px;
    height: 4px;
    background: #137451;
    border-radius: 4px;
  }
  .tab-unread {
    font-size: 12px;
    line-height: 18px;
    min-width: 18px;
    padding: 0 4px;
    border-radius: 12px;
    background: #e7f3ec;
    color: #126348;
  }
  .tools-toggle {
    width: 40px;
    min-height: 44px;
    justify-content: center;
    color: #496959;
  }
  .new-chat {
    padding: 0 11px;
    min-height: 38px;
    font-size: 14px;
    border-radius: 12px;
    white-space: nowrap;
    gap: 3px;
  }
  .notifications {
    border-radius: 0;
    box-shadow: none;
  }
  .columns {
    gap: 0;
  }
}
@media (max-width: 359px) {
  .message-tabs {
    gap: 10px;
  }
  .new-chat {
    font-size: 13px;
    padding: 0 8px;
  }
  .message-tab {
    gap: 2px;
  }
  .tools-toggle {
    width: 34px;
  }
}
/* #endif */
</style>
