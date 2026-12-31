<template>
  <view class="week" :class="{ expanded }">
    <view class="between date-head">
      <template v-if="compact">
        <text class="section-title">近期日程</text>
        <view class="row all tap" @tap="emit('select')">
          查看全部
          <DnIcon name="chevron-right" :size="26" color="muted" />
        </view>
      </template>
      <template v-else>
        <text class="section-title">{{ heading }}</text>
        <view class="row arrows">
          <button v-if="selected !== undefined" class="clear" @tap="emit('select', undefined)">
            全部日期
          </button>
          <button v-else-if="away" class="today-link" @tap="backToToday">今天</button>
          <button class="arrow previous" :aria-label="expanded ? '上个月' : '上一周'" @tap="move(-1)">
            <DnIcon name="chevron-right" :size="32" />
          </button>
          <button class="arrow next" :aria-label="expanded ? '下个月' : '下一周'" @tap="move(1)">
            <DnIcon name="chevron-right" :size="32" />
          </button>
        </view>
      </template>
    </view>
    <view v-if="compact" class="between">
      <view
        v-for="d in compactDays"
        :key="d.key"
        class="day tap"
        :class="{ today: d.today }"
        @tap="choose(d.key)"
      >
        <text class="weekday">{{ d.week }}</text>
        <text class="num">{{ d.day }}</text>
        <view class="pin" :class="{ has: d.hasEvent }" />
      </view>
    </view>
    <template v-else>
      <view v-if="expanded" class="row weekday-row">
        <text v-for="label in weekdays" :key="label" class="weekday">{{ label }}</text>
      </view>
      <swiper
        class="calendar-swiper"
        :class="heightClass"
        :current="current"
        :circular="true"
        :duration="220"
        @change="onSlide"
      >
        <swiper-item v-for="page in pages" :key="page.slot" :aria-hidden="!page.active">
          <view class="date-grid" @mousedown="startDrag" @mousemove="trackDrag" @touchstart="resetDrag">
            <view
              v-for="d in page.days"
              :key="d.key"
              class="cell tap"
              :class="{
                day: page.active && !d.outside,
                today: d.today,
                chosen: d.key === selected,
                outside: d.outside,
              }"
              role="button"
              :tabindex="page.active ? 0 : -1"
              :aria-label="d.label"
              :aria-pressed="d.key === selected"
              @tap="page.active && !dragged && choose(d.key)"
              @keydown.enter.space.prevent="choose(d.key)"
            >
              <text v-if="!expanded" class="weekday">{{ d.week }}</text>
              <text class="num">{{ d.day }}</text>
              <view class="pin" :class="{ has: d.hasEvent }" />
            </view>
          </view>
        </swiper-item>
      </swiper>
      <button
        class="row calendar-toggle"
        hover-class="none"
        :aria-label="expanded ? '收起月历' : '展开月历'"
        :aria-expanded="expanded"
        @tap="toggle"
      >
        <view class="row handle" aria-hidden="true">
          <view class="caret">
            <DnIcon name="chevron-right" color="green" :size="48" />
          </view>
        </view>
      </button>
    </template>
  </view>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import DnIcon from './Icon.vue'
import { calendarDays, calendarTitle, monthStart, pageStep, weekdays, weekFor } from '@/lib/calendar'
import { now, dayKey } from '@/lib/store'
import { type EventFilter, events, lastEventDay, matchesEventDay, myEvents } from '@/lib/events'

const props = defineProps<{ compact?: boolean; selected?: number; mode?: EventFilter }>()
const emit = defineEmits<{ select: [day?: number]; monthChange: [firstDay?: number] }>()
const today = computed(() => dayKey(now.value))
const week = ref<number>()
const month = ref<number>()
watch(month, (start) => emit('monthChange', start))
const expanded = computed(() => month.value !== undefined)
const first = computed(() => month.value ?? week.value ?? today.value)
const heading = computed(() => calendarTitle(first.value, expanded.value))
const away = computed(() => first.value !== (expanded.value ? monthStart(today.value) : today.value))
const current = ref(0)
const eventDays = computed(() => {
  const keys = new Set<number>()
  const mode = props.mode ?? '近期'
  for (const e of mode === '我参与的' ? myEvents.value : events.value) {
    if (e.cancelled || e.startsAt === undefined) continue
    const last = lastEventDay(e)
    for (let key = dayKey(e.startsAt); key <= last; key++) {
      if (matchesEventDay(e, key, mode)) keys.add(key)
    }
  }
  return keys
})

function daysAt(key: number, full: boolean) {
  return calendarDays(key, full).map((date) => {
    const hasEvent = eventDays.value.has(date.key)
    const todayDate = date.key === today.value
    return {
      ...date,
      hasEvent,
      today: todayDate,
      label:
        (todayDate ? '今天，' : '') +
        date.month +
        '月' +
        date.day +
        '日，周' +
        date.week +
        (hasEvent ? '，有活动' : ''),
    }
  })
}

