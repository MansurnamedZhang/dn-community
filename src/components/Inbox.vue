<script setup lang="ts">
import { computed, ref } from 'vue'
import { act, detail, eventTime, member, openChat, state, timeAgo, unreadCount } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import TopicFollows from './TopicFollows.vue'
import ChatPicker from '@/components/ChatPicker.vue'
import ChatBlockButton from '@/components/ChatBlockButton.vue'
import { compactPreview } from '@/lib/share'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
// #endif

const categories = [
  { key: 'all', name: '全部会话' },
  { key: 'direct', name: '私聊' },
  { key: 'event', name: '活动群' },
] as const
const category = ref<(typeof categories)[number]['key']>('all')
const picking = ref(false)
const expanded = ref(false)
const showBlocked = ref(false)
const blocked = computed(() => state.blockedIds.map((id) => ({ id, user: member(id) })))
const totalUnread = computed(unreadCount)
const conversations = computed(() => {
  if (!state.me.active) return []
  const events = new Map(
    state.entries
      .filter((e) => e.kind === 'event' && (e.authorId === state.me.id || e.attendees.includes(state.me.id)))
      .map((e) => [e.id, e]),
  )
  const rows = []
  for (const chat of state.chats) {
    if (category.value !== 'all' && category.value !== chat.kind) continue
    const event = chat.kind === 'event' ? events.get(chat.targetId) : undefined
    const peer = chat.kind === 'direct' ? member(chat.targetId) : undefined
    if (peer && state.unavailableDirectIds.includes(peer.id)) continue
    if (peer ? !peer.active || peer.id === state.me.id : !event) continue
    const sender =
      chat.senderId === state.me.id ? '我' : event && chat.senderId ? member(chat.senderId).name : ''
    const preview = chat.preview
      ? (sender ? sender + '：' : '') + compactPreview(chat.preview)
      : event?.startsAt
        ? eventTime(event.startsAt) + ' · 还没有消息'
        : '还没有消息'
    rows.push({
      ...chat,
      key: chat.kind + ':' + chat.targetId,
      title: event?.title,
      peer,
      preview,
    })
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt || b.lastId - a.lastId)
})
const visibleChats = computed(() => {
  // #ifdef H5
  if (desktop.value) return conversations.value
  // #endif
  return expanded.value || category.value !== 'all' ? conversations.value : conversations.value.slice(0, 4)
})
function startDirect(id: string) {
  picking.value = false
  category.value = 'direct'
  openChat('direct', id)
}

