<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { state, detail, timeAgo, now } from '@/lib/store'
import { topicStatusLabels, topicTypeLabels, topicTypeOf } from '@/lib/topics'
import DnIcon from './Icon.vue'

const props = defineProps<{ inbox?: boolean }>()
const shown = ref(3)
const work = ref(false)
watch(
  () => state.me.id,
  () => {
    shown.value = 3
    work.value = false
  },
)
const groups = computed(() => {
  const notices = new Map<string, number>()
  for (const n of state.notices)
    if (!n.read && n.entryId && !n.removed)
      notices.set(n.entryId, Math.max(n.createdAt, notices.get(n.entryId) ?? 0))
  const mine = [],
    queue = []
  const admin = state.me.role === 'admin'
  for (const e of state.entries) {
    if (e.kind !== 'topic') continue
    const d = e.engagement,
      t = e.topic
    const outstanding = admin && t?.type === 'feedback' && t.status !== 'resolved'
    if (!d?.follow && !outstanding) continue
    const update = t?.updates[t.updates.length - 1]
    const at = d?.updatedAt ?? update?.createdAt ?? e.createdAt
    const status = d?.acceptedId
      ? '已采纳'
      : d?.summary
        ? '作者小结'
        : t?.status
          ? topicStatusLabels[t.status]
          : topicTypeLabels[topicTypeOf(e)]
    const row = {
      id: e.id,
      title: e.title,
      at,
      status,
      unread: notices.get(e.id) ?? 0,
      text: d?.summary || update?.note || '',
      pending: false,
    }
    if (d?.follow) mine.push(row)
    if (outstanding && (!d?.handlerId || d.handlerId === state.me.id || now.value - at > 86400000)) {
      queue.push({
        ...row,
        pending: !d?.handlerId,
        status: !d?.handlerId ? '待认领' : d.handlerId === state.me.id ? '我负责' : '待跟进',
        text: now.value - at > 86400000 ? '超过一天未更新' : row.text,
      })
    }
  }
  mine.sort((a, b) => b.unread - a.unread || b.at - a.at)
  queue.sort((a, b) => Number(b.pending) - Number(a.pending) || a.at - b.at)
  return { mine, queue }
})
const inQueue = computed(() => groups.value.queue.length > 0 && (work.value || !groups.value.mine.length))
const rows = computed(() => (inQueue.value ? groups.value.queue : groups.value.mine))
function change() {
  work.value = !inQueue.value
  shown.value = 3
}
function more() {
  shown.value = shown.value >= rows.value.length ? 3 : shown.value + 6
}
</script>
<template>
  <view v-if="state.topicTools && rows.length" class="follow-list" :class="{ 'in-inbox': props.inbox }">
    <view class="between follow-head">
      <view class="row heading-name">
        <DnIcon :name="inQueue ? 'messages-square' : 'bell'" color="green" :size="32" />
        <text>{{ inQueue ? '反馈待办' : '我的后续' }}</text>
        <text class="follow-count">{{ rows.length }}</text>
      </view>
      <button
        v-if="groups.mine.length && groups.queue.length"
        class="alternate"
        role="button"
        tabindex="0"
        @tap="change"
        @keydown.enter.space.prevent="change"
      >
        {{ inQueue ? '看关注' : '待办 ' + groups.queue.length }}
      </button>
    </view>
    <button
      v-for="r in rows.slice(0, shown)"
      :key="r.id"
      role="button"
      tabindex="0"
      class="follow-row"
      @tap="detail(r.id)"
      @keydown.enter.space.prevent="detail(r.id)"
    >
      <view class="row row-info">
        <text class="follow-status" :class="{ waiting: r.pending }">{{ r.status }}</text>
        <text>{{ timeAgo(r.at) }}</text>
        <text v-if="r.unread" class="fresh">有新消息</text>
      </view>
      <view class="cut follow-title">{{ r.title }}</view>
      <view v-if="r.text" class="cut follow-detail">{{ r.text }}</view>
    </button>
    <button
      v-if="rows.length > 3"
      class="alternate expand"
      role="button"
      tabindex="0"
      @tap="more"
      @keydown.enter.space.prevent="more"
    >
      {{ shown >= rows.length ? '收起' : '查看更多' }}
    </button>
  </view>
</template>
<style scoped>
.follow-list {
  min-width: 0;
  background: #fff;
  border: 1rpx solid #e4ece6;
  border-radius: 24rpx;
  margin-top: 22rpx;
  padding: 25rpx 30rpx 6rpx;
}
.follow-list.in-inbox {
  background: linear-gradient(135deg, #f0f8f1, #fbfdfa);
  margin-top: 0;
  border: 0;
  border-bottom: 1rpx solid #e1ece3;
  border-radius: 0;
}
.heading-name {
  font-size: 30rpx;
  font-weight: 680;
  gap: 12rpx;
  color: #18382c;
}
.follow-count {
  font-size: 24rpx;
  color: #287458;
  font-weight: 600;
}
.alternate {
  font-size: 25rpx;
  line-height: 1.5;
  color: #14694d;
  min-height: 56rpx;
}
.follow-row {
  padding: 22rpx 0;
  display: block;
  text-align: left;
  width: 100%;
  border-radius: 0;
  line-height: 1.5;
}
.follow-row + .follow-row {
  border-top: 1rpx solid #e3ede6;
}
.row-info {
  font-size: 23rpx;
  gap: 16rpx;
  color: #667a70;
  flex-wrap: wrap;
}
.follow-status {
  color: #12694e;
  font-weight: 650;
}
.follow-status.waiting {
  color: #975014;
}
.fresh {
  font-size: 21rpx;
  margin-left: auto;
  color: #13714f;
}
.follow-title {
  font-size: 29rpx;
  font-weight: 600;
  margin-top: 5rpx;
}
.follow-detail {
  font-size: 25rpx;
  color: #60766a;
  margin-top: 3rpx;
}
.expand {
  width: 100%;
  padding-bottom: 10rpx;
}
@media (min-width: 960px) {
  .follow-list {
    padding: 19px 20px 5px;
    margin-top: 18px;
    border-radius: 15px;
  }
  .heading-name {
    font-size: 16px;
    gap: 8px;
  }
  .follow-count,
  .alternate,
  .follow-detail {
    font-size: 13px;
  }
  .alternate {
    min-height: 29px;
  }
  .follow-row {
    padding: 14px 0;
  }
  .row-info {
    gap: 10px;
    font-size: 12px;
  }
  .fresh {
    font-size: 11px;
  }
  .follow-title {
    font-size: 15px;
    margin-top: 5px;
  }
  .follow-row:hover .follow-title,
  .alternate:hover {
    color: #147458;
  }
}
</style>
