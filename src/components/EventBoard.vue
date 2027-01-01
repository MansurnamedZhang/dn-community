<template>
  <view class="page board">
    <view class="between heading">
      <view class="title" role="heading" aria-level="1">活动</view>
      <button
        class="primary launch"
        role="button"
        tabindex="0"
        @tap="go('/pages/write?kind=event')"
        @keydown.enter.space.prevent="go('/pages/write?kind=event')"
      >
        <DnIcon name="plus" color="white" :size="32" />
        发起活动
      </button>
    </view>
    <view class="panel calendar">
      <Schedule ref="schedule" :selected="day" :mode="mode" @select="selectDay" @month-change="showMonth" />
    </view>
    <view class="row filters" role="group" aria-label="活动筛选">
      <view
        v-for="tab in filters"
        :key="tab"
        class="filter tap"
        :class="{ current: mode === tab }"
        role="button"
        tabindex="0"
        :aria-pressed="mode === tab"
        @tap="changeMode(tab)"
        @keydown.enter.space.prevent="changeMode(tab)"
      >
        {{ tab }}
      </view>
    </view>
    <view class="event panel" v-for="(item, i) in visible" :key="item.id">
      <view
        class="event-main tap"
        role="button"
        tabindex="0"
        :aria-label="
          '查看活动详情，' +
          item.title +
          '，' +
          eventRange(item) +
          '，' +
          status(item) +
          (item.feeFen ? '，' + priceLabel(item.feeFen) + '每人' : '')
        "
        @tap="detail(item.id)"
        @keydown.enter.space.prevent="detail(item.id)"
      >
        <view class="photo">
          <SmartCover :src="cover(item)" size="auto" :eager="i < 3" :priority="i === 0 ? 'high' : 'normal'" />
          <text v-if="item.program && item.program.template !== '自由活动'" class="template-label cut">
            {{ item.program.template }}
          </text>
        </view>
        <view class="description">
          <view class="between meta">
            <view class="row when">
              <!-- #ifdef H5 -->
              <WebIcon name="calendar-days" :size="15" />
              <!-- #endif -->
              <text>{{ eventRange(item) }}</text>
            </view>
            <text class="state" :class="{ muted: !active(item) }">{{ status(item) }}</text>
          </view>
          <view class="between headline">
            <view class="section-title cut">{{ item.title }}</view>
            <!-- #ifdef H5 -->
            <view v-if="item.attendees.length" class="row faces" aria-hidden="true">
              <Avatar v-for="id in item.attendees.slice(0, 3)" :key="id" :user="member(id)" :size="54" />
              <text v-if="attendeeCount(item) > 3" class="extra">+{{ attendeeCount(item) - 3 }}</text>
            </view>
            <!-- #endif -->
          </view>
          <view class="row place">
            <DnIcon name="map-pin" color="muted" :size="26" />
            <text class="cut">{{ item.location }}</text>
          </view>
          <view class="row participants">
            <text v-if="item.feeFen" class="event-price">{{ priceLabel(item.feeFen) }}/人</text>
            <view class="row organizer">
              <view class="cut"><MemberName :user="member(item.authorId)" /></view>
              <text>发起</text>
            </view>
            <text>· {{ attendeeCount(item) }}/{{ item.capacity }} 人</text>
          </view>
        </view>
      </view>
      <view v-if="!item.cancelled && !item.hidden" class="event-share">
        <ShareTrigger :item="item" icon-only tone="white" />
      </view>
    </view>
    <view v-if="!visible.length" class="panel empty">
      <view role="status">{{ emptyMessage }}</view>
      <view v-if="nextMonthHint" class="hint">{{ nextMonthHint }}</view>
      <button
        v-if="day !== undefined"
        class="link"
        role="button"
        tabindex="0"
        @tap="changeMode(mode)"
        @keydown.enter.space.prevent="changeMode(mode)"
      >
        全部日期
      </button>
      <button
        v-else-if="month !== undefined"
        class="link"
        role="button"
        tabindex="0"
        @tap="showAllDates"
        @keydown.enter.space.prevent="showAllDates"
      >
        {{ mode === '我参与的' ? '查看我参与的全部活动' : '查看全部' + mode + '活动' }}
      </button>
      <button
        v-else
        class="link"
        role="button"
        tabindex="0"
        @tap="go('/pages/write?kind=event')"
        @keydown.enter.space.prevent="go('/pages/write?kind=event')"
      >
        发起一场活动
      </button>
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import { member, dayKey, detail, go, now } from '@/lib/store'
import { priceLabel } from '@/lib/money'
import {
  active,
  attendeeCount,
  eventFilters as filters,
  type EventFilter,
  events,
  eventRange,
  lastEventDay,
  matchesEventDay,
  myEvents,
  upcoming,
  cover,
  status,
} from '@/lib/events'
import { calendarTitle, monthStart } from '@/lib/calendar'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from './Icon.vue'
import Schedule from './Schedule.vue'
import SmartCover from './SmartCover.vue'
// #ifdef H5
import Avatar from './Avatar.vue'
import WebIcon from './web/WebIcon.vue'
// #endif
const props = defineProps<{ initialDay?: number }>()
const schedule = ref<{ collapse: () => void }>()
const day = ref(props.initialDay)
const month = ref<number>()
const mode = ref<EventFilter>(day.value !== undefined && day.value < dayKey(now.value) ? '往期' : '近期')
function showAllDates() {
  schedule.value?.collapse()
}
function showMonth(firstDay?: number) {
  month.value = firstDay
  if (firstDay === undefined || mode.value === '我参与的' || day.value !== undefined) return
  const thisMonth = monthStart(dayKey(now.value))
  if (firstDay !== thisMonth) mode.value = firstDay < thisMonth ? '往期' : '近期'
}
function changeMode(tab: EventFilter) {
  mode.value = tab
  day.value = undefined
}
function selectDay(key?: number) {
  day.value = key
  const today = dayKey(now.value)
  if (mode.value !== '我参与的' && key !== undefined && key !== today)
    mode.value = key < today ? '往期' : '近期'
}
const visible = computed(() => {
  const scope = mode.value === '我参与的' ? myEvents.value : events.value
  const selected = day.value
  if (selected !== undefined)
    return scope
      .filter((e) => matchesEventDay(e, selected, mode.value))
      .sort((a, b) => a.startsAt! - b.startsAt!)
  const list =
    mode.value === '近期'
      ? upcoming.value
      : scope.filter((e) => mode.value === '我参与的' || !active(e)).sort((a, b) => b.startsAt! - a.startsAt!)
  const start = month.value
  if (start === undefined) return list
  const end = monthStart(start, 1)
  return list.filter((e) => lastEventDay(e) >= start && dayKey(e.startsAt!) < end)
})
const emptyMessage = computed(() => {
  if (day.value !== undefined) {
    if (mode.value === '我参与的') return '这一天没有我参与的活动'
    if (day.value === dayKey(now.value))
      return mode.value === '近期' ? '今天暂无进行中或即将开始的活动' : '今天暂无往期活动'
    return '这一天还没有活动'
  }
  const period = month.value === undefined ? '' : calendarTitle(month.value, true) + ' '
  if (mode.value === '我参与的') return period + '暂无我报名或发起的活动'
  return period + '暂无' + mode.value + '活动'
})
const nextMonthHint = computed(() => {
  if (mode.value !== '近期' || day.value !== undefined || month.value === undefined) return ''
  const first = upcoming.value[0]?.startsAt
  if (first === undefined || dayKey(first) < monthStart(month.value, 1)) return ''
  return '下一场在 ' + calendarTitle(dayKey(first), true)
})
</script>
<style scoped>
.heading {
  margin-bottom: 28rpx;
}
.launch {
  min-height: 40px;
  font-size: 26rpx;
  padding: 0 24rpx;
  gap: 6rpx;
}
.calendar {
  padding: 20rpx 28rpx 0;
}
.filters {
  gap: 10rpx;
  padding: 20rpx 0;
}
.filter {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 24rpx;
  border-radius: 40rpx;
  color: #53695d;
  font-size: 29rpx;
}
.current {
  background: #e2f2e8;
  color: #105f42;
  font-weight: 700;
}
.event {
  position: relative;
  margin-bottom: 20rpx;
  padding: 24rpx;
}
.event-main {
  display: flex;
  align-items: center;
  gap: 24rpx;
}
.photo {
  position: relative;
  overflow: hidden;
  width: 180rpx;
  height: 180rpx;
  border-radius: 18rpx;
  flex-shrink: 0;
}
.event-share {
  position: absolute;
  top: 8rpx;
  right: 8rpx;
  background: rgba(10, 38, 29, 0.62);
  border-radius: 50%;
}
.template-label {
  position: absolute;
  left: 8rpx;
  bottom: 8rpx;
  max-width: calc(100% - 16rpx);
  color: #fff;
  background: rgba(13, 49, 37, 0.8);
  font-size: 21rpx;
  padding: 3rpx 10rpx;
  border-radius: 8rpx;
}
.description {
  min-width: 0;
  flex: 1;
}
.meta {
  flex-wrap: wrap;
  gap: 4rpx 10rpx;
  color: #19764f;
  font-size: 23rpx;
  font-weight: 600;
}
.state {
  flex: none;
}
.state.muted {
  color: #5b7064;
}
.section-title {
  margin: 10rpx 0;
  font-size: 30rpx;
}
.place,
.participants {
  color: #586e62;
  font-size: 24rpx;
  gap: 6rpx;
}
.participants {
  gap: 6rpx 12rpx;
  flex-wrap: wrap;
  margin-top: 6rpx;
  white-space: nowrap;
}
.organizer {
  max-width: 100%;
  min-width: 0;
  gap: 6rpx;
}
.event-price {
  font-weight: 600;
  color: #9b4d16;
}
.link {
  margin: 20rpx auto 0;
  color: #167450;
  font-weight: 600;
}
@media screen and (max-width: 374px) {
  .launch,
  .filter,
  .section-title {
    font-size: 14px;
  }
  .meta,
  .place,
  .participants {
    font-size: 12px;
  }
  .template-label {
    font-size: 11px;
  }
}
@media screen and (min-width: 700px) {
  .photo {
    width: 170px;
    height: 112px;
  }
}
/* #ifdef H5 */
.dn-mobile .board {
  max-width: 700px;
  padding: 14px var(--mobile-gutter, 14px) 0;
  font-size: 14px;
}
.dn-mobile .heading {
  margin-bottom: 12px;
}
.dn-mobile .heading .title {
  color: #192d26;
  font-size: 23px;
  line-height: 1.4;
}
.dn-mobile .launch {
  min-height: 44px;
  padding: 0 15px;
  gap: 6px;
  border-radius: 10px;
  font-size: 14px;
  background: #126b50;
}
.dn-mobile .launch :deep(.glyph) {
  width: 17px !important;
  height: 17px !important;
}
.dn-mobile .board .panel {
  border-radius: 16px;
  border: 1px solid #e5eae7;
  box-shadow: 0 2px 5px #17322706;
}
.dn-mobile .calendar {
  padding: 12px 8px 2px;
}
.dn-mobile .filters {
  gap: 18px;
  padding: 2px 4px 6px;
}
.dn-mobile .filter {
  position: relative;
  padding: 0;
  border-radius: 0;
  min-height: 46px;
  min-width: 44px;
  font-size: 15px;
  color: #54695e;
}
.dn-mobile .filter.current {
  color: #126b50;
  background: none;
  font-weight: 650;
}
.dn-mobile .current::after {
  content: '';
  position: absolute;
  bottom: 3px;
  width: 28px;
  height: 3px;
  border-radius: 3px;
  background: #157654;
}
.dn-mobile .event {
  padding: 0;
  margin-bottom: 14px;
}
.dn-mobile .event-main {
  display: block;
  border-radius: 16px;
}
.dn-mobile .photo {
  width: 100%;
  height: auto;
  aspect-ratio: 2.08;
  max-height: 270px;
  border-radius: 15px 15px 0 0;
  background: #edf2ef;
}
.dn-mobile .event-share {
  top: 10px;
  right: 10px;
  background: #0a261d99;
}
.dn-mobile .event-share :deep(.share-trigger) {
  width: 44px;
  height: 44px;
}
.dn-mobile .event-share :deep(.glyph) {
  width: 18px !important;
  height: 18px !important;
}
.dn-mobile .template-label {
  left: 10px;
  bottom: 10px;
  font-size: 12px;
  border-radius: 6px;
  padding: 3px 8px;
}
.dn-mobile .description {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 11px 14px 14px;
}
.headline {
  order: -1;
  gap: 9px;
}
.dn-mobile .section-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
  overflow-wrap: anywhere;
  margin: 0;
  font-size: 18px;
  font-weight: 680;
  line-height: 1.5;
  color: #172b24;
}
.faces {
  flex: none;
  padding-left: 6px;
}
.faces :deep(.picture),
.extra {
  width: 30px !important;
  height: 30px !important;
  border: 2px solid #fff;
  margin-left: -6px;
  border-radius: 50%;
}
.extra {
  min-width: max-content;
  padding: 0 4px;
  text-align: center;
  color: #255c47;
  background: #e7f1e9;
  font-size: 11px;
  font-weight: 600;
  line-height: 26px;
}
.dn-mobile .meta,
.dn-mobile .place,
.dn-mobile .participants {
  gap: 5px;
  font-size: 13px;
  color: #52695f;
  font-weight: 400;
}
.when {
  gap: 6px;
}
.dn-mobile .state {
  font-weight: 600;
  color: #126b50;
}
.dn-mobile .state.muted {
  color: #687871;
}
.dn-mobile .place :deep(.glyph) {
  width: 15px !important;
  height: 15px !important;
}
.dn-mobile .participants {
  margin-top: 1px;
  gap: 5px 8px;
  font-size: 12px;
}
.dn-mobile .event-price {
  font-size: 14px;
}
.dn-mobile .organizer {
  gap: 4px;
}
.dn-mobile .empty {
  font-size: 14px;
  padding: 30px 12px;
}
.dn-mobile .hint {
  font-size: 13px;
}
.dn-mobile .link {
  min-height: 44px;
  margin-top: 8px;
  color: #126b50;
}
/* #endif */
</style>
