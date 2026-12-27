<template>
  <view v-if="entry" class="page detail">
    <view class="panel">
      <view class="between header">
        <view class="row author" @tap="person(entry.authorId)">
          <Avatar :user="member(entry.authorId)" :size="78" />
          <view class="identity">
            <view class="name">{{ member(entry.authorId).name }}</view>
            <view class="hint">{{ isEvent ? '发起于' : '发布于' }} {{ timeAgo(entry.createdAt) }}</view>
          </view>
        </view>
        <text class="tag">{{ entry.category }}</text>
      </view>
      <view v-if="entry.title" class="title headline">{{ entry.title }}</view>
      <view v-if="entry.body" class="copy"><text user-select>{{ entry.body }}</text></view>
      <view v-if="photos.length" class="row gallery">
        <image
          v-for="(src, i) in photos"
          :key="i"
          :src="src"
          :class="photos.length === 1 ? 'hero' : 'photo'"
          :mode="photos.length === 1 ? 'widthFix' : 'aspectFill'"
          @tap="preview(i)"
        />
      </view>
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
        </view>
        <view class="row tools">
          <text v-if="!mine" @tap="report('')">举报</text>
          <text v-if="canManage" @tap="removeEntry">删除</text>
        </view>
      </view>
    </view>

    <view v-if="isEvent" class="panel">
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
        v-if="joined && !started && !entry.cancelled"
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

    <view id="discussion" class="panel">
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
      <view class="between send-row">
        <text class="hint">{{ draft.length }} / 500</text>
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
          <view class="message"><text user-select>{{ item.body }}</text></view>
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
  <view v-else-if="phase !== 'init'" class="page">
    <view class="empty">
      {{ phase === 'offline' ? '暂时无法加载，请下拉重试' : '这条内容已删除或暂时不可见' }}
    </view>
    <button class="secondary" @tap="back()">返回</button>
  </view>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onLoad, onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
import {
  act,
  back,
  confirm,
  eventTime,
  img,
  member,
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
onLoad((query) => {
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
watch(
  () => entry.value?.kind,
  (kind) => {
    if (kind) uni.setNavigationBarTitle({ title: labels[kind] + '详情' })
  },
)
const photos = computed(() => entry.value?.images.map(img) || [])
const mine = computed(() => entry.value?.authorId === state.me.id)
const admin = computed(() => state.me.role === 'admin')
const canManage = computed(() => mine.value || admin.value)
const liked = computed(() => entry.value?.likes.includes(state.me.id))
const isEvent = computed(() => entry.value?.kind === 'event')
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

function preview(index: number) {
  uni.previewImage({ urls: photos.value, current: photos.value[index] })
}

const busy = ref(false)
async function submit(type: string, params: Record<string, unknown>) {
  if (busy.value) return false
  busy.value = true
  try {
    return !!(await act(type, params))
  } finally {
    busy.value = false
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
  if (!(await confirm('取消活动？', '取消后将通知已报名成员，活动无法恢复。'))) return
  if (await submit('cancel', { entryId: id.value })) toast('活动已取消')
}
async function removeEntry() {
  if (!entry.value) return
  const message = isEvent.value
    ? '活动、报名记录和讨论都将删除，无法恢复。'
    : '内容和所有评论都将删除，无法恢复。'
  if (!(await confirm('删除' + labels[entry.value.kind] + '？', message))) return
  if (await submit('remove', { entryId: id.value })) back()
}

const replies = computed(() => state.comments.filter((item) => item.entryId === id.value))
const byId = computed(() => new Map(replies.value.map((item) => [item.id, item])))
watch(
  () => byId.value.has(highlight.value),
  async (found) => {
    if (!found) return
    await nextTick()
    uni.pageScrollTo({ selector: '#comment-' + highlight.value, offsetTop: -65, duration: 220 })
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
  if (byId.value.has(commentId)) uni.pageScrollTo({ selector: '#comment-' + commentId, duration: 200 })
}
async function startReply(commentId: string) {
  if (busy.value) return
  replyTo.value = commentId
  await nextTick()
  uni.pageScrollTo({ selector: '#discussion', duration: 0 })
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
.gallery {
  margin-top: 24rpx;
  gap: 12rpx;
}
.photo,
.hero {
  border-radius: 18rpx;
  background: #f4f5f3;
}
.photo {
  flex: 1;
  min-width: 0;
  height: 206rpx;
}
.hero {
  width: 100%;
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
.gallery image,
.action,
.tools text,
.attendee,
.toggle,
.cancel,
.byline,
.quote,
.link {
  cursor: pointer;
}
/* #endif */
</style>
