<template>
  <!-- #ifdef H5 -->
  <PageBar :title="entry ? labels[entry.kind] + '详情' : '社区详情'" />
  <!-- #endif -->
  <view v-if="entry" class="page detail" :class="{ 'with-conclusion': showConclusion }">
    <button
      v-if="fromShare"
      class="row share-home"
      role="button"
      tabindex="0"
      @tap="back()"
      @keydown.enter.prevent="back()"
    >
      <DnIcon name="house" color="green" :size="30" />
      返回社区
    </button>
    <view class="panel story" :class="{ event: isEvent }">
      <view class="between header">
        <view class="row author" @tap="person(entry.authorId)">
          <Avatar :user="member(entry.authorId)" :size="78" />
          <view class="identity">
            <view class="name">{{ member(entry.authorId).name }}</view>
            <view class="hint">{{ isEvent ? '发起于' : '发布于' }} {{ timeAgo(entry.createdAt) }}</view>
          </view>
        </view>
        <view class="row share-tools">
          <text class="tag">{{ entry.category }}</text>
          <ShareTrigger :item="entry" tone="green" />
        </view>
      </view>
      <view v-if="entry.kind === 'topic'" class="row topic-meta">
        <text v-if="entry.topic?.pinnedAt" class="tag topic-pinned">置顶</text>
        <text class="topic-type">{{ topicTypeLabels[topicTypeOf(entry)] }}</text>
        <text
          v-if="entry.topic?.status"
          class="tag topic-status"
          :class="{ open: isTopicOpen(entry), closed: !isTopicOpen(entry) }"
        >
          {{ topicStatusLabels[entry.topic.status] }}
        </text>
        <button
          v-if="admin && state.me.active"
          class="topic-pin"
          role="button"
          tabindex="0"
          :disabled="busy"
          @keydown="pinKeydown"
          @tap="togglePin"
        >
          {{ entry.topic?.pinnedAt ? '取消置顶' : '置顶话题' }}
        </button>
      </view>
      <view v-if="entry.title" class="title headline">{{ entry.title }}</view>
      <view v-if="entry.body" class="copy">
        <text user-select>{{ entry.body }}</text>
      </view>
      <PhotoGallery v-if="photos.length" :urls="photos" detail :event="isEvent" />
      <TopicProgress
        v-if="entry.kind === 'topic' && entry.topic?.status"
        :entry="entry"
        :saved="progressSaved"
        :busy="busy"
        :reporting="reportTarget !== null"
        @progress="updateProgress"
      />
      <view class="between actions">
        <view class="row">
          <view class="row action" :class="{ liked }" @tap="like">
            <DnIcon name="heart" :color="liked ? 'red' : 'muted'" :size="36" />
            <text>{{ liked ? '已赞' : '点赞' }} {{ entry.likes.length }}</text>
          </view>
          <view class="row action discuss" @tap="startReply('')">
            <DnIcon name="message-circle" color="green" :size="34" />
            <text>{{ isEvent ? '讨论' : '评论' }} {{ replies.length }}</text>
          </view>
          <!-- #ifdef H5 -->
          <button
            class="row action save-entry"
            v-bind="keyboardButton"
            :class="{ saved }"
            :aria-pressed="saved"
            :aria-label="saved ? '取消收藏' : '收藏'"
            title="仅保存在本机浏览器"
            @tap="toggleSaved(entry.id)"
          >
            <WebIcon :name="saved ? 'bookmark-check' : 'bookmark'" :size="18" />
            <text class="desktop">{{ saved ? '已收藏' : '收藏' }}</text>
          </button>
          <!-- #endif -->
        </view>
        <view class="row tools">
          <text v-if="!mine" @tap="report('')">举报</text>
          <text v-if="canManage" @tap="removeEntry">删除</text>
        </view>
      </view>
    </view>

    <view v-if="showConclusion" class="panel conclusion-panel">
      <view class="between conclusion-head">
        <text class="section-title">话题结论</text>
      </view>
      <view v-if="currentConclusion" class="current-conclusion">
        <view class="conclusion-label">当前结论</view>
        <text class="conclusion-text" user-select>{{ currentConclusion.text }}</text>
        <view class="hint conclusion-meta">
          {{ member(currentConclusion.authorId).name }} · {{ timeAgo(currentConclusion.createdAt) }}
        </view>
      </view>
      <view v-else class="hint empty-conclusion">这个话题还没有结论。</view>
      <view v-if="conclusionCount" class="between conclusion-toggle" @tap="historyOpen = !historyOpen">
        <text class="toggle-label">结论演变（{{ conclusionCount }}）</text>
        <DnIcon name="chevron-down" color="muted" :size="28" :class="{ rotated: historyOpen }" />
      </view>
      <view v-if="historyOpen && conclusionCount" class="conclusion-history">
        <view v-for="(item, index) in conclusionHistory" :key="item.id" class="history-item">
          <view class="row history-byline">
            <text class="history-stage">{{ index === conclusionHistory.length - 1 ? '当前结论' : '阶段性结论' }}</text>
            <text class="history-author">{{ member(item.authorId).name }}</text>
            <text class="hint">{{ timeAgo(item.createdAt) }}</text>
          </view>
          <view class="message"><text user-select>{{ item.text }}</text></view>
        </view>
      </view>
      <view v-if="canManage" class="conclusion-buttons">
        <button class="secondary conclusion-edit" @tap="openConclusion">
          {{ conclusionCount ? '更新结论' : '设置结论' }}
        </button>
      </view>
    </view>

    <view v-if="isEvent" class="panel schedule">
      <view class="between">
        <text class="section-title">活动安排</text>
        <text class="tag" :class="{ closed: closedLabel }">
          {{ closedLabel || (full ? '已满员' : '报名中') }}
        </text>
      </view>
      <view class="row fact">
        <DnIcon name="calendar-days" color="green" :size="36" />
        <view>
          <view>
            {{ eventTime(entry.startsAt || 0) }}
            <text class="hint">北京时间</text>
          </view>
          <view class="hint deadline">报名截止于 {{ eventTime(entry.deadline || entry.startsAt || 0) }}</view>
        </view>
      </view>
      <view class="row fact">
        <DnIcon name="map-pin" color="green" :size="36" />
        <text class="location" user-select>{{ entry.location }}</text>
      </view>
      <view class="row fact">
        <DnIcon name="users" color="green" :size="36" />
        <text>已报名 {{ entry.attendees.length }} / {{ entry.capacity }} 人</text>
        <text v-if="joined && !entry.cancelled" class="tag">我已报名</text>
      </view>
      <!-- #ifdef H5 -->
      <view v-if="entry.capacity" class="desktop occupancy">
        <view :style="{ width: Math.min(100, (entry.attendees.length / entry.capacity) * 100) + '%' }" />
      </view>
      <!-- #endif -->
      <view v-if="attendees.length" class="attendees">
        <view v-for="user in attendees" :key="user.id" class="attendee" @tap="person(user.id)">
          <Avatar :user="user" :size="76" />
          <view class="nickname">{{ user.name }}</view>
        </view>
      </view>
      <view v-if="entry.attendees.length > 5" class="toggle" @tap="expanded = !expanded">
        {{ expanded ? '收起名单' : '查看全部 ' + entry.attendees.length + ' 位成员' }}
      </view>
      <button
        v-if="group"
        class="group-chat row"
        role="button"
        tabindex="0"
        @tap="openChat('event', entry.id)"
        @keydown.enter.prevent="openChat('event', entry.id)"
      >
        <DnIcon name="messages-square" color="green" :size="40" />
        <view class="group-copy">
          <view class="group-title">
            活动群聊
            <text class="group-count">{{ group.memberCount }} 人</text>
          </view>
          <view class="cut group-hint">
            {{ compactPreview(group.preview) || '集合、行程和临时安排可以在群里聊' }}
          </view>
        </view>
        <text v-if="group.unread" class="group-ping">{{ group.unread > 99 ? '99+' : group.unread }}</text>
        <text class="group-link">进入群聊</text>
        <DnIcon name="chevron-right" color="green" :size="26" />
      </button>
      <view v-else-if="!joined && !closedLabel && !full" class="hint group-join-hint">
        报名成功后自动加入活动群
      </view>
      <PaidEvent
        v-if="isPaid"
        :entry="entry"
        :can-join="!joined && !closedLabel && !full"
        :started="started"
        :busy="busy"
        @payment="submit"
      />
      <button
        v-else-if="joined && !started && !entry.cancelled"
        class="secondary join"
        :disabled="busy"
        @tap="leave"
      >
        退出报名
      </button>
      <button v-else-if="!closedLabel && !full" class="primary join" :disabled="busy" @tap="join">
        立即报名
      </button>
      <view v-if="canManage && !entry.cancelled && !started" class="cancel" @tap="cancelEvent">取消活动</view>
    </view>

    <!-- #ifdef H5 -->
    <view v-else class="desktop more">
      <view class="panel">
        <view class="section-title">关于作者</view>
        <button class="row profile" @tap="person(entry.authorId)">
          <Avatar :user="author" :size="84" />
          <view class="identity">
            <view class="name">{{ author.name }}</view>
            <view class="hint">查看成员主页</view>
          </view>
          <WebIcon name="chevron-right" :size="18" />
        </button>
        <view v-if="author.bio" class="bio">{{ author.bio }}</view>
        <view v-if="author.tags.length" class="row interests">
          <text v-for="tag in author.tags" :key="tag" class="tag">{{ tag }}</text>
        </view>
      </view>
      <view v-if="related.length" class="panel">
        <view class="section-title">更多{{ labels[entry.kind] }}</view>
        <button v-for="item in related" :key="item.id" class="suggestion" @tap="detail(item.id)">
          <view class="excerpt">{{ item.title || item.body }}</view>
          <view class="hint cut">{{ item.category }} · {{ member(item.authorId).name }}</view>
        </button>
      </view>
    </view>
    <!-- #endif -->

    <view id="discussion" class="panel discussion">
      <view class="section-title">
        {{ isEvent ? '活动讨论' : '评论' }}
        <text class="hint">{{ replies.length }}</text>
      </view>
      <view v-if="replyTo" class="between replying">
        <text class="snippet">
          {{ target ? '回复 ' + member(target.authorId).name + ' · ' + target.body : '原评论已删除' }}
        </text>
        <text class="link" @tap="replyTo = ''">取消回复</text>
      </view>
      <!-- #ifdef H5 -->
      <view v-send-shortcut>
        <!-- #endif -->
        <textarea
          v-if="reportTarget === null"
          v-model="draft"
          class="field comment"
          :focus="focused"
          :maxlength="500"
          :disabled="busy"
          :cursor-spacing="80"
          @blur="focused = false"
          :placeholder="replyTo ? '写下你的回复…' : isEvent ? '想问问发起人，或和大家聊聊…' : '写下你的评论…'"
        />
        <!-- #ifdef H5 -->
      </view>
      <!-- #endif -->
      <view class="between send-row">
        <text class="hint">{{ draft.length }} / 500</text>
        <!-- #ifdef H5 -->
        <text class="desktop hint shortcut">Ctrl / ⌘ + Enter 发送</text>
        <!-- #endif -->
        <button class="primary send" :disabled="busy || !draft.trim()" @tap="send">发送</button>
      </view>
      <view v-if="!replies.length" class="hint first">
        {{ isEvent ? '还没有讨论，来聊聊活动吧' : '还没有评论，来坐沙发吧' }}
      </view>
      <view
        v-for="item in replies"
        :id="'comment-' + item.id"
        :key="item.id"
        class="reply"
        :class="{ highlighted: item.id === highlight }"
      >
        <view @tap="person(item.authorId)"><Avatar :user="member(item.authorId)" :size="64" /></view>
        <view class="content">
          <view class="row byline" @tap="person(item.authorId)">
            <text class="name">{{ member(item.authorId).name }}</text>
            <text v-if="item.authorId === entry.authorId" class="tag">{{ isEvent ? '发起人' : '作者' }}</text>
          </view>
          <view v-if="item.replyTo" class="quote" @tap="scrollToComment(item.replyTo)">
            {{ quote(item.replyTo) }}
          </view>
          <view class="message">
            <text user-select>{{ item.body }}</text>
          </view>
          <view class="between">
            <text class="hint">{{ timeAgo(item.createdAt) }}</text>
            <view class="row tools">
              <text class="link" @tap="startReply(item.id)">回复</text>
              <text v-if="item.authorId !== state.me.id" @tap="report(item.id)">举报</text>
              <text v-if="item.authorId === state.me.id || admin" @tap="removeComment(item.id)">删除</text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <view v-if="conclusionOpen" class="scrim">
      <view class="panel dialog">
        <view class="section-title">{{ conclusionCount ? '更新结论' : '设置结论' }}</view>
        <view class="hint disclosure">每次更新会追加一条记录，之前的结论自动保留在「结论演变」里。</view>
        <textarea
          v-model="conclusionDraft"
          class="field conclusion-input"
          :maxlength="300"
          placeholder="写下这个话题目前的结论…"
          :cursor-spacing="80"
          :disabled="busy"
        />
        <view class="hint counter">{{ conclusionDraft.length }} / 300</view>
        <view class="row buttons">
          <button class="secondary" :disabled="busy" @tap="conclusionOpen = false">取消</button>
          <button class="primary" :disabled="busy || !conclusionDraft.trim()" @tap="submitConclusion">保存结论</button>
        </view>
      </view>
    </view>

    <view v-if="reportTarget !== null" class="scrim">
      <view class="panel dialog">
        <view class="section-title">举报{{ reportTarget ? '评论' : labels[entry.kind] }}</view>
        <view class="hint disclosure">请说明具体问题，管理员会收到并处理。</view>
        <textarea
          v-model="reason"
          class="field reason"
          :maxlength="200"
          placeholder="请输入举报原因"
          :cursor-spacing="80"
          :disabled="busy"
        />
        <view class="hint counter">{{ reason.length }} / 200</view>
        <view class="row buttons">
          <button class="secondary" :disabled="busy" @tap="reportTarget = null">取消</button>
          <button class="primary" :disabled="busy || !reason.trim()" @tap="submitReport">提交举报</button>
        </view>
      </view>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="page unavailable">
    <view class="empty">
      <template v-if="phase === 'offline'">
        <text class="pull-retry">暂时无法加载，请下拉重试</text>
        <!-- #ifdef H5 -->
        <button class="desktop secondary" @tap="refresh()">暂时无法加载，点击重试</button>
        <!-- #endif -->
      </template>
      <template v-else>这条内容已删除或暂时不可见</template>
    </view>
    <button class="secondary" @tap="back()">返回</button>
  </view>
  <ShareSheet v-if="sharing" :target="sharing" @close="closeShare" />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onLoad, onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
