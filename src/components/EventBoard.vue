<template>
  <view class="page board">
    <view class="between heading">
      <view class="title">社区活动</view>
      <button class="primary launch" @tap="go('/pages/write?kind=event')">
        <DnIcon name="plus" color="white" :size="32" />
        发起活动
      </button>
    </view>
    <view class="panel calendar"><Schedule :selected="day" @select="selectDay" /></view>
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
    <view class="event panel tap" v-for="item in visible" :key="item.id" @tap="detail(item.id)">
      <image class="photo" :src="thumbnail(item)" mode="aspectFill" />
      <view class="description">
        <view class="between meta">
          <text>{{ eventTime(item.startsAt!) }}</text>
          <text :class="{ muted: !active(item) }">{{ status(item) }}</text>
        </view>
        <view class="section-title cut">{{ item.title }}</view>
        <view class="row place">
          <DnIcon name="map-pin" color="muted" :size="26" />
          <text class="cut">{{ item.location }}</text>
        </view>
        <view class="row participants">
          <text class="cut">{{ member(item.authorId).name }} 发起</text>
          <text>·</text>
          <text>{{ item.attendees.length }}/{{ item.capacity }} 人</text>
        </view>
      </view>
    </view>
    <view v-if="!visible.length" class="panel empty">
      <view>
        {{
          day !== undefined
            ? '这一天还没有活动'
            : mode === 1
              ? '暂时没有报名或发起的活动'
              : mode === 2
                ? '暂无往期活动'
                : '还没有近期活动'
        }}
      </view>
      <button class="link" @tap="day !== undefined ? changeMode(0) : go('/pages/write?kind=event')">
        {{ day !== undefined ? '查看近期活动' : '发起一场活动' }}
      </button>
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import { eventTime, member, state, dayKey, detail, go, now } from '@/lib/store'
import { active, events, upcoming, cover, status } from '@/lib/events'
import DnIcon from './Icon.vue'
import Schedule from './Schedule.vue'
const props = defineProps<{ initialDay?: number }>()
const filters = ['近期', '我参与的', '往期']
function thumbnail(item: Parameters<typeof cover>[0]) {
  const url = cover(item)
  return url.startsWith('/static/art/') ? url.replace('.png', '-thumb.png') : url
}
const day = ref(props.initialDay)
const mode = ref(0)
function changeMode(i: number) {
  mode.value = i
  day.value = undefined
}
function selectDay(key?: number) {
  day.value = key
  mode.value = key !== undefined && key < dayKey(now.value) ? 2 : 0
}
const visible = computed(() => {
  if (day.value !== undefined)
    return events.value
      .filter((e) => dayKey(e.startsAt!) === day.value && !e.cancelled)
      .sort((a, b) => a.startsAt! - b.startsAt!)
  if (mode.value === 1)
    return events.value
      .filter((e) => e.attendees.includes(state.me.id) || e.authorId === state.me.id)
      .sort((a, b) => b.startsAt! - a.startsAt!)
  if (mode.value === 2)
    return events.value.filter((e) => !active(e)).sort((a, b) => b.startsAt! - a.startsAt!)
  return upcoming.value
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
  padding: 28rpx;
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
  width: 180rpx;
  height: 180rpx;
  border-radius: 18rpx;
  flex-shrink: 0;
}
.description {
  min-width: 0;
  flex: 1;
}
.meta {
  color: #19764f;
  font-size: 23rpx;
  font-weight: 600;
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
  gap: 12rpx;
  margin-top: 6rpx;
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
