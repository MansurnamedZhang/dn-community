<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ChatSummary } from '@/lib/model'
import {
  chatDraft,
  eventTime,
  member,
  openChat,
  readConversation,
  setChatPrefs,
  state,
  timeAgo,
  unstartedChats,
} from '@/lib/store'
import { compactPreview } from '@/lib/share'
import Avatar from './Avatar.vue'
import ChatBlockButton from './ChatBlockButton.vue'
import DnIcon from './Icon.vue'
import MemberName from './MemberName.vue'
import SmartCover from './SmartCover.vue'
import { cover } from '@/lib/events'

const props = defineProps<{ compact: boolean; unread: number; toolsVisible: boolean }>()
const foldedSize = 4
const categories = [
  { key: 'all', name: '全部' },
  { key: 'unread', name: '未读' },
  { key: 'direct', name: '私聊' },
  { key: 'event', name: '活动群' },
] as const
const category = ref<(typeof categories)[number]['key']>('all')
const expanded = ref(false)
const searching = ref(false)
const query = ref('')
const word = computed(() => query.value.trim().toLowerCase())
const showBlocked = ref(false)
const blocked = computed(() => state.blockedIds.map((id) => ({ id, user: member(id) })))
const menu = ref('')
const pending = ref(false)
const people = computed(() => new Map(state.members.map((user) => [user.id, user])))
const events = computed(
  () =>
    new Map(
      state.entries
        .filter(
          (e) => e.kind === 'event' && (e.authorId === state.me.id || e.attendees.includes(state.me.id)),
        )
        .map((e) => [e.id, e]),
    ),
)
const conversations = computed(() => {
  if (!state.me.active) return []
  const unavailable = new Set([...state.unavailableDirectIds, ...state.blockedIds, state.me.id])
  return state.chats
    .concat(unstartedChats())
    .filter(({ kind, targetId }) =>
      kind === 'event'
        ? events.value.has(targetId)
        : !unavailable.has(targetId) && people.value.get(targetId)?.active,
    )
    .sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt || b.lastId - a.lastId,
    )
})
const canFold = computed(
  () => props.compact && category.value === 'all' && !word.value && conversations.value.length > foldedSize,
)
// Only format the four visible previews until the user expands, filters or searches.
const rows = computed(() => {
  const chats =
    canFold.value && !expanded.value ? conversations.value.slice(0, foldedSize) : conversations.value
  return chats.map((chat) => {
    const event = chat.kind === 'event' ? events.value.get(chat.targetId) : undefined
    const peer = chat.kind === 'direct' ? people.value.get(chat.targetId) : undefined
    const sender =
      chat.senderId === state.me.id
        ? '我'
        : event && chat.senderId
          ? people.value.get(chat.senderId)?.name
          : ''
    const preview = chat.preview
      ? (sender ? sender + '：' : '') + compactPreview(chat.preview)
      : event?.startsAt
        ? eventTime(event.startsAt) + ' · 还没有消息'
        : '还没有消息'
    return {
      ...chat,
      key: chat.kind + ':' + chat.targetId,
      title: peer?.name || event?.title || '',
      image: event && props.compact ? cover(event) : '',
      peer,
      preview,
      draft: chatDraft(chat).trim().slice(0, 100),
    }
  })
})
const searchIndex = computed(() =>
  rows.value.map((chat) => [chat.title, chat.preview, chat.draft].join('\n').toLowerCase()),
)
const visibleChats = computed(() => {
  const keyword = word.value
  const mode = category.value
  if (!keyword && mode === 'all') return rows.value
  return rows.value.filter((chat, index) => {
    if (mode === 'unread' ? !chat.unread : mode !== 'all' && mode !== chat.kind) return false
    return !keyword || searchIndex.value[index].includes(keyword)
  })
})
function toggleSearch() {
  searching.value = !searching.value
  query.value = ''
  menu.value = ''
}
function reset() {
  query.value = ''
  category.value = 'all'
  menu.value = ''
}
async function update(chat: ChatSummary, action: 'pin' | 'mute' | 'read') {
  if (pending.value) return
  pending.value = true
  try {
    const ok =
      action === 'read'
        ? await readConversation(chat)
        : await setChatPrefs(chat, action === 'pin' ? { pinned: !chat.pinned } : { muted: !chat.muted })
    if (ok) menu.value = ''
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <view class="panel conversations" @keydown.esc="menu = ''">
    <view v-show="toolsVisible || !!word || category !== 'all' || showBlocked" class="chat-tools">
      <view v-if="searching" class="row chat-search" @keydown.esc.stop="toggleSearch">
        <DnIcon name="search" color="muted" :size="32" />
        <input
          v-model="query"
          focus
          class="search-input"
          placeholder="搜索人名、活动或最近消息"
          aria-label="搜索人名、活动或最近消息"
          confirm-type="search"
          @focus="menu = ''"
        />
        <button
          v-if="query"
          class="row clear"
          aria-label="清空会话搜索"
          role="button"
          tabindex="0"
          @tap="query = ''"
          @keydown.enter.space.prevent="query = ''"
        >
          <DnIcon name="x" color="muted" :size="32" />
        </button>
      </view>
      <view class="row filters" :class="{ crowded: blocked.length }">
        <button
          v-for="option in categories"
          :key="option.key"
          class="row filter-tab"
          role="button"
          tabindex="0"
          :class="{ selected: category === option.key }"
          :aria-pressed="category === option.key"
          @tap="category = option.key"
          @keydown.enter.space.prevent="category = option.key"
        >
          {{ option.name }}
          <text v-if="option.key === 'unread' && unread" class="filter-total">
            {{ unread > 99 ? '99+' : unread }}
          </text>
        </button>
        <button
          v-if="blocked.length"
          class="filter-tab blacklist"
          role="button"
          tabindex="0"
          :aria-expanded="showBlocked"
          @tap="showBlocked = !showBlocked"
          @keydown.enter.space.prevent="showBlocked = !showBlocked"
        >
          {{ showBlocked ? '收起' : '黑名单' }}
        </button>
        <button
          class="row chat-search-toggle"
          role="button"
          tabindex="0"
          :aria-label="searching ? '收起会话搜索' : '搜索会话'"
          :aria-expanded="searching"
          @tap="toggleSearch"
          @keydown.enter.space.prevent="toggleSearch"
        >
          <DnIcon :name="searching ? 'x' : 'search'" color="muted" :size="34" />
        </button>
      </view>
    </view>
    <view v-if="showBlocked && blocked.length" class="blocked-list">
      <view v-for="item in blocked" :key="item.id" class="row blocked-person">
        <Avatar :user="item.user" :size="64" />
        <view class="cut chat-body"><MemberName :user="item.user" /></view>
        <ChatBlockButton :member-id="item.id" />
      </view>
    </view>
    <view v-for="chat in visibleChats" :key="chat.key" class="conversation" :class="{ pinned: chat.pinned }">
      <view class="row">
        <button
          class="row chat-row"
          :class="{ unseen: chat.unread }"
          role="button"
          tabindex="0"
          @tap="openChat(chat.kind, chat.targetId)"
          @keydown.enter.space.prevent="openChat(chat.kind, chat.targetId)"
        >
          <SmartCover v-if="chat.image" class="event-picture" :src="chat.image" size="thumb" />
          <view v-else-if="chat.kind === 'event'" class="row group-icon">
            <DnIcon name="users" color="green" :size="42" />
          </view>
          <Avatar v-else-if="chat.peer" :user="chat.peer" :size="84" />
          <view class="chat-body">
            <view class="row chat-line">
              <view class="cut chat-title">
                <MemberName v-if="chat.peer" :user="chat.peer" />
                <template v-else>{{ chat.title }}</template>
              </view>
              <text v-if="chat.memberCount && chat.kind === 'event'" class="hint members">
                {{ chat.memberCount }} 人
              </text>
              <text v-if="chat.lastId" class="hint time">{{ timeAgo(chat.updatedAt) }}</text>
            </view>
            <view class="row chat-line">
              <text v-if="chat.mentions" class="mention">@我</text>
              <text v-if="chat.draft" class="draft">草稿</text>
              <view class="cut preview">{{ chat.draft || chat.preview }}</view>
              <text v-if="chat.unread" class="chat-unread" :class="{ quiet: chat.muted && !chat.mentions }">
                {{ chat.unread > 99 ? '99+' : chat.unread }}
              </text>
            </view>
            <view v-if="chat.pinned || chat.muted" class="row chat-line flags">
              <text v-if="chat.pinned" class="pin">置顶</text>
              <text v-if="chat.muted">免打扰</text>
            </view>
          </view>
        </button>
        <button
          v-if="chat.kind === 'event' || chat.lastId"
          class="row chat-more"
          role="button"
          tabindex="0"
          :aria-label="chat.title + '的会话操作'"
          :aria-expanded="menu === chat.key"
          @tap="menu = menu === chat.key ? '' : chat.key"
          @keydown.enter.space.prevent="menu = menu === chat.key ? '' : chat.key"
        >
          <DnIcon name="ellipsis" color="muted" :size="36" />
        </button>
        <view v-else class="draft-pad"></view>
      </view>
      <view v-if="menu === chat.key" class="row chat-actions">
        <button
          class="chat-action pin-chat"
          role="button"
          tabindex="0"
          :disabled="pending"
          @tap="update(chat, 'pin')"
          @keydown.enter.space.prevent="update(chat, 'pin')"
        >
          {{ chat.pinned ? '取消置顶' : '置顶' }}
        </button>
        <button
          class="chat-action mute-chat"
          role="button"
          tabindex="0"
          :disabled="pending"
          @tap="update(chat, 'mute')"
          @keydown.enter.space.prevent="update(chat, 'mute')"
        >
          {{ chat.muted ? '取消免打扰' : '免打扰' }}
        </button>
        <button
          v-if="chat.unread"
          class="chat-action read-chat"
          role="button"
          tabindex="0"
          :disabled="pending"
          @tap="update(chat, 'read')"
          @keydown.enter.space.prevent="update(chat, 'read')"
        >
          标为已读
        </button>
      </view>
    </view>
    <button
      v-if="canFold"
      class="show-all fold-chats"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      @tap="expanded = !expanded"
      @keydown.enter.space.prevent="expanded = !expanded"
    >
      {{ expanded ? '收起' : '查看全部 ' + conversations.length + ' 个会话' }}
    </button>
    <view v-if="!visibleChats.length" class="empty">
      <view class="row symbol"><DnIcon name="messages-square" color="green" :size="46" /></view>
      <view class="section-title">
        {{
          word
            ? '没有匹配的会话'
            : category === 'unread'
              ? '没有未读会话'
              : category === 'event'
                ? '暂无活动群'
                : category === 'direct'
                  ? '暂无私聊'
                  : '暂无会话'
        }}
      </view>
      <view v-if="!word && category !== 'unread'" class="hint caption">
        {{
          category === 'event'
            ? '发起或报名活动后，就能在这里找到活动群'
            : '点击「发起私聊」，和社区伙伴打个招呼'
        }}
      </view>
      <button
        v-if="word || category !== 'all'"
        class="show-all"
        role="button"
        tabindex="0"
        @tap="reset"
        @keydown.enter.space.prevent="reset"
      >
        查看全部会话
      </button>
    </view>
  </view>
</template>

<style scoped>
.conversations {
  padding: 0;
  overflow: hidden;
}
.chat-tools {
  padding: 0 26rpx;
  background: white;
  border-bottom: 1rpx solid #edf0ed;
}
.chat-search {
  margin-top: 24rpx;
  padding: 0 18rpx;
  gap: 12rpx;
  border-radius: 18rpx;
  background: #f3f6f4;
}
.search-input,
.chat-row,
.chat-body,
.preview {
  flex: 1;
  min-width: 0;
}
.search-input {
  background: transparent;
}
/* #ifdef H5 */
.search-input :deep(.uni-input-input) {
  background: transparent;
}
.chat-search:focus-within {
  box-shadow: inset 0 0 0 1px #4a9978;
}
/* #endif */
.search-input,
.clear {
  height: 76rpx;
  font-size: 26rpx;
}
.filters {
  gap: 30rpx;
}
.crowded {
  gap: 18rpx;
}
.filter-tab {
  gap: 6rpx;
  color: #607169;
  white-space: nowrap;
  font-size: 27rpx;
  height: 96rpx;
  border-radius: 0;
  border-bottom: 4rpx solid transparent;
}
.filter-total {
  padding: 0 10rpx;
  border-radius: 20rpx;
  background: #e5f4ed;
  color: #126b50;
  font-size: 22rpx;
  line-height: 36rpx;
}
.chat-search-toggle {
  width: 72rpx;
  height: 76rpx;
  justify-content: center;
  margin-left: auto;
}
.crowded .chat-search-toggle {
  margin-left: 0;
}
.blacklist {
  display: flex;
  align-items: center;
  color: #126b50;
}
.selected {
  color: #126b50;
  border-color: currentColor;
  font-weight: 650;
}
.blacklist,
.time {
  margin-left: auto;
}
.blocked-list,
.pinned {
  background: #f7faf8;
}
.blocked-person,
.chat-row {
  text-align: left;
  padding: 24rpx 26rpx;
  gap: 20rpx;
  border-radius: 0;
}
.chat-row {
  padding-right: 0;
}
.conversation + .conversation,
.fold-chats,
.blocked-list + .conversation {
  border-top: 1rpx solid #edf0ed;
}
.group-icon {
  flex: none;
  justify-content: center;
  background: #e5f4ed;
  border-radius: 26rpx;
  width: 84rpx;
  height: 84rpx;
}
.chat-line {
  gap: 10rpx;
}
.chat-line + .chat-line {
  margin-top: 6rpx;
}
.chat-title {
  font-size: 30rpx;
  font-weight: 600;
}
.chat-line .hint,
.flags {
  flex-shrink: 0;
  color: #677970;
  font-size: 23rpx;
}
.preview {
  color: #687970;
  font-size: 26rpx;
}
.unseen .preview {
  color: #304b41;
}
.pin,
.show-all {
  color: #126b50;
}
.draft,
.mention {
  flex: none;
  color: #b34b29;
  font-size: 25rpx;
  font-weight: 600;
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
.quiet {
  color: #52665c;
  background: #e5ece8;
}
.chat-more,
.draft-pad {
  width: 76rpx;
  min-height: 84rpx;
  justify-content: center;
}
.chat-actions {
  margin: 0 20rpx 20rpx;
  background: #eaf5ef;
  color: #126b50;
  border-radius: 16rpx;
}
.chat-action {
  flex: 1;
  line-height: 80rpx;
  font-size: 25rpx;
}
.empty {
  padding: 60rpx 24rpx;
}
.empty .section-title {
  font-size: 29rpx;
  color: #304b41;
}
.caption {
  margin-top: 10rpx;
}
.symbol {
  justify-content: center;
  margin: 0 auto 18rpx;
  width: 84rpx;
  height: 84rpx;
  background: #e4f2e8;
  border-radius: 50%;
}
.show-all {
  font-size: 26rpx;
  line-height: 84rpx;
}
/* #ifdef H5 */
@media (min-width: 960px) {
  .chat-tools {
    padding: 0 18px;
  }
  .chat-search {
    margin-top: 14px;
  }
  .search-input,
  .clear {
    height: 38px;
    font-size: 14px;
  }
  .filters {
    gap: clamp(12px, 1.6vw, 26px);
  }
  .crowded {
    gap: clamp(10px, 1.2vw, 20px);
  }
  .filter-tab {
    font-size: 14px;
    height: 56px;
  }
  .filter-total {
    font-size: 12px;
  }
  .chat-search-toggle:hover {
    background: #f3f6f4;
  }
  .filter-tab:hover {
    color: #126b50;
  }
  .chat-row {
    padding: 16px 0 16px 18px;
    gap: 12px;
  }
  .chat-title {
    font-size: 16px;
  }
  .preview {
    font-size: 14px;
  }
  .chat-line .hint,
  .flags {
    font-size: 12px;
  }
  .conversation:hover,
  .show-all:hover {
    background: #f5faf7;
  }
  .chat-more,
  .draft-pad {
    width: 38px;
    min-height: 36px;
  }
  .chat-more:hover,
  .chat-more[aria-expanded='true'],
  .chat-action:hover {
    background: #daede3;
  }
  .chat-action {
    font-size: 13px;
    line-height: 38px;
  }
  .empty {
    padding: 48px 20px;
  }
}
/* #endif */
/* #ifdef H5 */
@media (max-width: 959px) {
  .conversations {
    border-radius: 0;
    box-shadow: none;
    border: 0;
  }
  .chat-tools {
    padding: 0 16px;
  }
  .conversation {
    margin-inline: clamp(14px, 4.6vw, 28px) 6px;
  }
  .chat-row {
    padding: 18px 0;
    gap: 12px;
    min-height: 88px;
  }
  .chat-title {
    color: #18372b;
    font-size: 17px;
    font-weight: 650;
    line-height: 1.5;
  }
  .unseen .chat-title {
    font-weight: 750;
  }
  .preview {
    font-size: 14px;
    line-height: 1.5;
  }
  .chat-line .time {
    font-size: 12px;
    font-weight: 400;
  }
  .chat-line + .chat-line {
    margin-top: 4px;
  }
  .chat-row .event-picture,
  .chat-row :deep(.picture) {
    width: clamp(46px, 13.6vw, 58px) !important;
    height: clamp(46px, 13.6vw, 58px) !important;
    flex: none;
    border-radius: 50%;
    overflow: hidden;
  }
  .chat-more,
  .draft-pad {
    flex: none;
    min-height: 44px;
    width: 38px;
  }
  .chat-unread {
    min-width: 20px;
    line-height: 20px;
    font-size: 12px;
  }
  .filters {
    gap: clamp(8px, 3.4vw, 20px);
  }
  .filter-tab {
    height: 46px;
    font-size: 14px;
  }
  .filter-total {
    font-size: 11px;
  }
  .chat-search-toggle {
    width: 38px;
    height: 44px;
  }
  .crowded {
    flex-wrap: wrap;
    row-gap: 0;
  }
}
/* #endif */
</style>