import PaidEvent from '@/components/PaidEvent.vue'
import PhotoGallery from '@/components/PhotoGallery.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import ShareTrigger from '@/components/ShareTrigger.vue'
import TopicProgress from '@/components/TopicProgress.vue'
import type { TopicStatus } from '@/lib/model'
import { isTopicOpen, topicStatusLabels, topicTypeLabels, topicTypeOf } from '@/lib/topics'
import { compactPreview, usePageShare } from '@/lib/share'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'
import lake from '@/components/web/lakeside.webp'
const desktop = useDesktop()
import { isSaved, toggleSaved } from '@/lib/webSaved'
import { detail } from '@/lib/store'
// #endif
import {
  act,
  back,
  confirm,
  eventTime,
  member,
  openChat,
  now,
  person,
  phase,
  refresh,
  state,
  timeAgo,
  toast,
} from '@/lib/store'

const labels = { note: '动态', topic: '话题', event: '活动' }
const id = ref('')
const highlight = ref('')
const fromShare = ref(false)
const historyOpen = ref(false)
onLoad((query) => {
  fromShare.value = query?.from === 'share'
  id.value = query?.id || ''
  highlight.value = query?.comment || ''
})
onShow(() => {
  void refresh(true)
})
onPullDownRefresh(() => {
  void refresh().finally(() => uni.stopPullDownRefresh())
})

