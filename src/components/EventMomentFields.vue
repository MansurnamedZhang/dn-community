<script setup lang="ts">
import { inject, onBeforeUnmount } from 'vue'
import { momentKey } from '@/lib/eventMoment'
import DnIcon from './Icon.vue'

const props = defineProps<{
  label: string
  day: string
  time: string
  start?: string
  end?: string
  compact?: boolean
}>()
const emit = defineEmits<{ day: [value: string]; time: [value: string] }>()
const pick = inject(momentKey)!
let live = true
onBeforeUnmount(() => {
  live = false
})

function choose(mode: 'date' | 'time') {
  const { day, time, start, end } = props
  const date = mode === 'date'
  const value = date ? day : time
  // Existing deadlines may already have elapsed. Never silently advance them to
  // today just because a member opened the wheel and pressed Confirm.
  const first = start && day < start ? day : start
  const last = end && day > end ? day : end
  pick(
    props.label + (date ? '日期' : '时间'),
    { mode, value, start: date ? first : undefined, end: date ? last : undefined },
    (next) => {
      if (!live || day !== props.day || time !== props.time || next === value) return
      if (date && ((props.start && next < props.start) || (props.end && next > props.end))) {
        uni.showToast({ title: '超出可选范围，已保留原日期', icon: 'none' })
        return
      }
      if (date) emit('day', next)
      else emit('time', next)
    },
  )
}
</script>
<template>
  <view class="pair" :class="{ compact }">
    <button class="pick-day" :aria-label="label + '日期 ' + day" @tap="choose('date')">
      <text>{{ day }}</text>
      <DnIcon v-if="!compact" name="chevron-down" color="muted" :size="28" />
    </button>
    <button class="pick-time" :aria-label="label + '时间 ' + time" @tap="choose('time')">
      <text>{{ time }}</text>
      <DnIcon v-if="!compact" name="chevron-down" color="muted" :size="28" />
    </button>
  </view>
</template>
<style scoped>
.pair {
  display: flex;
  gap: 16rpx;
  align-items: center;
  min-width: 0;
}
.pick-day,
.pick-time {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  height: 90rpx;
  padding: 0 24rpx;
  background: #f4f6f4;
  border-radius: 16rpx;
  font-size: 28rpx;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.pick-day {
  flex: 1.5;
}
.pick-time {
  flex: 1;
}
.compact {
  margin: 4px 0;
  gap: 8px;
}
.compact .pick-day,
.compact .pick-time {
  flex: none;
  height: 42px;
  padding: 0 10px;
  font-size: 14px;
  border-radius: 9px;
}
</style>
