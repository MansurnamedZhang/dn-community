<template>
  <view class="page board">
    <view class="between heading">
      <view class="title">社区活动</view>
      <button class="primary launch" @tap="go('/pages/write?kind=event')">
        <DnIcon name="plus" color="white" :size="32" />
        发起活动
      </button>
    </view>
    <view class="panel calendar">
      <Schedule :selected="day" :personal="mode === 1" @select="selectDay" @month-change="showMonth" />
    </view>
    <view class="row filters">
      <view
        v-for="(tab, i) in filters"
        :key="tab"
        class="filter tap"
        :class="{ current: mode === i }"
        @tap="changeMode(i)"
      >
        {{ tab }}
      </view>
    </view>
    <view class="event panel tap" v-for="(item, i) in visible" :key="item.id" @tap="detail(item.id)">
      <view class="photo">
        <SmartCover :src="cover(item)" :eager="i < 3" />
        <text v-if="item.program && item.program.template !== '自由活动'" class="template-label cut">
          {{ item.program.template }}
        </text>
        <view v-if="!item.cancelled && !item.hidden" class="event-share">
          <ShareTrigger :item="item" icon-only tone="white" />
        </view>
      </view>
      <view class="description">
        <view class="between meta">
          <text>{{ eventRange(item) }}</text>
          <text class="state" :class="{ muted: !active(item) }">{{ status(item) }}</text>
        </view>
        <view class="section-title cut">{{ item.title }}</view>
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
    <view v-if="!visible.length" class="panel empty">
      <view>
        {{
          day !== undefined
            ? mode === 1
              ? '这一天没有我参与的活动'
              : '这一天还没有活动'
            : mode === 1
              ? '暂时没有报名或发起的活动'
              : mode === 2
                ? '暂无往期活动'
                : '还没有近期活动'
        }}
      </view>
      <button class="link" @tap="day !== undefined ? changeMode(mode) : go('/pages/write?kind=event')">
        {{ day !== undefined ? '全部日期' : '发起一场活动' }}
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
  events,
  eventRange,
  lastEventDay,
  myEvents,
  upcoming,
  cover,
  status,
} from '@/lib/events'
import { monthStart } from '@/lib/calendar'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from './Icon.vue'
import Schedule from './Schedule.vue'
import SmartCover from './SmartCover.vue'
const props = defineProps<{ initialDay?: number }>()
const filters = ['近期', '我参与的', '往期']
const day = ref(props.initialDay)
const month = ref<number>()
const mode = ref(0)
function showMonth(firstDay?: number) {
  month.value = firstDay
  if (firstDay === undefined || mode.value === 1 || day.value !== undefined) return
  const thisMonth = monthStart(dayKey(now.value))
  if (firstDay !== thisMonth) mode.value = firstDay < thisMonth ? 2 : 0
}
function changeMode(i: number) {
  mode.value = i
  day.value = undefined
}
function selectDay(key?: number) {
  day.value = key
  if (mode.value !== 1 && key !== undefined) mode.value = key < dayKey(now.value) ? 2 : 0
}
const visible = computed(() => {
  const scope = mode.value === 1 ? myEvents.value : events.value
  const selected = day.value
  if (selected !== undefined)
    return scope
      .filter((e) => !e.cancelled && dayKey(e.startsAt!) <= selected && lastEventDay(e) >= selected)
      .sort((a, b) => a.startsAt! - b.startsAt!)
  const list =
    mode.value === 0
      ? upcoming.value
      : scope.filter((e) => mode.value === 1 || !active(e)).sort((a, b) => b.startsAt! - a.startsAt!)
  const start = month.value
  if (start === undefined) return list
  const end = monthStart(start, 1)
  return list.filter((e) => lastEventDay(e) >= start && dayKey(e.startsAt!) < end)
})
</script>
<style scoped>
.heading {
  margin-bottom: 28rpx;
}
.launch {
  min-height: 68rpx;
  font-size: 26rpx;
  padding: 0 24rpx;
  gap: 6rpx;
}
.calendar {
  padding: 20rpx 28rpx 0;
}
.filters {
  gap: 38rpx;
  padding: 32rpx 8rpx 24rpx;
}
.filter {
  color: #78837d;
  font-size: 29rpx;
}
.current {
  color: #176c48;
  font-weight: 700;
}
.event {
  display: flex;
  align-items: center;
  gap: 24rpx;
  margin-bottom: 20rpx;
  padding: 24rpx;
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
.section-title {
  margin: 10rpx 0;
  font-size: 30rpx;
}
.place,
.participants {
  color: #758278;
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
@media screen and (min-width: 700px) {
  .photo {
    width: 170px;
    height: 112px;
  }
}
</style>
