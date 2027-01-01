<template>
  <view class="week" :class="{ expanded, compact, 'has-reset': selected !== undefined || away }">
    <view class="between date-head">
      <template v-if="compact">
        <text class="section-title">近期日程</text>
        <view
          class="row all tap"
          role="button"
          tabindex="0"
          @tap="emit('select')"
          @keydown.enter.space.prevent="emit('select')"
        >
          查看全部
          <DnIcon name="chevron-right" :size="26" color="muted" />
        </view>
      </template>
      <template v-else>
        <text class="section-title" aria-live="polite">{{ heading }}</text>
        <view class="row arrows">
          <button
            v-if="selected !== undefined"
            class="clear"
            role="button"
            tabindex="0"
            @tap="emit('select', undefined)"
            @keydown.enter.space.prevent="emit('select', undefined)"
          >
            全部日期
          </button>
          <button
            v-else-if="away"
            class="today-link"
            role="button"
            tabindex="0"
            @tap="backToToday"
            @keydown.enter.space.prevent="backToToday"
          >
            今天
          </button>
          <button
            class="arrow previous"
            role="button"
            tabindex="0"
            :aria-label="expanded ? '上个月' : '上一周'"
            @tap="move(-1)"
            @keydown.enter.space.prevent="move(-1)"
          >
            <DnIcon name="chevron-right" :size="32" />
          </button>
          <button
            class="arrow next"
            role="button"
            tabindex="0"
            :aria-label="expanded ? '下个月' : '下一周'"
            @tap="move(1)"
            @keydown.enter.space.prevent="move(1)"
          >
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
        role="button"
        tabindex="0"
        :aria-label="d.label"
        @keydown.enter.space.prevent="choose(d.key)"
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
                highlighted: d.key === (selected ?? today),
                outside: d.outside,
              }"
              role="button"
              :tabindex="page.active && d.key === focusDay ? 0 : -1"
              :data-day="page.active ? d.key : undefined"
              :aria-label="d.label"
              :aria-current="d.today ? 'date' : undefined"
              :aria-pressed="d.key === selected"
              @tap="page.active && !dragged && choose(d.key)"
              @keydown.enter.space.prevent="page.active && choose(d.key)"
              @keydown="page.active && navigate($event, d.key)"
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
        role="button"
        tabindex="0"
        :aria-label="expanded ? '收起月历' : '展开月历'"
        :aria-expanded="expanded"
        @tap="toggle"
        @keydown.enter.space.prevent="toggle"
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
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue'
import DnIcon from './Icon.vue'
import { calendarDays, calendarTitle, monthStart, pageStep, weekdays, weekFor } from '@/lib/calendar'
import { now, dayKey } from '@/lib/store'
import { type EventFilter, events, lastEventDay, matchesEventDay, myEvents } from '@/lib/events'

const props = defineProps<{ compact?: boolean; selected?: number; mode?: EventFilter }>()
const emit = defineEmits<{ select: [day?: number]; monthChange: [firstDay?: number] }>()
const today = computed(() => dayKey(now.value))
const week = ref(props.selected === undefined ? undefined : weekFor(props.selected, today.value))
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
const focusDay = computed(() => {
  const days = pages.value[current.value].days
  const target = props.selected ?? today.value
  return days.some((d) => !d.outside && d.key === target) ? target : first.value
})
const vm = getCurrentInstance()
const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
async function navigate(event: KeyboardEvent, key: number) {
  // #ifdef H5
  const offset = offsets[event.key]
  if (!offset || event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  const target = key + offset
  if (expanded.value) month.value = monthStart(target)
  else if (target < first.value || target >= first.value + 7) week.value = weekFor(target, today.value)
  emit('select', target)
  await nextTick()
  // All three swiper pages are mounted. Only the active one has data-day attributes.
  const root: HTMLElement | undefined = vm?.proxy?.$el
  root?.querySelector<HTMLElement>('[data-day="' + target + '"]')?.focus()
  // #endif
}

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
/* #ifdef H5 */
.dn-mobile .week {
  position: relative;
}
.dn-mobile .week:not(.expanded) .date-head {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  margin: 0;
  height: 44px;
}
.dn-mobile .date-head .section-title {
  padding-left: 6px;
  font-size: 13px;
  font-weight: 500;
  color: #52695f;
}
.dn-mobile .week.has-reset:not(.expanded) .section-title {
  display: none;
}
.dn-mobile .week.has-reset:not(.expanded) .arrows {
  width: 100%;
}
.dn-mobile .expanded .date-head {
  margin-bottom: 4px;
}
.dn-mobile .expanded .section-title {
  font-size: 16px;
  color: #192d26;
  font-weight: 650;
}
.dn-mobile .arrows {
  margin: 0;
}
.dn-mobile .arrow,
.dn-mobile .clear,
.dn-mobile .today-link {
  min-height: 44px;
  min-width: 44px;
  padding: 0 6px;
}
.dn-mobile .clear,
.dn-mobile .today-link {
  margin-right: auto;
  font-size: 13px;
  font-weight: 600;
  color: #126b50;
}
.dn-mobile .arrow {
  width: 44px;
  height: 44px;
}
.dn-mobile .arrow :deep(.glyph) {
  width: 17px !important;
  height: 17px !important;
}
.dn-mobile .calendar-toggle {
  position: relative;
  width: 84px;
  height: 44px;
  margin: 0 auto;
}
.dn-mobile .handle {
  width: 56px;
  height: 24px;
  background: #edf5ef;
  border-radius: 10px;
}
.dn-mobile .caret :deep(.glyph) {
  width: 20px !important;
  height: 20px !important;
}
.dn-mobile .date-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}
.dn-mobile .calendar-swiper,
.dn-mobile .cell {
  height: 64px;
}
.dn-mobile .cell {
  width: 100%;
  max-width: 54px;
  margin: 0 auto;
  gap: 3px;
  padding: 0;
  border-radius: 10px;
}
.dn-mobile .cell:focus-visible {
  outline: 2px solid #338361;
  outline-offset: -3px;
}
.dn-mobile .expanded .cell {
  height: 44px;
  padding-top: 5px;
}
.dn-mobile .rows-4 {
  height: 176px;
}
.dn-mobile .rows-5 {
  height: 220px;
}
.dn-mobile .rows-6 {
  height: 264px;
}
.dn-mobile .weekday {
  font-size: 12px;
  line-height: 18px;
}
.dn-mobile .weekday-row .weekday {
  line-height: 30px;
}
.dn-mobile .num {
  font-size: 16px;
  font-weight: 600;
  line-height: 23px;
}
.dn-mobile .expanded .num {
  font-size: 14px;
}
.dn-mobile .pin {
  width: 5px;
  height: 5px;
}
.dn-mobile .cell.highlighted {
  background: #146d51;
  color: #fff;
}
.dn-mobile .highlighted .weekday {
  color: #fff;
}
.dn-mobile .highlighted .pin.has {
  background: #d6f69b;
}
.dn-mobile .cell.highlighted:focus-visible {
  outline-color: #d6f69b;
}
/* #endif */
</style>