const heading = computed(() => {
  // #ifdef H5
  if (desktop.value) return '消息中心'
  // #endif
  return '消息'
})
const filters = ['全部通知', '未读', '已读'] as const
const filter = ref<(typeof filters)[number]>('全部通知')
const reading = ref(false)
const unread = computed(() => state.notices.filter((item) => !item.read).length)
const notices = computed(() => {
  const ids = new Set(state.entries.map((item) => item.id))
  for (const listing of state.listings) ids.add(listing.id)
  const items = state.notices.filter(
    (item) => filter.value === '全部通知' || item.read === (filter.value === '已读'),
  )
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
  <view v-if="state.me.active" class="page inbox">
    <view class="between heading">
      <view class="row">
        <text class="title">{{ heading }}</text>
        <text v-if="totalUnread" class="tag count">{{ totalUnread }} 条未读</text>
      </view>
      <button
        v-if="!picking"
        class="primary new-chat"
        role="button"
        tabindex="0"
        @tap="picking = true"
        @keydown.enter.prevent="picking = true"
        @keydown.space.prevent="picking = true"
      >
        <DnIcon name="plus" color="white" :size="32" />
        发起私聊
      </button>
      <button
        v-else
        class="secondary new-chat"
        role="button"
        tabindex="0"
        @tap="picking = false"
        @keydown.enter.prevent="picking = false"
        @keydown.space.prevent="picking = false"
      >
        取消
      </button>
    </view>
    <view class="columns">
      <ChatPicker v-if="picking" @select="startDirect" @close="picking = false" />
      <view v-else class="panel conversations">
        <view class="row filters">
          <button
            v-for="option in categories"
            class="filter-tab"
            :key="option.key"
            role="button"
            tabindex="0"
            :class="{ selected: category === option.key }"
            :aria-pressed="category === option.key"
            @tap="category = option.key"
            @keydown.enter.prevent="category = option.key"
            @keydown.space.prevent="category = option.key"
          >
            {{ option.name }}
          </button>
          <button
            v-if="blocked.length"
            class="filter-tab blacklist"
            role="button"
            tabindex="0"
            :aria-expanded="showBlocked"
            @tap="showBlocked = !showBlocked"
            @keydown.enter.prevent="showBlocked = !showBlocked"
            @keydown.space.prevent="showBlocked = !showBlocked"
          >
            {{ showBlocked ? '收起名单' : '黑名单' }}
          </button>
        </view>
        <view v-if="showBlocked && blocked.length" class="blocked-list">
          <view v-for="item in blocked" :key="item.id" class="row chat-row">
            <Avatar :user="item.user" :size="64" />
            <view class="cut chat-body"><MemberName :user="item.user" /></view>
            <ChatBlockButton :member-id="item.id" />
          </view>
        </view>
        <button
          v-for="chat in visibleChats"
          :key="chat.key"
          class="row chat-row"
          :class="{ unseen: chat.unread }"
          role="button"
          tabindex="0"
          @tap="openChat(chat.kind, chat.targetId)"
          @keydown.enter.prevent="openChat(chat.kind, chat.targetId)"
          @keydown.space.prevent="openChat(chat.kind, chat.targetId)"
        >
          <view v-if="chat.kind === 'event'" class="row group-icon">
            <DnIcon name="users" color="green" :size="42" />
          </view>
          <Avatar v-else-if="chat.peer" :user="chat.peer" :size="84" />
          <view class="chat-body">
            <view class="row chat-line">
              <view class="cut chat-title">
                <MemberName v-if="chat.peer" :user="chat.peer" />
                <template v-else>{{ chat.title }}</template>
              </view>
              <text v-if="chat.memberCount && chat.kind === 'event'" class="hint">
                {{ chat.memberCount }} 人
              </text>
              <text v-if="chat.lastId" class="hint time">{{ timeAgo(chat.updatedAt) }}</text>
            </view>
            <view class="row chat-line">
              <view class="cut preview">{{ chat.preview }}</view>
              <text v-if="chat.unread" class="chat-unread">{{ chat.unread > 99 ? '99+' : chat.unread }}</text>
            </view>
          </view>
        </button>
        <button
          v-if="visibleChats.length < conversations.length"
          class="show-all"
          role="button"
          tabindex="0"
          @tap="expanded = true"
          @keydown.enter.prevent="expanded = true"
          @keydown.space.prevent="expanded = true"
        >
          查看全部 {{ conversations.length }} 个会话
        </button>
        <view v-if="!visibleChats.length" class="empty">
          <view class="row symbol"><DnIcon name="messages-square" color="green" :size="46" /></view>
          <view class="section-title">
            {{ category === 'event' ? '暂无活动群' : category === 'direct' ? '暂无私聊' : '暂无会话' }}
          </view>
          <view class="hint caption">
            {{
              category === 'event'
                ? '发起或报名活动后，就能在这里找到活动群'
                : '点击「发起私聊」，和社区伙伴打个招呼'
            }}
          </view>
        </view>
      </view>
      <view class="panel notifications">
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
.columns {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 28rpx;
}
.inbox .panel {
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
.filters .blacklist {
  margin-left: auto;
  color: #126b50;
}
.blocked-list {
  border-bottom: 1px solid #e5eee9;
  background: #f9fbf9;
}
.filters .read {
  color: #167450;
  margin-left: auto;
  font-size: 25rpx;
}
.filters .filter-total {
  font-size: 22rpx;
  padding: 0 10rpx;
  border-radius: 20rpx;
  color: #126b50;
  background: #e5f4ed;
}
.show-all {
  color: #167450;
  font-size: 26rpx;
  line-height: 84rpx;
}
.chat-row {
  width: 100%;
  text-align: left;
  padding: 24rpx 28rpx;
  gap: 22rpx;
  border-radius: 0;
}
.group-icon {
  justify-content: center;
  background: #e5f4ed;
  border-radius: 26rpx;
  width: 84rpx;
  height: 84rpx;
}
.chat-body,
.preview {
  flex: 1;
  min-width: 0;
}
.chat-line {
  gap: 12rpx;
}
.chat-line + .chat-line {
  margin-top: 6rpx;
}
.chat-title {
  font-size: 30rpx;
  font-weight: 600;
}
.chat-line .hint {
  flex-shrink: 0;
  font-size: 23rpx;
}
.time {
  margin-left: auto;
}
.preview {
  color: #79847e;
  font-size: 26rpx;
}
.unseen .preview {
  color: #304b41;
}
.chat-unread {
  min-width: 36rpx;
  padding: 0 10rpx;
  border-radius: 22rpx;
  background: #167450;
  color: #fff;
  text-align: center;
  font-size: 22rpx;
  line-height: 36rpx;
  font-weight: 600;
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
.chat-row + .chat-row,
.chat-row + .show-all,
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
  .filters .filter-total {
    font-size: 12px;
  }
  .unseen .envelope {
    color: #126b50;
    background: #e5f4ed;
  }
  .notice,
  .chat-row {
    padding: 16px 18px;
    gap: 14px;
    position: relative;
  }
  .chat-title {
    font-size: 16px;
  }
  .preview {
    font-size: 14px;
  }
  .notice.available {
    cursor: pointer;
  }
  .show-all:hover,
  .chat-row:hover,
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
</style>
