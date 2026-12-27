<template>
  <view class="week">
    <view class="between date-head">
      <text class="section-title">{{ heading }}</text>
      <view v-if="!compact" class="row arrows">
        <text v-if="selected !== undefined" class="clear tap" @tap="clear">全部日期</text>
        <button class="arrow previous" aria-label="上一周" @tap="change(-1)">
          <DnIcon name="chevron-right" :size="32" />
        </button>
        <button class="arrow" aria-label="下一周" @tap="change(1)">
          <DnIcon name="chevron-right" :size="32" />
        </button>
      </view>
      <view v-else class="row all tap" @tap="emit('select')">
        查看全部
        <DnIcon name="chevron-right" :size="26" color="muted" />
      </view>
    </view>
    <view class="between">
      <view
        class="day tap"
        v-for="d in dates"
        :key="d.key"
        :class="{ today: d.today, chosen: d.key === selected }"
        @tap="choose(d.key)"
      >
        <text class="weekday">{{ d.week }}</text>
        <text class="num">{{ d.day }}</text>
        <view class="pin" :class="{ has: d.count }" />
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import DnIcon from './Icon.vue'
import { dateBadge } from '@/lib/presentation'
import { now, dayKey } from '@/lib/store'
import { events } from '@/lib/events'
const props = defineProps<{ compact?: boolean; selected?: number }>()
const emit = defineEmits<{ select: [day?: number] }>()
const offset = ref(0)
const dates = computed(() =>
  Array.from({ length: 7 }, (_, i) => {
    const key = dayKey(now.value) + offset.value * 7 + i
    const b = dateBadge(new Date(key * 86400000).toISOString())
    return {
      key,
      month: +b.month,
      day: +b.day,
      week: b.weekday.slice(-1),
      today: key === dayKey(now.value),
      count: events.value.filter((e) => !e.cancelled && dayKey(e.startsAt!) === key).length,
    }
  }),
)
const heading = computed(() =>
  props.compact
    ? '近期日程'
    : dates.value[0].month +
      '月' +
      (dates.value[6].month !== dates.value[0].month ? ' – ' + dates.value[6].month + '月' : '') +
      '活动',
)
function change(step: number) {
  offset.value += step
  emit('select', undefined)
}
function clear() {
  offset.value = 0
  emit('select', undefined)
}
function choose(key: number) {
  emit('select', props.selected === key ? undefined : key)
}
</script>
<style scoped>
.date-head {
  margin-bottom: 24rpx;
}
.day {
  width: 13%;
  border-radius: 18rpx;
  padding: 12rpx 0 10rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5rpx;
}
.weekday {
  font-size: 23rpx;
  color: #819087;
}
.num {
  font-weight: 650;
  font-size: 30rpx;
}
.day.today {
  color: #126643;
  background: #edf6ef;
}
.today .weekday {
  color: #126643;
}
.day.chosen {
  background: #167450;
  color: #fff;
}
.chosen .weekday {
  color: #effbf4;
}
.pin {
  width: 8rpx;
  height: 8rpx;
  border-radius: 50%;
}
.pin.has {
  background: #258557;
}
.chosen .pin.has {
  background: #c6f89a;
}
.arrow {
  padding: 9rpx;
}
.previous {
  transform: rotate(180deg);
}
.clear {
  color: #167450;
  margin-right: 12rpx;
  font-size: 24rpx;
}
.all {
  color: #728278;
  font-size: 24rpx;
  gap: 2rpx;
}
</style>