function startAt(step: number) {
  return expanded.value ? monthStart(first.value, step) : first.value + step * 7
}

const compactDays = computed(() => daysAt(today.value, false))
const pages = computed(() =>
  [0, 1, 2].map((slot) => ({
    slot,
    active: slot === current.value,
    days: daysAt(startAt(pageStep(current.value, slot)), expanded.value),
  })),
)
const heightClass = computed(() =>
  expanded.value ? 'rows-' + pages.value[current.value].days.length / 7 : '',
)

function toggle() {
  if (expanded.value) collapse()
  else month.value = monthStart(props.selected ?? first.value)
}

function collapse() {
  if (month.value === undefined) return
  const previous = week.value ?? today.value
  if (props.selected !== undefined) {
    if (props.selected < previous || props.selected >= previous + 7) {
      week.value = weekFor(props.selected, today.value)
    }
  } else if (monthStart(previous) !== month.value) {
    // Use the first rolling week that begins inside the month, even across New Year.
    week.value = month.value === monthStart(today.value) ? undefined : weekFor(month.value + 6, today.value)
  }
  month.value = undefined
}
defineExpose({ collapse })

function move(step: number) {
  if (expanded.value) month.value = startAt(step)
  else week.value = startAt(step)
  current.value = (current.value + step + 3) % 3
  if (props.selected !== undefined) emit('select', undefined)
}

// A mouse drag in the mobile web view can finish with a click on the moving date.
let mouseX = 0
let dragged = false
function resetDrag() {
  dragged = false
}
function startDrag(event: MouseEvent) {
  mouseX = event.clientX
  resetDrag()
}
function trackDrag(event: MouseEvent) {
  if (event.buttons === 1 && Math.abs(event.clientX - mouseX) > 8) dragged = true
}

function onSlide(event: { detail: { current: number; source: string } }) {
  // The arrows also update swiper.current. Only a gesture should advance the dates again.
  if (event.detail.source !== 'touch') return
  const step = pageStep(current.value, event.detail.current)
  if (step) move(step)
}

function backToToday() {
  week.value = undefined
  if (expanded.value) month.value = monthStart(today.value)
}

function choose(key: number) {
  if (expanded.value) month.value = monthStart(key)
  emit('select', props.selected === key ? undefined : key)
}
</script>
<style scoped>
.date-head {
  margin-bottom: 18rpx;
}
.calendar-toggle {
  justify-content: center;
  width: 100%;
  height: 84rpx;
  min-height: 44px;
}
.handle {
  justify-content: center;
  width: 112rpx;
  height: 42rpx;
  border-radius: 22rpx;
  background: #edf6ef;
}
.calendar-toggle:active .handle {
  background: #dcefe2;
}
.caret {
  display: flex;
  transform: rotate(90deg);
  transition: transform 0.2s ease;
}
.expanded .caret {
  transform: rotate(-90deg);
}
.arrows {
  margin-right: -14rpx;
}
.arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 68rpx;
  height: 68rpx;
  min-width: 40px;
  min-height: 40px;
}
.previous {
  transform: rotate(180deg);
}
.clear,
.today-link {
  color: #167450;
  min-height: 40px;
  padding: 12rpx;
  font-size: 24rpx;
}
.today-link {
  font-weight: 600;
}
.all {
  color: #586e62;
  font-size: 24rpx;
  gap: 2rpx;
}
.calendar-swiper {
  height: 116rpx;
  transition: height 0.2s ease;
}
.rows-4 {
  height: 320rpx;
}
.rows-5 {
  height: 400rpx;
}
.rows-6 {
  height: 480rpx;
}
.date-grid {
  display: flex;
  flex-wrap: wrap;
}
.weekday-row .weekday {
  width: 14.2857%;
  text-align: center;
  line-height: 48rpx;
}
.day,
.cell {
  width: 13%;
  border-radius: 18rpx;
  padding: 12rpx 0 10rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5rpx;
}
.cell {
  width: 14.2857%;
  height: 116rpx;
  padding: 0;
}
.expanded .cell {
  height: 80rpx;
  padding-top: 6rpx;
}
.weekday {
  font-size: 23rpx;
  color: #586e62;
}
.num {
  font-weight: 650;
  font-size: 30rpx;
  line-height: 42rpx;
}
.outside {
  color: #acb7b1;
}
.today {
  color: #126643;
  background: #edf6ef;
}
.today .weekday {
  color: #126643;
}
.chosen {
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
@media screen and (max-width: 374px) {
  .clear,
  .today-link,
  .all,
  .weekday {
    font-size: 12px;
  }
  .num {
    font-size: 14px;
  }
}
</style>