const entry = computed(() => state.entries.find((item) => item.id === id.value))
const { sharing, closeShare, shareMessage } = usePageShare(() => entry.value)
// #ifdef MP-WEIXIN
import { onShareAppMessage } from '@dcloudio/uni-app'
onShareAppMessage(shareMessage)
// #endif
const group = computed(() => state.chats.find((c) => c.kind === 'event' && c.targetId === id.value))
// #ifdef H5
const saved = computed(() => isSaved(id.value))
const author = computed(() => member(entry.value?.authorId || ''))
const related = computed(() =>
  state.entries
    .filter((item) => item.kind === entry.value?.kind && item.id !== id.value)
    .sort(
      (a, b) => Number(b.category === entry.value?.category) - Number(a.category === entry.value?.category),
    )
    .slice(0, 3),
)
// Listen on the DOM element to keep modifier keys and IME composition state.
const vSendShortcut = {
  mounted(el: HTMLElement) {
    el.addEventListener('keydown', sendShortcut)
  },
  unmounted(el: HTMLElement) {
    el.removeEventListener('keydown', sendShortcut)
  },
}
function sendShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  if (!desktop.value) return
  event.preventDefault()
  if (!event.repeat && !busy.value && reportTarget.value === null) void send()
}
// #endif
watch(
  () => entry.value?.kind,
  (kind) => {
    if (kind) uni.setNavigationBarTitle({ title: labels[kind] + '详情' })
  },
)
const photos = computed(
  () =>
    entry.value?.images.map((src) => {
      // #ifdef H5
      if (desktop.value && src === '/static/art/lake.png') return lake
      // #endif
      return src
    }) || [],
)
const mine = computed(() => entry.value?.authorId === state.me.id)
const admin = computed(() => state.me.role === 'admin')
const canManage = computed(() => mine.value || admin.value)
const liked = computed(() => entry.value?.likes.includes(state.me.id))
const isEvent = computed(() => entry.value?.kind === 'event')
const isPaid = computed(() => isEvent.value && (entry.value?.feeFen || 0) > 0)
const isTopic = computed(() => entry.value?.kind === 'topic')
const conclusionHistory = computed(() => state.conclusions.filter((item) => item.topicId === id.value))
const currentConclusion = computed(() => entry.value?.conclusion)
const conclusionCount = computed(() => entry.value?.conclusionCount || 0)
// 结论内容对所有人公开；没有结论时仅作者或管理员看到设置入口。
const showConclusion = computed(() => isTopic.value && (conclusionCount.value > 0 || canManage.value))
const joined = computed(() => entry.value?.attendees.includes(state.me.id))
const expanded = ref(false)
const attendees = computed(() => {
  const ids = entry.value?.attendees || []
  if (expanded.value) return ids.map(member)
  const visible = ids.slice(0, 5)
  // Leave the member's own avatar visible after joining a large event.
  if (joined.value && !visible.includes(state.me.id)) visible[4] = state.me.id
  return visible.map(member)
})
const full = computed(() => !!entry.value && entry.value.attendees.length >= (entry.value.capacity || 0))
const started = computed(() => now.value >= (entry.value?.startsAt || 0))
const closedLabel = computed(() => {
  if (entry.value?.cancelled) return '已取消'
  if (started.value) return '已开始'
  if (entry.value?.deadline && now.value >= entry.value.deadline) return '报名已截止'
  return ''
})

