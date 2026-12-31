<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Entry, Reply, TopicStatus } from '@/lib/model'
import { eventTime, member, state } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
import MemberName from '@/components/MemberName.vue'
import {
  canUpdateTopic,
  isTopicOpen,
  nextTopicStatuses,
  topicStatuses,
  topicStatusLabels as labels,
  topicTypeOf,
} from '@/lib/topics'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{
  entry: Entry
  accepted?: Reply
  saved: number
  busy: boolean
  reporting: boolean
}>()
const emit = defineEmits<{
  progress: [version: number, status: TopicStatus, note: string]
  claim: [claimed: boolean]
  jump: [commentId: string]
  reopen: []
}>()
const type = computed(() => topicTypeOf(props.entry))
const status = computed(() => props.entry.topic?.status)
const version = computed(() => props.entry.topic?.version ?? 0)
const editable = computed(() => canUpdateTopic(props.entry, state.me))
const handler = computed(() => props.entry.engagement?.handlerId)
const canClaim = computed(
  () =>
    state.topicTools === true &&
    type.value === 'feedback' &&
    editable.value &&
    isTopicOpen(props.entry) &&
    (!handler.value || handler.value === state.me.id),
)
const updates = computed(() => props.entry.topic?.updates || [])
const expanded = ref(false)
const records = computed(() => {
  const list = updates.value
  const initial = topicStatuses[type.value][0]
  const first = expanded.value ? 0 : Math.max(0, list.length - 1)
  return list
    .slice(first)
    .map((item, index) => {
      const before = list[first + index - 1]?.status ?? initial
      const reopened = before === 'resolved' || before === 'closed'
      const action =
        before === item.status ? '补充进展' : (reopened ? '重新打开 · ' : '更新为') + labels[item.status]
      return { ...item, action }
    })
    .reverse()
})

