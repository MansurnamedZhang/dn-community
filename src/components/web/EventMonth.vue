<template>
  <section class="calendar" aria-label="活动月历">
    <div class="date-head">
      <h2 class="month-title" aria-live="polite">{{ calendarTitle(month, true) }}</h2>
      <button
        class="today-link"
        role="button"
        tabindex="0"
        @click="emit('select', today)"
        @keydown.enter.space.prevent="emit('select', today)"
      >
        今天
      </button>
      <button
        v-for="step in [-1, 1]"
        :key="step"
        class="arrow"
        :class="step < 0 ? 'previous' : 'next'"
        role="button"
        tabindex="0"
        :aria-label="step < 0 ? '上个月' : '下个月'"
        @click="emit('move', monthStart(month, step))"
        @keydown.enter.space.prevent="emit('move', monthStart(month, step))"
      >
        <WebIcon :name="step < 0 ? 'chevron-left' : 'chevron-right'" :size="17" />
      </button>
    </div>
    <div class="date-grid" ref="grid">
      <span v-for="name in weekdays" :key="name" class="weekday">{{ name }}</span>
      <button
        v-for="date in dates"
        :key="date.key"
        class="cell"
        :class="{
          day: !date.outside,
          outside: date.outside,
          today: date.key === today,
          chosen: date.key === selected,
        }"
        role="button"
        :tabindex="date.key === focusDay ? 0 : -1"
        :data-day="date.key"
        :title="date.label"
        :aria-label="date.label"
        :aria-pressed="date.key === selected"
        :aria-current="date.key === today ? 'date' : undefined"
        @click="choose(date.key)"
        @keydown.enter.space.prevent="choose(date.key)"
        @keydown="navigate($event, date.key)"
      >
        <span class="num">{{ date.day }}</span>
        <span class="pin" :class="{ has: date.count, mine: date.mine }" />
      </button>
    </div>
    <div class="legend">
      <span class="mark" />
      有活动
      <span class="mark mine" />
      我的日程
      <span class="timezone">北京时间</span>
    </div>
    <slot />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { calendarDays, calendarTitle, monthStart, weekdays } from '@/lib/calendar'
import WebIcon from './WebIcon.vue'

const props = defineProps<{
  month: number
  today: number
  selected?: number
  marks: Map<number, { count: number; mine: boolean }>
}>()
const emit = defineEmits<{ select: [day: number]; clear: []; move: [month: number] }>()
const grid = ref<HTMLElement>()
const focusDay = computed(
  () => props.selected ?? (monthStart(props.today) === props.month ? props.today : props.month),
)
const dates = computed(() =>
  calendarDays(props.month, true).map((date) => {
    const { count, mine } = props.marks.get(date.key) ?? { count: 0, mine: false }
    const label =
      (date.key === props.today ? '今天，' : '') +
      date.month +
      '月' +
      date.day +
      '日，周' +
      date.week +
      (count ? '，' + count + ' 场活动' : '') +
      (mine ? '，有我参与的活动' : '')
    return { ...date, count, mine, label }
  }),
)

function choose(key: number) {
  if (key === props.selected) emit('clear')
  else emit('select', key)
}

// Keep the calendar to one tab stop, including when the selection crosses a month.
const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
async function navigate(event: KeyboardEvent, key: number) {
  const offset = offsets[event.key]
  if (!offset || event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  const target = key + offset
  emit('select', target)
  await nextTick()
  grid.value?.querySelector<HTMLElement>('[data-day="' + target + '"]')?.focus()
}
</script>

<style scoped>
.calendar {
  position: sticky;
  top: 92px;
  padding: 18px 15px;
  border: 1px solid #e5eae7;
  border-radius: 16px;
  background: white;
}
.date-head,
.legend,
.arrow,
.today-link,
.cell {
  display: flex;
  align-items: center;
}
.date-head {
  gap: 3px;
  margin: 0 2px 14px 6px;
}
.month-title {
  flex: 1;
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}
.arrow,
.today-link,
.cell {
  justify-content: center;
  border-radius: 8px;
  transition: background-color 0.15s;
}
.arrow {
  width: 28px;
  height: 28px;
  color: #52695f;
}
.today-link {
  height: 27px;
  padding: 0 10px;
  margin-right: 4px;
  color: #126b50;
  background: #edf6f1;
  font-size: 13px;
  font-weight: 600;
}
.date-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  row-gap: 3px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.weekday {
  color: #72827a;
  font-size: 13px;
  line-height: 30px;
}
.cell {
  flex-direction: column;
  width: 100%;
  max-width: 40px;
  height: 40px;
  margin: 0 auto;
  padding-top: 5px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  border-radius: 11px;
}
.outside {
  color: #adbab4;
}
.cell.today {
  background: #e7f4ed;
  color: #126b50;
  font-weight: 700;
}
.cell:hover,
.arrow:hover,
.today-link:hover {
  background: #e1efe8;
  color: #126b50;
}
.cell.chosen {
  background: #126b50;
  color: white;
}
.pin {
  display: inline-block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
}
.pin.has,
.mark {
  background: #21926c;
}
.chosen .pin.has {
  background: white;
}
.pin.has.mine,
.mark.mine {
  background: #e39b3d;
}
.legend {
  margin: 14px 6px 0;
  padding-top: 15px;
  border-top: 1px solid #edf1ef;
  color: #677a71;
  font-size: 12px;
  gap: 6px;
}
.mark {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.legend .mine {
  margin-left: 8px;
}
.timezone {
  margin-left: auto;
}
</style>