const busy = ref(false)
async function submit(type: string, params: Record<string, unknown>, success?: string) {
  if (busy.value) return false
  busy.value = true
  try {
    const ok = !!(await act(type, params))
    if (ok && success) toast(success)
    return ok
  } finally {
    busy.value = false
  }
}

function pinKeydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
function togglePin() {
  const item = entry.value
  if (item?.kind !== 'topic' || !admin.value || !state.me.active) return
  const pinned = !item.topic?.pinnedAt
  void submit(
    'topicPin',
    { entryId: item.id, version: item.topic?.version ?? 0, pinned },
    pinned ? '话题已置顶' : '已取消置顶',
  )
}
// Reset the editor only after our own successful write. Remote snapshots must preserve drafts.
const progressSaved = ref(0)
async function updateProgress(version: number, status: TopicStatus, note: string) {
  if (await submit('topicProgress', { entryId: id.value, version, status, note }, '进度已更新')) {
    progressSaved.value++
  }
}
function like() {
  void submit('like', { entryId: id.value })
}
async function join() {
  if (await submit('join', { entryId: id.value })) toast('报名成功')
}
async function leave() {
  if (!(await confirm('退出报名？', '退出后会释放名额，报名截止后无法重新加入。'))) return
  if (await submit('leave', { entryId: id.value })) toast('已退出报名')
}
async function cancelEvent() {
  const message = isPaid.value
    ? '取消后无法恢复。未付款记录将清除，已收款项需由发起人线下退款。已转账待核实的款项仍需逐笔核对。'
    : '取消后将通知已报名成员，活动无法恢复。'
  if (!(await confirm('取消活动？', message))) return
  if (await submit('cancel', { entryId: id.value })) toast('活动已取消')
}
const conclusionOpen = ref(false)
const conclusionDraft = ref('')
function openConclusion() {
  if (busy.value) return
  conclusionDraft.value = currentConclusion.value?.text || ''
  conclusionOpen.value = true
}
async function submitConclusion() {
  const value = conclusionDraft.value.trim()
  if (!value) return
  const updating = conclusionCount.value > 0
  if (await submit('conclusion', { entryId: id.value, text: value })) {
    conclusionOpen.value = false
    conclusionDraft.value = ''
    toast(updating ? '结论已更新' : '结论已发布')
  }
}
async function removeEntry() {
  if (!entry.value) return
  const version = entry.value.topic?.version
  const message = isPaid.value
    ? '请先核实转账并处理退款。删除后活动、报名、收退款记录和讨论都无法恢复。'
    : isEvent.value
      ? '活动、报名记录和讨论都将删除，无法恢复。'
      : entry.value.topic?.status
        ? '话题、进度记录和所有评论都将删除，无法恢复。'
        : '内容和所有评论都将删除，无法恢复。'
  if (!(await confirm('删除' + labels[entry.value.kind] + '？', message))) return
  const stack = getCurrentPages()
  const original = stack[stack.length - 1]
  if (await submit('remove', { entryId: id.value, version })) {
    const current = getCurrentPages()
    if (original === current[current.length - 1]) back()
  }
}