const draft = ref<{ version: number; status?: TopicStatus }>()
const note = ref('')
const noteLength = computed(() => Array.from(note.value.trim()).length)
const conflict = computed(() => !!draft.value && draft.value.version !== version.value)
const choices = computed(() =>
  status.value ? [status.value, ...nextTopicStatuses(type.value, status.value)] : [],
)
const valid = computed(() => {
  const value = draft.value
  return (
    !!value?.status &&
    !props.busy &&
    !props.reporting &&
    editable.value &&
    !conflict.value &&
    choices.value.includes(value.status) &&
    noteLength.value <= 200 &&
    (value.status !== status.value || noteLength.value > 0)
  )
})
function edit() {
  if (props.busy || !editable.value || !status.value) return
  // Acknowledge a newer snapshot explicitly. Keep the text, but reselect any status change.
  draft.value = { version: version.value, status: conflict.value ? undefined : status.value }
}
function choose(choice: TopicStatus) {
  if (draft.value && !props.busy && !conflict.value) draft.value.status = choice
}
function reset() {
  draft.value = undefined
  note.value = ''
}
watch([() => props.saved, () => props.entry.id, () => state.me.id, editable], reset)
function submit() {
  const value = draft.value
  if (value?.status && valid.value) emit('progress', value.version, value.status, note.value.trim())
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>

<template>
  <view v-if="status" class="topic-progress" @keydown="press">
    <view class="between progress-heading">
      <view class="row">
        <text>{{ type === 'feedback' ? '反馈进度' : type === 'help' ? '互助进度' : '招募进度' }}</text>
        <text v-if="type !== 'feedback'" class="current">{{ labels[status] }}</text>
      </view>
      <button
        v-if="editable && !draft"
        class="progress-edit"
        role="button"
        tabindex="0"
        :disabled="busy"
        @tap="edit"
      >
        更新进度
      </button>
    </view>
    <view v-if="type === 'feedback'" class="feedback-stages" aria-label="反馈处理流程">
      <view
        v-for="step in topicStatuses.feedback"
        :key="step"
        class="feedback-step"
        :class="{ active: step === status }"
        :aria-label="(step === status ? '当前阶段，' : '') + labels[step]"
      >
        <view class="step-dot" />
        <text>{{ labels[step] }}</text>
      </view>
    </view>
    <view
      v-if="state.topicTools === true && type === 'feedback' && (handler || canClaim)"
      class="between handler-row"
    >
      <view v-if="handler" class="row handler-name">
        <text class="meta-label">跟进人</text>
        <view class="actor cut"><MemberName :user="member(handler)" /></view>
      </view>
      <text v-else>暂未认领</text>
      <button
        v-if="canClaim"
        class="topic-claim"
        role="button"
        tabindex="0"
        :disabled="busy"
        @tap="emit('claim', !handler)"
      >
        {{ handler ? '取消认领' : '认领反馈' }}
      </button>
    </view>
    <view v-if="accepted" class="accepted-answer">
      <view class="row answer-author">
        <DnIcon name="circle-check" color="green" :size="30" />
        <text class="meta-label">已采纳</text>
        <view class="actor cut"><MemberName :user="member(accepted.authorId)" /></view>
      </view>
      <slot name="answer">
        <text class="record-note" user-select>{{ accepted.body }}</text>
      </slot>
      <view class="between answer-actions">
        <button class="answer-jump" role="button" tabindex="0" @tap="emit('jump', accepted.id)">
          查看原回答
        </button>
        <button
          v-if="entry.authorId === state.me.id"
          class="topic-reopen"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="emit('reopen')"
        >
          取消采纳并重开
        </button>
      </view>
    </view>
    <view class="timeline">
      <view v-for="item in records" :key="item.id" class="progress-record">
        <view class="row record-meta">
          <view class="actor cut">
            <MemberName v-if="item.actorId" :user="member(item.actorId)" />
            <text v-else>系统</text>
          </view>
          <text>{{ item.action }}</text>
          <text class="stamp">{{ eventTime(item.createdAt) }}</text>
        </view>
        <text v-if="item.note" class="record-note" user-select>{{ item.note }}</text>
      </view>
      <view v-if="expanded || !updates.length" class="progress-record">
        <view class="row record-meta">
          <view class="actor cut"><MemberName :user="member(entry.authorId)" /></view>
          <text>发布话题 · {{ labels[topicStatuses[type][0]] }}</text>
          <text class="stamp">{{ eventTime(entry.createdAt) }}</text>
        </view>
      </view>
    </view>
    <button
      v-if="updates.length"
      class="progress-history"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      @tap="expanded = !expanded"
    >
      {{ expanded ? '收起记录' : '查看全部 ' + (updates.length + 1) + ' 条记录' }}
    </button>
    <view v-if="editable && draft" class="progress-editor">
      <view v-if="conflict" class="progress-conflict" role="alert">
        话题有更新，当前为「{{ labels[status] }}」。已保留文字，请核对后重新选择状态。
        <button class="progress-rebase" role="button" tabindex="0" :disabled="busy" @tap="edit">
          按最新状态继续
        </button>
      </view>
      <view v-else class="row choices">
        <button
          v-for="choice in choices"
          :key="choice"
          class="progress-choice"
          :class="{ selected: choice === draft.status }"
          role="button"
          tabindex="0"
          :aria-pressed="choice === draft.status"
          :disabled="busy"
          @tap="choose(choice)"
        >
          {{ choice === status ? '补充进展' : (isTopicOpen(entry) ? '' : '重开为') + labels[choice] }}
        </button>
      </view>
      <view v-if="!conflict && !draft.status" class="progress-conflict">请重新选择上方的进度。</view>
      <view v-if="accepted && draft.status === 'seeking'" class="progress-conflict">
        重开将取消采纳，原回答会保留。
      </view>
      <textarea
        v-if="!reporting"
        v-model="note"
        class="field progress-note"
        :maxlength="400"
        :disabled="busy || conflict"
        :cursor-spacing="80"
        aria-label="进展说明"
        :placeholder="draft.status === status ? '请填写最新进展（必填）' : '说明这次状态变化（选填）'"
      />
      <view class="row progress-buttons">
        <text class="stamp" :class="{ 'too-long': noteLength > 200 }">{{ noteLength }} / 200</text>
        <button class="progress-cancel" role="button" tabindex="0" :disabled="busy" @tap="reset">取消</button>
        <button class="primary progress-submit" role="button" tabindex="0" :disabled="!valid" @tap="submit">
          提交进度
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.topic-progress {
  margin-top: 28rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: #f3f8f5;
  color: #254239;
  font-size: 25rpx;
}
.progress-heading {
  font-size: 29rpx;
  font-weight: 650;
}
.handler-row,
.answer-actions,
.progress-heading {
  flex-wrap: wrap;
  gap: 4px 10px;
}
.handler-row {
  margin: -6px 0 10px;
  color: #506b5e;
}
.handler-name,
.answer-author {
  min-width: 0;
  gap: 7px;
}
.meta-label {
  flex: none;
}
.topic-claim {
  padding: 5px 12px;
  border: 1px solid #c4ded1;
  background: #fff;
  color: #106446;
  border-radius: 9px;
  font-weight: 600;
}
.accepted-answer {
  margin: 12px 0;
  padding: 12px 14px 4px;
  background: #fff;
  border-left: 3px solid #238566;
  border-radius: 4px 10px 10px 4px;
}
.answer-author,
.answer-actions {
  color: #126b50;
  font-weight: 600;
}
.answer-author .actor {
  color: #254239;
}
.answer-jump,
.topic-reopen {
  padding: 8px 0;
}
.answer-actions .topic-reopen {
  font-weight: 500;
  color: #53665d;
}
.feedback-stages {
  display: flex;
  justify-content: space-between;
  position: relative;
  max-width: 480px;
  margin: 18rpx 0 26rpx;
}
.feedback-stages::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 16px;
  right: 16px;
  height: 1px;
  background: #c9dcd2;
}
.feedback-step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
  background: #f3f8f5;
  padding: 4px 9px;
  color: #5d7268;
  font-size: 12px;
  border-radius: 18px;
}
.step-dot {
  height: 7px;
  width: 7px;
  border: 1px solid currentColor;
  border-radius: 50%;
}
.feedback-step.active {
  background: #146e51;
  color: #fff;
  font-weight: 600;
}
.feedback-step.active .step-dot {
  background: currentColor;
}
.current,
.progress-edit,
.progress-history,
.progress-rebase {
  color: #126b50;
  font-size: 25rpx;
  font-weight: 600;
}
.current {
  margin-left: 14rpx;
  border-left: 1px solid #c5dace;
  padding-left: 14rpx;
  line-height: 1.15;
}
.progress-edit,
.progress-history {
  padding: 8rpx 0;
}
.timeline {
  margin-top: 12rpx;
}
.progress-record {
  position: relative;
  padding-left: 28rpx;
}
.progress-record::before,
.progress-record:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 6rpx;
  top: 0.8em;
  background: #bfd7cb;
}
.progress-record::before {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  transform: translate(-50%, -50%);
}
.progress-record:first-child::before {
  background: #188360;
  box-shadow: 0 0 0 6rpx #d6ece2;
}
.progress-record:not(:last-child) {
  padding-bottom: 24rpx;
}
.progress-record:not(:last-child)::after {
  width: 1px;
  transform: translateX(-50%);
  top: calc(0.8em + 6rpx);
  height: calc(100% - 12rpx);
}
.record-meta {
  flex-wrap: wrap;
  gap: 4rpx 10rpx;
  color: #476155;
}
.actor {
  font-weight: 600;
  max-width: 100%;
}
.stamp {
  font-size: 23rpx;
  color: #607368;
}
.record-note {
  display: block;
  margin-top: 6rpx;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  font-size: 27rpx;
  line-height: 1.65;
}
.progress-history {
  margin: 10rpx 0 0 28rpx;
  text-align: left;
  font-weight: 500;
}
.progress-editor {
  margin-top: 18rpx;
  padding-top: 22rpx;
  border-top: 1px solid #d8e7df;
}
.choices,
.progress-buttons {
  flex-wrap: wrap;
  gap: 12rpx;
}
.progress-choice {
  padding: 10rpx 18rpx;
  background: #fff;
  border: 1px solid #dbe6e0;
  border-radius: 16rpx;
}
.progress-choice.selected {
  color: #106446;
  background: #e2f2e9;
  border-color: #27815d;
  font-weight: 600;
}
.progress-conflict {
  color: #875b15;
}
.progress-rebase {
  padding: 10rpx 0;
  text-align: left;
}
.progress-note {
  margin: 18rpx 0;
  background: #fff;
  border: 1px solid #dbe6e0;
  height: 150rpx;
}
.progress-buttons .stamp {
  margin-right: auto;
}
.stamp.too-long {
  color: #a63224;
  font-weight: 600;
}
.progress-cancel,
.progress-submit {
  min-height: 66rpx;
  padding: 0 20rpx;
  font-size: 26rpx;
}
/* #ifdef H5 */
.progress-note:focus-within {
  border-color: #67a38d;
  box-shadow: 0 0 0 3px #126b5010;
}
@media (min-width: 960px) {
  .topic-progress {
    padding: 14px 20px 16px;
    margin-top: 22px;
    border-radius: 12px;
  }
  .progress-heading {
    font-size: 16px;
  }
  .topic-progress,
  .current,
  .progress-edit,
  .progress-history,
  .progress-rebase {
    font-size: 13px;
  }
  .record-note,
  .progress-note,
  .progress-submit,
  .progress-cancel {
    font-size: 14px;
  }
  .stamp {
    font-size: 12px;
  }
  .progress-note {
    height: 86px;
    padding: 10px 12px;
  }
  .progress-edit:hover,
  .progress-history:hover,
  .progress-rebase:hover,
  .progress-cancel:hover {
    text-decoration: underline;
  }
  .progress-submit,
  .progress-cancel {
    min-height: 36px;
    border-radius: 9px;
    padding: 0 14px;
  }
}
/* #endif */
</style>
