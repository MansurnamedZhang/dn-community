<template>
  <section class="board">
    <div class="heading">
      <h1>活动日历</h1>
      <button class="launch" role="button" tabindex="0" @click="launch" @keydown.enter.space.prevent="launch">
        <WebIcon name="plus" :size="18" />
        发起活动
      </button>
    </div>
    <div class="layout">
      <EventMonth
        :month="month"
        :today="today"
        :selected="day"
        :marks="marks"
        @move="move"
        @select="selectDay"
        @clear="clearDate"
      >
        <button
          v-if="schedule.length"
          class="export"
          role="button"
          tabindex="0"
          :title="'导出我发起或已报名且尚未结束的全部 ' + schedule.length + ' 场活动（.ics）'"
          @click="exportSchedule"
          @keydown.enter.space.prevent="exportSchedule"
        >
          <WebIcon name="download" :size="16" />
          导出我的日程（{{ schedule.length }}）
        </button>
      </EventMonth>

      <div class="agenda-list">
        <div class="toolbar">
          <div class="filters" role="group" aria-label="活动范围">
            <button
              v-for="tab in filters"
              :key="tab"
              class="filter"
              :class="{ current: mode === tab }"
              role="button"
              tabindex="0"
              :aria-pressed="mode === tab"
              @click="changeMode(tab)"
              @keydown.enter.space.prevent="changeMode(tab)"
            >
              {{ tab }}
            </button>
          </div>
          <div class="options">
            <button
              v-if="mode === '近期'"
              class="available"
              role="button"
              tabindex="0"
              :aria-pressed="openOnly"
              @click="openOnly = !openOnly"
              @keydown.enter.space.prevent="openOnly = !openOnly"
            >
              <span class="box"><WebIcon v-if="openOnly" name="check" :size="13" /></span>
              只看可报名
            </button>
            <div class="category">
              <select aria-label="活动分类" v-model="category">
                <option value="">全部分类</option>
                <option v-for="name in categories" :key="name" :value="name">{{ name }}</option>
              </select>
              <WebIcon name="chevron-down" :size="14" />
            </div>
          </div>
        </div>
        <div v-if="dateLabel" class="range" role="status">
          <WebIcon name="calendar-days" :size="16" />
          {{ dateLabel }} · {{ visible.length }} 场活动
          <button
            class="clear"
            role="button"
            tabindex="0"
            @click="clearDate"
            @keydown.enter.space.prevent="clearDate"
          >
            全部日期
            <WebIcon name="x" :size="14" />
          </button>
        </div>
        <article v-for="(item, i) in visible" :key="item.id" class="event">
          <div
            class="event-main"
            role="button"
            tabindex="0"
            :aria-label="'查看活动详情，' + item.title + '，' + eventRange(item) + '，' + status(item)"
            @click="detail(item.id)"
            @keydown.enter.space.prevent="detail(item.id)"
          >
            <view class="photo">
              <SmartCover :src="cover(item)" :eager="i < 4" />
              <text v-if="item.program && item.program.template !== '自由活动'" class="template-label cut">
                {{ item.program.template }}
              </text>
            </view>
            <div class="description">
              <div class="meta">
                <span>{{ eventRange(item) }}</span>
                <span class="state" :data-status="status(item)">
                  {{ status(item) }}
                </span>
              </div>
              <h3 class="section-title cut" :title="item.title">{{ item.title }}</h3>
              <div class="place">
                <WebIcon name="map-pin" :size="15" />
                <span class="cut" :title="item.location">{{ item.location }}</span>
              </div>
              <div class="participants">
                <span v-if="item.feeFen" class="event-price">{{ priceLabel(item.feeFen) }}/人</span>
                <div class="organizer cut">
                  <MemberName :user="member(item.authorId)" />
                  <span>发起</span>
                </div>
                <div class="attendance">
                  <span class="sep" />
                  <WebIcon name="users" :size="15" />
                  <span>{{ attendeeCount(item) }} / {{ item.capacity }} 人</span>
                </div>
              </div>
            </div>
          </div>
          <div v-if="!item.hidden" class="event-actions">
            <button
              class="save"
              role="button"
              tabindex="0"
              :aria-pressed="isSaved(item.id)"
              :aria-label="isSaved(item.id) ? '取消收藏' : '收藏活动'"
              :title="isSaved(item.id) ? '取消收藏' : '收藏活动'"
              @click="toggleSaved(item.id)"
              @keydown.enter.space.prevent="toggleSaved(item.id)"
            >
              <WebIcon :name="isSaved(item.id) ? 'bookmark-check' : 'bookmark'" :size="18" />
            </button>
            <ShareTrigger :item="item" icon-only />
          </div>
        </article>
        <div v-if="!visible.length" class="empty" role="status">
          <WebIcon name="calendar-x" :size="32" color="#83a397" />
          {{ emptyMessage }}
          <button
            class="link"
            role="button"
            tabindex="0"
            @click="resetEmpty"
            @keydown.enter.space.prevent="resetEmpty"
          >
            {{
              dateLabel
                ? '全部日期'
                : category || openOnly
                  ? '清除筛选'
                  : mode === '近期'
                    ? '发起活动'
                    : '看看近期活动'
            }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { calendarTitle, monthStart } from '@/lib/calendar'
import {
  active,
  attendeeCount,
  canApply,
  cover,
  eventRange,
  events,
  lastEventDay,
  myEvents,
  status,
} from '@/lib/events'
import { categories, type Entry } from '@/lib/model'
import { dayKey, detail, go, member, now, state } from '@/lib/store'
import { priceLabel } from '@/lib/money'
import { isSaved, toggleSaved } from '@/lib/webSaved'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import EventMonth from './EventMonth.vue'
import WebIcon from './WebIcon.vue'
import SmartCover from '../SmartCover.vue'

const props = defineProps<{ initialDay?: number }>()
const filters = ['近期', '我参与的', '往期'] as const
type Mode = (typeof filters)[number]
const mode = ref<Mode>('近期')
const day = ref<number>()
const monthFilter = ref<number>()
const category = ref('')
const openOnly = ref(false)
const today = computed(() => dayKey(now.value))
const month = computed(() => monthFilter.value ?? monthStart(day.value ?? today.value))
const dateLabel = computed(() => {
  if (day.value !== undefined) return calendarTitle(month.value, true) + (day.value - month.value + 1) + '日'
  return monthFilter.value === undefined ? '' : calendarTitle(month.value, true)
})
const mine = (e: Entry) => e.authorId === state.me.id || e.attendees.includes(state.me.id)
const schedule = computed(() =>
  myEvents.value.filter((e) => mine(e) && active(e)).sort((a, b) => a.startsAt! - b.startsAt!),
)
const launch = () => go('/pages/write?kind=event')

function clearDate() {
  day.value = undefined
  monthFilter.value = undefined
}

function changeMode(tab: Mode) {
  mode.value = tab
  openOnly.value = false
  clearDate()
}

function move(firstDay: number) {
  day.value = undefined
  monthFilter.value = firstDay
  if (mode.value !== '我参与的') {
    mode.value = firstDay < monthStart(today.value) ? '往期' : '近期'
    if (mode.value === '往期') openOnly.value = false
  }
}

function selectDay(key: number) {
  monthFilter.value = undefined
  day.value = key
  if (mode.value !== '我参与的') {
    if (key !== today.value) mode.value = key < today.value ? '往期' : '近期'
    if (mode.value === '往期') openOnly.value = false
  }
}

watch(
  () => props.initialDay,
  (key) => {
    changeMode('近期')
    category.value = ''
    if (key !== undefined) selectDay(key)
  },
  { immediate: true },
)

// Both past and upcoming dates are selectable. Choosing a day switches the time range.
const candidates = computed(() =>
  (mode.value === '我参与的' ? myEvents.value : events.value).filter(
    (e) => (!category.value || e.category === category.value) && (!openOnly.value || canApply(e)),
  ),
)
// A date and its activity count must use the same set of items. Past and
// upcoming events can coexist today, so respect the current tab for today.
function matchesDay(e: Entry, key: number) {
  return (
    !e.cancelled &&
    dayKey(e.startsAt!) <= key &&
    key <= lastEventDay(e) &&
    (mode.value === '我参与的' || key !== today.value || (mode.value === '近期' ? active(e) : !active(e)))
  )
}
const marks = computed(() => {
  const days = new Map<number, { count: number; mine: boolean }>()
  for (const e of candidates.value) {
    const last = lastEventDay(e)
    for (let key = dayKey(e.startsAt!); key <= last; key++) {
      if (!matchesDay(e, key)) continue
      const mark = days.get(key) ?? { count: 0, mine: false }
      mark.count++
      mark.mine ||= mine(e)
      days.set(key, mark)
    }
  }
  return days
})
const visible = computed(() => {
  const list = candidates.value
  const selected = day.value
  if (selected !== undefined) {
    return list.filter((e) => matchesDay(e, selected)).sort((a, b) => a.startsAt! - b.startsAt!)
  }
  const start = monthFilter.value
  const end = start === undefined ? Infinity : monthStart(start, 1)
  return list
    .filter((e) => {
      if (start !== undefined && (lastEventDay(e) < start || dayKey(e.startsAt!) >= end)) return false
      return mode.value === '我参与的' || (mode.value === '近期' ? active(e) : !active(e))
    })
    .sort((a, b) => {
      // Pin my next commitments first, then show earlier activities in reverse order.
      if (active(a) !== active(b)) return active(a) ? -1 : 1
      return active(a) ? a.startsAt! - b.startsAt! : b.startsAt! - a.startsAt!
    })
})
const emptyMessage = computed(() => {
  if (category.value || openOnly.value) return '没有符合筛选条件的活动'
  if (mode.value === '我参与的') return '暂无我报名或发起的活动'
  if (day.value !== undefined) return '这一天还没有活动'
  if (monthFilter.value !== undefined) return '这个月暂无符合条件的活动'
  return mode.value === '近期' ? '还没有近期活动' : '暂无往期活动'
})
function resetEmpty() {
  if (dateLabel.value) clearDate()
  else if (category.value || openOnly.value) {
    category.value = ''
    openOnly.value = false
  } else if (mode.value === '近期') launch()
  else changeMode('近期')
}

// RFC 5545 uses UTC instants and folds at 75 UTF-8 octets, including the continuation space.
function exportSchedule() {
  const stamp = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z')
  const escape = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DN Hangzhou//Community//ZH']
  const created = stamp(Date.now())
  for (const item of schedule.value) {
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + escape(item.id) + '@' + location.hostname,
      'DTSTAMP:' + created,
      'DTSTART:' + stamp(item.startsAt!),
      ...(item.program ? ['DTEND:' + stamp(item.program.endsAt)] : []),
      'SUMMARY:' + escape((item.hidden ? '【已下架】' : '') + item.title),
      'LOCATION:' + escape(item.location ?? ''),
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  const encoder = new TextEncoder()
  let content = ''
  for (const line of lines) {
    let length = 0
    for (const char of line) {
      const bytes = encoder.encode(char).length
      if (length + bytes > 75) {
        content += '\r\n '
        length = 1
      }
      content += char
      length += bytes
    }
    content += '\r\n'
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }))
  link.download = '杭州创营-我的日程.ics'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
</script>

<style scoped>
.board {
  color: #192d26;
  font-size: 14px;
}
.heading,
.launch,
.export,
.toolbar,
.filters,
.options,
.available,
.box,
.category,
.range,
.clear,
.event,
.event-actions,
.event-main,
.meta,
.place,
.participants,
.organizer,
.attendance,
.save,
.empty {
  display: flex;
  align-items: center;
}
.heading {
  justify-content: space-between;
  margin-bottom: 22px;
}
.heading h1 {
  font-size: 25px;
  font-weight: 700;
  line-height: 36px;
  margin: 0;
}
.launch {
  height: 40px;
  gap: 6px;
  padding: 0 18px;
  border-radius: 10px;
  background: #126b50;
  color: white;
  font-size: 15px;
  font-weight: 600;
}
.launch:hover {
  background: #0b583f;
}
.layout {
  display: grid;
  grid-template-columns: clamp(280px, 34%, 360px) minmax(0, 1fr);
  align-items: start;
  gap: 20px;
}
.export {
  justify-content: center;
  gap: 6px;
  margin: 17px 5px 1px;
  height: 38px;
  border-radius: 10px;
  color: #126b50;
  background: #f0f7f3;
  font-size: 13px;
  font-weight: 550;
}
.export:hover {
  background: #e6f2eb;
}
.agenda-list {
  border: 1px solid #e5eae7;
  border-radius: 16px;
  background: white;
  container-type: inline-size;
}
.toolbar {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 0 20px;
  border-bottom: 1px solid #edf1ef;
}
.filters {
  gap: 22px;
}
.filter {
  position: relative;
  height: 62px;
  line-height: 62px;
  color: #64756d;
  font-size: 15px;
  border-radius: 0;
}
.filter.current {
  font-weight: 650;
}
.filter.current::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  border-radius: 2px;
  background: #126b50;
}
.options {
  gap: 16px;
  color: #52695f;
  font-size: 13px;
}
.available {
  gap: 6px;
  height: 32px;
}
.box {
  width: 13px;
  height: 13px;
  justify-content: center;
  border: 1px solid #bfccc6;
  border-radius: 4px;
  color: white;
}
.available[aria-pressed='true'] .box {
  border-color: #126b50;
  background: #126b50;
}
.category {
  position: relative;
}
.category select {
  appearance: none;
  cursor: pointer;
  padding: 0 28px 0 10px;
  height: 32px;
  border: 1px solid #e0e7e3;
  border-radius: 8px;
  font: inherit;
  color: inherit;
  background: white;
}
.category select:hover {
  border-color: #99b8a9;
}
.category .web-icon {
  position: absolute;
  pointer-events: none;
  right: 8px;
}
.range {
  margin: 14px 16px 0;
  padding: 6px 12px;
  background: #edf6f1;
  color: #126b50;
  border-radius: 9px;
  font-size: 13px;
  gap: 6px;
}
.clear {
  margin-left: auto;
  gap: 4px;
  height: 28px;
}
.event {
  margin: 0 10px;
}
.event + .event {
  border-top: 1px solid #edf1ef;
}
.event-main {
  flex: 1;
  min-width: 0;
  gap: 18px;
  padding: 20px 12px;
  border-radius: 12px;
  transition: background-color 0.15s;
}
.event-main:hover {
  background: #f8faf9;
}
.photo {
  position: relative;
  overflow: hidden;
  width: 26%;
  max-width: 166px;
  height: 114px;
  flex: none;
  border-radius: 12px;
  background: #edf2ef;
}
.template-label {
  position: absolute;
  bottom: 8px;
  left: 8px;
  max-width: calc(100% - 16px);
  padding: 3px 8px;
  color: #fff;
  background: rgba(13, 49, 37, 0.8);
  border-radius: 6px;
  font-size: 12px;
}
.description {
  min-width: 0;
  flex: 1;
}
.meta {
  gap: 4px 10px;
  flex-wrap: wrap;
  color: #126b50;
  font-size: 13px;
  font-weight: 600;
}
.state {
  flex: none;
  font-size: 12px;
  padding: 2px 8px;
  color: #62756c;
  background: #f0f3f2;
  border-radius: 6px;
}
.state[data-status='报名中'],
.state[data-status='可申请'],
.state[data-status='进行中'] {
  color: #126b50;
  background: #edf7f0;
}
.state[data-status='已报名'],
.state[data-status='待确认'],
.state[data-status='可候补'] {
  background: #fcf2df;
  color: #946228;
}
.state[data-status='已取消'] {
  color: #9e5043;
  background: #fff0ec;
}
.event .section-title {
  font-size: 18px;
  line-height: 26px;
  margin: 6px 0 8px;
  font-weight: 650;
}
.place,
.participants {
  color: #687b71;
  gap: 6px;
  font-size: 13px;
}
.participants {
  margin-top: 5px;
  flex-wrap: wrap;
  white-space: nowrap;
}
.organizer {
  gap: 4px;
  max-width: 100%;
}
.attendance {
  gap: 6px;
}
.event-price {
  font-weight: 600;
  color: #9b4d16;
  margin-right: 4px;
}
.sep {
  width: 1px;
  height: 12px;
  flex: none;
  margin: 0 5px;
  background: #dee5e1;
}
.event-actions {
  flex-direction: column;
  gap: 8px;
  padding-right: 6px;
}
.save {
  width: 34px;
  height: 34px;
  justify-content: center;
  border-radius: 50%;
  color: #73857c;
}
.save:hover {
  background: #eaf4ee;
}
.event-main:hover .section-title,
.save:hover,
.save[aria-pressed='true'],
.filter.current,
.filter:hover,
.available:hover,
.available[aria-pressed='true'],
.link {
  color: #126b50;
}
.empty {
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  padding: 80px 14px;
  font-size: 14px;
}
.link {
  font-weight: 600;
}
.link:hover,
.clear:hover {
  text-decoration: underline;
}
@container (max-width: 500px) {
  .toolbar {
    padding: 0 14px;
    gap: 6px;
  }
  .options,
  .filters {
    gap: 10px;
  }
  .filter {
    font-size: 14px;
  }
  .event-main {
    gap: 12px;
    padding: 16px 5px;
  }
  .photo {
    height: 106px;
  }
  .event .section-title {
    font-size: 16px;
  }
  .event-actions {
    padding-right: 0;
  }
}
</style>