const replies = computed(() => state.comments.filter((item) => item.entryId === id.value))
const byId = computed(() => new Map(replies.value.map((item) => [item.id, item])))
function scrollDiscussion(selector: string, duration: number, offsetTop = 0) {
  // #ifdef H5
  // uni.pageScrollTo ignores offsetTop on H5. Respect the sticky header and skip cached pages.
  if (window.matchMedia('(min-width: 960px)').matches) {
    const matches = document.querySelectorAll('#' + CSS.escape(selector.slice(1)))
    const node = Array.from(matches).find((element) => element.getClientRects().length)
    node?.scrollIntoView({ behavior: duration ? 'smooth' : 'auto', block: 'start' })
    return
  }
  // #endif
  uni.pageScrollTo({ selector, duration, offsetTop })
}
watch(
  () => byId.value.has(highlight.value),
  async (found) => {
    if (!found) return
    await nextTick()
    scrollDiscussion('#comment-' + highlight.value, 220, -65)
  },
)
const replyTo = ref('')
const target = computed(() => byId.value.get(replyTo.value))
const draft = ref('')
const focused = ref(false)

function quote(commentId: string) {
  const parent = byId.value.get(commentId)
  return parent ? '回复 ' + member(parent.authorId).name + ' · ' + parent.body : '原评论已删除'
}
function scrollToComment(commentId: string) {
  if (byId.value.has(commentId)) scrollDiscussion('#comment-' + commentId, 200)
}
async function startReply(commentId: string) {
  if (busy.value) return
  replyTo.value = commentId
  await nextTick()
  scrollDiscussion('#discussion', 0)
  focused.value = true
}
async function send() {
  const body = draft.value.trim()
  if (!body) return
  if (replyTo.value && !target.value) return toast('原评论已删除，请取消回复后再发送')
  const params = { entryId: id.value, body, ...(replyTo.value ? { replyTo: replyTo.value } : {}) }
  if (await submit('comment', params)) {
    draft.value = ''
    replyTo.value = ''
    focused.value = false
    toast('发送成功')
    await nextTick()
    const last = replies.value[replies.value.length - 1]
    if (last) scrollToComment(last.id)
  }
}
async function removeComment(commentId: string) {
  if (!(await confirm('删除评论？', '删除后无法恢复。'))) return
  if (await submit('removeComment', { commentId })) toast('评论已删除')
}

// null closes the dialog, an empty id refers to the post itself.
const reportTarget = ref<string | null>(null)
const reason = ref('')
function report(commentId: string) {
  if (busy.value) return
  focused.value = false
  reason.value = ''
  reportTarget.value = commentId
}
async function submitReport() {
  const commentId = reportTarget.value
  if (commentId === null || !reason.value.trim()) return
  const params = { entryId: id.value, reason: reason.value.trim(), ...(commentId ? { commentId } : {}) }
  if (await submit('report', params)) {
    reportTarget.value = null
    toast('已提交举报')
  }
}
</script>

<style scoped>
.share-tools {
  gap: 20rpx;
  flex-shrink: 0;
}
.share-home {
  gap: 10rpx;
  color: #167450;
  padding: 0 6rpx 20rpx;
  font-size: 26rpx;
}
/* #ifdef H5 */
@media (min-width: 960px) {
  .share-home {
    display: none;
  }
}
/* #endif */
.highlighted {
  background: #f2f8df;
  border-radius: 16rpx;
  padding: 22rpx;
}
.detail {
  padding-top: 24rpx;
  padding-bottom: calc(60rpx + env(safe-area-inset-bottom));
}
.panel + .panel {
  margin-top: 24rpx;
}
.header,
.author,
.byline,
.action {
  gap: 12rpx;
}
.author,
.identity,
.content {
  min-width: 0;
  flex: 1;
}
.identity {
  margin-left: 6rpx;
}
.name,
.nickname,
.snippet,
.quote {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.name {
  font-weight: 600;
  margin-bottom: 4rpx;
}
.tag,
.link {
  flex-shrink: 0;
}
.headline {
  margin-top: 30rpx;
  line-height: 1.4;
  word-break: break-all;
}
.copy,
.message,
.location {
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.copy {
  font-size: 31rpx;
  line-height: 1.75;
  margin-top: 20rpx;
}
.conclusion-head {
  gap: 16rpx;
}
.current-conclusion {
  margin-top: 22rpx;
  padding: 24rpx;
  border-radius: 18rpx;
  background: #f1f8f3;
  border: 1px solid #dfece3;
}
.conclusion-label {
  font-size: 22rpx;
  font-weight: 600;
  color: #1b7a58;
  margin-bottom: 10rpx;
}
.conclusion-text {
  display: block;
  font-size: 30rpx;
  line-height: 1.7;
  color: #1d332a;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.conclusion-meta {
  margin-top: 14rpx;
}
.empty-conclusion {
  margin-top: 20rpx;
}
.conclusion-toggle {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1px solid #edf0ec;
  color: #167450;
  font-size: 26rpx;
}
.toggle-label {
  font-weight: 550;
}
.rotated {
  transform: rotate(180deg);
}
.conclusion-history {
  margin-top: 8rpx;
}
.history-item {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1px dashed #e3e9e5;
}
.history-byline {
  gap: 12rpx;
  flex-wrap: wrap;
}
.history-stage {
  font-size: 21rpx;
  font-weight: 600;
  color: #1b7a58;
  background: #e8f3ec;
  padding: 3rpx 12rpx;
  border-radius: 8rpx;
}
.history-author {
  font-size: 25rpx;
  font-weight: 600;
  color: #2a4037;
}
.conclusion-buttons {
  margin-top: 22rpx;
}
.conclusion-edit {
  width: 100%;
  min-height: 72rpx;
  font-size: 26rpx;
}
.conclusion-input {
  height: 220rpx;
  margin-top: 24rpx;
}
.actions {
  padding-top: 16rpx;
  margin-top: 28rpx;
  border-top: 1px solid #edf0ec;
  color: #65706a;
  font-size: 26rpx;
}
.action,
.tools text {
  padding: 14rpx 0;
}
.liked {
  color: #b7483c;
}
.discuss {
  margin-left: 26rpx;
}
.tools {
  gap: 24rpx;
  color: #78837d;
  font-size: 24rpx;
}
.closed {
  background: #f3f4f2;
  color: #68716c;
}
.topic-meta {
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 24rpx;
  font-size: 25rpx;
}
.topic-type {
  font-weight: 600;
  color: #40584d;
}
.topic-pinned {
  color: #fff;
  background: #186749;
}
.topic-status.open {
  color: #885019;
  background: #fff4e1;
}
.topic-pin {
  margin-left: auto;
  color: #126b50;
  padding: 10rpx 0 10rpx 12rpx;
}
.topic-meta + .headline {
  margin-top: 12rpx;
}
.fact {
  gap: 16rpx;
  margin-top: 28rpx;
}
.deadline {
  margin-top: 6rpx;
}
.location {
  flex: 1;
}
.group-chat {
  margin-top: 26rpx;
  width: 100%;
  padding: 20rpx;
  background: #edf6f0;
  border-radius: 20rpx;
  color: #146a50;
  text-align: left;
  line-height: 1.5;
}
.group-copy {
  margin: 0 16rpx;
  min-width: 0;
  flex: 1;
}
.group-title {
  font-size: 28rpx;
  font-weight: 650;
}
.group-count,
.group-hint {
  font-weight: 400;
  color: #597266;
  font-size: 23rpx;
}
.group-count {
  margin-left: 8rpx;
}
.group-hint {
  margin-top: 4rpx;
}
.group-link {
  font-size: 24rpx;
  font-weight: 600;
}
.group-ping {
  background: #c84a3e;
  color: #fff;
  border-radius: 32rpx;
  min-width: 34rpx;
  padding: 0 8rpx;
  margin-right: 12rpx;
  text-align: center;
  font-size: 21rpx;
}
.group-join-hint {
  margin: 20rpx 0 0;
  text-align: center;
}
.attendees {
  display: flex;
  flex-wrap: wrap;
  margin-top: 8rpx;
}
.attendee {
  width: 20%;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 24rpx;
}
.nickname {
  width: 92%;
  text-align: center;
  margin-top: 8rpx;
  font-size: 23rpx;
}
.toggle,
.cancel {
  margin-top: 16rpx;
  text-align: center;
  padding: 12rpx;
  font-size: 26rpx;
}
.toggle,
.link {
  color: #167450;
}
.cancel {
  color: #b7483c;
}
.join {
  width: 100%;
  margin-top: 30rpx;
}
.comment,
.reason {
  width: 100%;
  height: 156rpx;
  margin-top: 24rpx;
  line-height: 1.55;
}
.send-row {
  margin-top: 14rpx;
}
.send {
  width: 146rpx;
  min-height: 68rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 27rpx;
  padding: 0;
  margin: 0;
}
.first {
  text-align: center;
  margin-top: 32rpx;
}
.reply {
  display: flex;
  gap: 18rpx;
  border-top: 1px solid #edf0ec;
  padding-top: 28rpx;
  margin-top: 22rpx;
}
.message {
  margin: 10rpx 0;
  line-height: 1.65;
}
.replying,
.quote {
  color: #65706a;
  font-size: 25rpx;
  padding: 16rpx;
  border-radius: 12rpx;
  background: #f5f6f3;
}
.replying {
  margin-top: 18rpx;
  gap: 12rpx;
}
.quote {
  margin-top: 12rpx;
}
.scrim {
  position: fixed;
  inset: 0;
  z-index: 20;
  background: #17292366;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dialog {
  width: 650rpx;
  max-width: 92vw;
}
.disclosure,
.buttons {
  margin-top: 22rpx;
}
.reason {
  height: 200rpx;
}
.counter {
  text-align: right;
  margin-top: 8rpx;
}
.buttons {
  gap: 16rpx;
}
.buttons button {
  flex: 1;
}
/* #ifdef H5 */
.author,
.action,
.tools text,
.attendee,
.toggle,
.cancel,
.byline,
.quote,
.link,
.status-action,
.conclusion-toggle {
  cursor: pointer;
}
.desktop {
  display: none;
}
.save-entry.saved {
  color: #126b50;
}
@media (max-width: 959px) {
  .save-entry {
    padding: 12rpx 8rpx;
  }
  .actions {
    flex-wrap: wrap;
  }
}
.more + .discussion {
  margin-top: 24rpx;
}
@media screen and (min-width: 960px) {
  .desktop {
    display: flex;
  }
  .page.detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 336px;
    grid-template-rows: max-content 1fr;
    grid-template-areas: 'story rail' 'discussion rail';
    align-items: start;
    gap: 20px 24px;
    max-width: 1120px;
    width: calc(100% - 64px);
    padding: 28px 0 64px;
    color: #192d26;
    font-size: 15px;
  }
  .page.detail.with-conclusion {
    grid-template-rows: max-content max-content 1fr;
    grid-template-areas: 'story rail' 'conclusion rail' 'discussion rail';
  }
  .detail .panel {
    min-width: 0;
    margin: 0;
    padding: 24px;
  }
  .detail .story {
    grid-area: story;
    display: flex;
    flex-direction: column;
    padding: 30px 32px 16px;
    overflow: hidden;
  }
  .hint {
    font-size: 13px;
    font-weight: 400;
    color: #72827a;
  }
  .section-title {
    font-size: 18px;
  }
  .tag {
    font-size: 12px;
    padding: 4px 10px;
    border-radius: 7px;
  }
  .conclusion-panel {
    grid-area: conclusion;
    padding: 26px 32px;
  }
  .current-conclusion {
    margin-top: 16px;
    padding: 18px 20px;
    border-radius: 12px;
  }
  .conclusion-label {
    font-size: 12px;
    margin-bottom: 8px;
  }
  .conclusion-text {
    font-size: 16px;
    line-height: 1.85;
  }
  .conclusion-meta {
    margin-top: 10px;
  }
  .empty-conclusion {
    margin-top: 14px;
  }
  .conclusion-toggle {
    margin-top: 14px;
    padding-top: 14px;
    font-size: 14px;
  }
  .history-item {
    margin-top: 14px;
    padding-top: 14px;
  }
  .history-byline {
    gap: 9px;
  }
  .history-stage {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 6px;
  }
  .history-author {
    font-size: 14px;
  }
  .conclusion-buttons {
    margin-top: 16px;
  }
  .conclusion-edit {
    width: auto;
    min-width: 140px;
    min-height: 38px;
    font-size: 14px;
    border-radius: 9px;
    padding: 0 18px;
  }
  .conclusion-input {
    font-size: 15px;
    height: 130px;
    margin-top: 16px;
    background: #f7f9f8;
    border: 1px solid #e5eae7;
    padding: 12px 14px;
    border-radius: 10px;
  }
  .headline {
    order: -1;
    font-size: 27px;
    letter-spacing: 0.01em;
    margin: 0 0 18px;
    word-break: normal;
    overflow-wrap: anywhere;
  }
  .topic-meta {
    order: -2;
    gap: 9px;
    margin: 0 0 10px;
    font-size: 14px;
  }
  .topic-meta + .headline {
    margin-top: 0;
  }
  .topic-pin {
    padding: 5px 8px;
    font-size: 13px;
  }
  .topic-pin:hover {
    background: #edf6f1;
  }
  .copy {
    font-size: 16px;
    color: #293e36;
    line-height: 1.9;
    margin-top: 22px;
    user-select: text;
  }
  .actions {
    margin-top: 24px;
    padding-top: 12px;
    font-size: 14px;
  }
  .action {
    align-items: center;
    padding: 9px 10px;
    border-radius: 9px;
  }
  .actions > .row:first-child {
    margin-left: -10px;
    gap: 4px;
  }
  .discuss {
    margin: 0;
  }
  .saved,
  .action:hover,
  .profile:hover,
  .suggestion:hover,
  .author:hover .name,
  .attendee:hover,
  .tools text:hover {
    color: #126b50;
  }
  .action:hover,
  .quote:hover {
    background: #edf6f1;
  }
  .tools {
    gap: 15px;
    font-size: 13px;
  }
  .schedule,
  .more {
    grid-area: rail;
    min-width: 0;
  }
  .more {
    flex-direction: column;
    gap: 18px;
  }
  .profile,
  .suggestion {
    width: 100%;
    text-align: left;
    border-radius: 0;
  }
  .profile {
    margin-top: 18px;
    gap: 8px;
  }
  .bio,
  .excerpt {
    overflow-wrap: anywhere;
    line-height: 1.7;
    font-size: 14px;
  }
  .bio {
    margin-top: 14px;
    color: #51645c;
  }
  .interests {
    margin-top: 12px;
    flex-wrap: wrap;
    gap: 7px;
  }
  .suggestion {
    padding-top: 14px;
  }
  .suggestion + .suggestion {
    border-top: 1px solid #edf0ec;
    margin-top: 14px;
  }
  .excerpt {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    margin-bottom: 4px;
    font-weight: 600;
  }
  .fact {
    gap: 10px;
    margin-top: 21px;
    font-size: 14px;
    align-items: flex-start;
  }
  .fact .hint {
    font-size: 12px;
  }
  .occupancy {
    height: 5px;
    border-radius: 5px;
    background: #edf2ef;
    margin-top: 12px;
  }
  .occupancy > view {
    background: #31966f;
    border-radius: inherit;
  }
  .attendees {
    max-height: 230px;
    overflow-y: auto;
  }
  .join,
  .buttons button,
  .send {
    min-height: 44px;
    border-radius: 10px;
    font-size: 15px;
  }
  .join {
    margin-top: 22px;
  }
  .cancel,
  .toggle {
    margin-top: 12px;
    padding: 4px;
    font-size: 13px;
  }
  .toggle:hover,
  .cancel:hover,
  .link:hover {
    text-decoration: underline;
  }
  .detail .discussion {
    grid-area: discussion;
    padding: 26px 32px;
  }
  .discussion,
  .reply {
    scroll-margin-top: 88px;
  }
  .discussion .section-title .hint {
    margin-left: 6px;
  }
  .comment,
  .reason {
    font-size: 15px;
    height: 108px;
    margin-top: 16px;
    background: #f7f9f8;
    border: 1px solid #e5eae7;
    padding: 12px 14px;
    border-radius: 10px;
  }
  .field:focus-within {
    background: #fff;
    border-color: #67a38d;
    box-shadow: 0 0 0 3px #126b5010;
  }
  .send-row {
    margin-top: 12px;
  }
  .shortcut {
    margin: 0 14px 0 auto;
    font-size: 12px;
  }
  .send {
    width: 92px;
    min-height: 38px;
    line-height: 38px;
    font-size: 14px;
  }
  .first {
    margin: 26px 0 8px;
  }
  .reply {
    padding-top: 20px;
    margin-top: 16px;
    gap: 14px;
  }
  .reply .name {
    font-size: 14px;
    min-width: 0;
  }
  .message {
    margin: 8px 0;
    line-height: 1.8;
  }
  .replying,
  .quote {
    padding: 10px 14px;
    border-left: 3px solid #b2d2c5;
    font-size: 14px;
  }
  .scrim {
    z-index: 1000;
  }
  .detail .dialog {
    width: 460px;
    padding: 28px;
  }
  .unavailable .pull-retry {
    display: none;
  }
  .unavailable .secondary {
    margin: auto;
    max-width: 260px;
  }
}
@media screen and (min-width: 960px) and (min-height: 760px) {
  .schedule,
  .more {
    position: sticky;
    top: 96px;
  }
}
/* #endif */
</style>
