<template>
  <view v-if="active" class="layout">
    <view class="main-stream">
      <view v-if="featured.length" class="feature">
        <swiper class="slides" :current="slide" :circular="featured.length > 1" @change="onSlide">
          <swiper-item v-for="(activity, i) in featured" :key="activity.id">
            <view
              class="poster"
              role="button"
              :tabindex="i === slide ? 0 : -1"
              :aria-hidden="i !== slide"
              @tap="detail(activity.id)"
              @keydown.enter.space.prevent="detail(activity.id)"
            >
              <view class="scene">
                <SmartCover
                  :src="cover(activity)"
                  size="preview"
                  eager
                  :priority="i === slide ? 'high' : 'low'"
                />
              </view>
              <view class="veil" />
              <view class="intro">
                <view class="row eyebrow">
                  <view class="dot" />
                  近期活动
                  <text v-if="activity.feeFen">· {{ priceLabel(activity.feeFen) }}/人</text>
                </view>
                <view class="event-title">{{ activity.title }}</view>
                <view class="row time">
                  <DnIcon name="calendar-days" color="white" :size="26" />
                  <text class="cut">{{ eventRange(activity) }}</text>
                </view>
                <view class="row time">
                  <DnIcon name="map-pin" color="white" :size="26" />
                  <text class="cut">{{ activity.location }}</text>
                </view>
                <view class="row cta">
                  {{ status(activity) === '报名中' ? '查看活动' : status(activity) }}
                  <DnIcon name="arrow-right" :size="28" />
                </view>
              </view>
            </view>
          </swiper-item>
        </swiper>
        <view v-if="featured[slide]" class="feature-share">
          <ShareTrigger :item="featured[slide]" tone="white" />
        </view>
        <view v-if="featured.length > 1" class="row dots">
          <view
            v-for="(activity, index) in featured"
            :key="activity.id"
            class="touch"
            role="button"
            tabindex="0"
            :aria-label="'第' + (index + 1) + '场活动，' + activity.title"
            :aria-pressed="index === slide"
            @keydown.enter.space.prevent="slide = index"
            @tap="slide = index"
          >
            <view class="indicator" :class="{ long: index === slide }" />
          </view>
        </view>
      </view>
      <view v-else class="panel between no-event">
        <!-- #ifdef H5 -->
        <image
          class="event-mascot"
          mode="aspectFit"
          aria-hidden="true"
          :src="'/room/static/stickers/a01.png'"
        />
        <!-- #endif -->
        <text class="section-title">下一场活动等你发起</text>
        <button
          class="primary"
          role="button"
          tabindex="0"
          @keydown.enter.space.prevent="go('/pages/write?kind=event')"
          @tap="go('/pages/write?kind=event')"
        >
          发起活动
        </button>
      </view>
      <view
        v-if="state.announcement"
        class="notice row tap"
        role="button"
        tabindex="0"
        @keydown.enter.space.prevent="announcement"
        @tap="announcement"
      >
        <DnIcon name="megaphone" :size="32" color="green" />
        <text class="notice-text cut">{{ state.announcement }}</text>
        <DnIcon name="chevron-right" :size="26" color="green" />
      </view>
      <!-- #ifdef H5 -->
      <slot />
      <!-- #endif -->
      <view class="between feed-heading">
        <view class="row modes" role="group" aria-label="社区内容">
          <view
            v-for="(m, i) in modes"
            :key="m"
            class="mode tap"
            :class="{ active: i === mode }"
            role="button"
            tabindex="0"
            :aria-pressed="i === mode"
            @tap="mode = i"
            @keydown.enter.prevent="mode = i"
            @keydown.space.prevent="mode = i"
          >
            {{ m }}
          </view>
        </view>
        <view
          class="row tap quick"
          role="button"
          tabindex="0"
          @keydown.enter.prevent="chooseWrite"
          @keydown.space.prevent="chooseWrite"
          @tap="chooseWrite"
        >
          <DnIcon name="plus" color="green" :size="30" />
          {{ mode === 2 ? '发布' : mode === 1 ? '发动态' : '发话题' }}
        </view>
      </view>
      <scroll-view scroll-x class="topics" :show-scrollbar="false">
        <view class="row chips">
          <view
            class="chip tap"
            v-for="cat in allCategories"
            :key="cat"
            :class="{ current: category === cat }"
            role="button"
            tabindex="0"
            :aria-pressed="category === cat"
            @tap="category = cat"
            @keydown.enter.prevent="category = cat"
            @keydown.space.prevent="category = cat"
          >
            {{ cat }}
          </view>
        </view>
      </scroll-view>
      <view class="stream">
        <PostFeedTools
          :filters="filters"
          :empty="empty"
          @type="selectType"
          @status="topicStatus = $event"
          @relation="relation = $event"
          @order="order = $event"
          @switch="mode = $event"
          @fold="collapsed = !collapsed"
          @reading="setReading"
          @refresh="showNew"
          @clear="clearFilters"
          @write="chooseWrite"
        />
        <StreamItem
          v-for="post in visible"
          :key="post.id"
          :item="post"
          :count="replies.get(post.id)?.count || 0"
          @filter="setFilter"
        />
        <button
          v-if="posts.length > visible.length"
          class="more"
          role="button"
          tabindex="0"
          @tap="loadMore"
          @keydown.enter.prevent="loadMore"
          @keydown.space.prevent="loadMore"
        >
          查看更多
        </button>
      </view>
    </view>
    <view class="side">
      <view class="panel agenda">
        <Schedule compact @select="openDay" />
        <view v-for="activity in featured" :key="activity.id" class="plan tap" @tap="detail(activity.id)">
          <view class="row info">
            <text>{{ eventRange(activity) }}</text>
            <text class="capacity">{{ attendeeCount(activity) }} / {{ activity.capacity }} 人</text>
          </view>
          <view class="cut plan-title">{{ activity.title }}</view>
          <view class="row location">
            <DnIcon name="map-pin" color="muted" :size="26" />
            <text class="cut">{{ activity.location }}</text>
            <text v-if="activity.feeFen" class="plan-fee">{{ priceLabel(activity.feeFen) }}/人</text>
          </view>
        </view>
        <button class="secondary start" @tap="go('/pages/write?kind=event')">
          <DnIcon name="plus" :size="32" color="green" />
          发起活动
        </button>
      </view>
      <view class="panel hot" v-if="ranked.length">
        <view class="section-title">大家在聊</view>
        <view v-for="(item, i) in ranked" :key="item.id" class="row rank tap" @tap="detail(item.id)">
          <text class="rank-number">{{ i + 1 }}</text>
          <text class="rank-title">{{ item.title }}</text>
        </view>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ShareTrigger from '@/components/ShareTrigger.vue'
import DnIcon from './Icon.vue'
import Schedule from './Schedule.vue'
import SmartCover from './SmartCover.vue'
import StreamItem from './StreamItem.vue'
import PostFeedTools from './PostFeedTools.vue'
import { useTopicFeed } from './useTopicFeed'
import { categories } from '@/lib/model'
import { eventTime, detail, go, state } from '@/lib/store'
import { priceLabel } from '@/lib/money'
import { attendeeCount, cover, eventRange, status, upcoming } from '@/lib/events'
// #ifdef H5
// #endif
// 在栏目之间保留筛选和分页。离开时卸载列表，让图片和视频释放资源。
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const emit = defineEmits<{ events: [day?: number] }>()
const modes = ['社区话题', '新鲜动态', '我参与的']
const mode = ref(0)
const slide = ref(0)
watch(
  () => props.active,
  (active) => {
    if (!active) slide.value = 0
  },
)
const category = ref('全部')
const {
  posts,
  visible,
  loadMore,
  setReading,
  showNew,
  filters,
  empty,
  order,
  relation,
  collapsed,
  status: topicStatus,
  selectType,
  writePath,
  chooseWrite,
  reset,
  replies,
  popularity,
} = useTopicFeed(state, mode, () => (category.value === '全部' ? '' : category.value), go)
defineExpose({ writePath, chooseWrite })
function clearFilters() {
  reset()
  category.value = '全部'
}
const allCategories = ['全部', ...categories]
const featured = computed(() => upcoming.value.slice(0, 3))
watch(
  () => featured.value.length,
  (n) => {
    if (slide.value >= n) slide.value = 0
  },
)
function onSlide(e: { detail: { current: number } }) {
  slide.value = e.detail.current
}
function openDay(day?: number) {
  emit('events', day)
}
function setFilter(name: string) {
  category.value = category.value === name ? '全部' : name
}
function announcement() {
  uni.showModal({
    title: '社区公告',
    content: state.announcement,
    showCancel: false,
    confirmText: '知道了',
    confirmColor: '#167450',
  })
}
const ranked = computed(() => {
  return state.entries
    .filter((e) => e.kind === 'topic')
    .map((e) => ({ id: e.id, title: e.title, score: popularity(e) }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
})
</script>
<style scoped>
.layout {
  max-width: 1112px;
  margin: 0 auto;
  padding: 26rpx 30rpx;
}
.main-stream {
  min-width: 0;
}
.feature,
.slides {
  height: max(211px, 401rpx);
}
.feature {
  position: relative;
  background: #194a39;
  border-radius: 34rpx;
  box-shadow: 0 5px 16px rgba(21, 74, 55, 0.1);
  overflow: hidden;
  transform: translateZ(0);
}
.poster,
.scene,
.veil {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.poster {
  cursor: pointer;
}
.scene {
  object-position: 75% center;
}
.veil {
  background: linear-gradient(
    90deg,
    rgba(8, 46, 35, 0.96),
    rgba(8, 48, 37, 0.78) 37%,
    rgba(8, 48, 37, 0.33) 72%,
    rgba(8, 48, 37, 0.05)
  );
}
.intro {
  position: relative;
  z-index: 1;
  color: white;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  height: 100%;
  padding: 20rpx 0 20rpx 36rpx;
  width: 74%;
}
.eyebrow {
  color: #d9f9ad;
  font-size: max(12px, 22rpx);
  font-weight: 600;
  letter-spacing: 0.4px;
  gap: 10rpx;
}
.dot {
  width: 11rpx;
  height: 11rpx;
  border-radius: 50%;
  background: #d4f59a;
}
.event-title {
  font-size: clamp(19px, 39rpx, 28px);
  line-height: 1.32;
  font-weight: 750;
  margin: 12rpx 0;
  max-width: 100%;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  text-shadow: 0 1px 4px #082e2359;
}
.time {
  max-width: 100%;
  font-size: max(13px, 24rpx);
  gap: 11rpx;
  margin-top: 3rpx;
  color: #f4f6ed;
}
.cta {
  display: inline-flex;
  margin-top: 18rpx;
  padding: 10rpx 22rpx;
  border-radius: 30rpx;
  background: #d7f6a3;
  color: #153629;
  font-size: max(13px, 24rpx);
  font-weight: 650;
  gap: 12rpx;
}
.feature-share {
  position: absolute;
  top: 20rpx;
  right: 20rpx;
  z-index: 2;
  padding: 0 8rpx;
  border-radius: 40rpx;
  background: rgba(10, 38, 29, 0.62);
}
.dots {
  position: absolute;
  bottom: 12rpx;
  right: 20rpx;
  z-index: 3;
}
.touch {
  padding: 20rpx 6rpx;
  cursor: pointer;
}
.indicator {
  height: 9rpx;
  width: 9rpx;
  background: rgba(255, 255, 255, 0.48);
  border-radius: 8rpx;
}
.long {
  width: 30rpx;
  background: white;
}
.notice {
  margin-top: 18rpx;
  background: #e6f2e9;
  padding: 19rpx 22rpx;
  color: #365d4b;
  font-size: max(13px, 25rpx);
  gap: 16rpx;
  border-radius: 18rpx;
}
.notice-text {
  flex: 1;
}
.feed-heading {
  padding: 34rpx 0 20rpx;
}
.modes {
  gap: 28rpx;
}
.mode {
  font-size: max(13px, 27rpx);
  font-weight: 500;
  color: #576c61;
  position: relative;
  padding: 6rpx 0 12rpx;
}
.mode.active {
  font-weight: 700;
  font-size: max(15px, 33rpx);
  color: #172923;
}
.active::after {
  content: '';
  height: 6rpx;
  width: 42rpx;
  background: #258057;
  position: absolute;
  bottom: 1rpx;
  left: 50%;
  transform: translateX(-50%);
  border-radius: 5rpx;
}
.quick {
  font-size: max(13px, 25rpx);
  font-weight: 600;
  gap: 5rpx;
  color: #17724f;
}
.topics {
  white-space: nowrap;
  margin: 0 0 20rpx;
  width: 100%;
}
.chips {
  gap: 12rpx;
  display: inline-flex;
}
.chip {
  flex-shrink: 0;
  padding: 10rpx 22rpx;
  background: #e9ede9;
  color: #58665e;
  font-size: max(13px, 24rpx);
  border-radius: 32rpx;
}
.chip.current {
  background: #1c7051;
  color: white;
  font-weight: 600;
}
.stream {
  background: #fff;
  border-radius: 24rpx;
  overflow: hidden;
  box-shadow: 0 2px 9px rgba(18, 60, 42, 0.04);
}
@media screen and (max-width: 374px) {
  .modes {
    gap: 10px;
  }
  .feature .intro {
    width: calc(100% - 74px);
    padding-left: 14px;
  }
  .eyebrow {
    gap: 4px;
    letter-spacing: 0;
  }
  .feature-share {
    right: 8px;
    padding: 0;
  }
}
.more {
  padding: 16px;
  font-size: 14px;
  color: #167450;
  margin: 0 auto;
}
.side {
  display: none;
}
.plan {
  margin-top: 26rpx;
  padding-top: 24rpx;
  border-top: 1px solid #eef1ec;
}
.info {
  justify-content: space-between;
  color: #21704e;
  font-size: 24rpx;
  font-weight: 550;
}
.capacity {
  color: #808983;
  font-size: 23rpx;
  font-weight: 400;
}
.plan-fee {
  margin-left: auto;
  flex-shrink: 0;
  white-space: nowrap;
  color: #9b4d16;
  font-weight: 600;
}
.plan-title {
  font-weight: 650;
  margin: 7rpx 0;
  font-size: 29rpx;
}
.location {
  font-size: 24rpx;
  color: #7c887f;
  gap: 8rpx;
}
.start {
  margin-top: 32rpx;
  color: #1f7253;
  min-height: 74rpx;
  background: #ecf5ee;
  font-size: 27rpx;
}
.hot {
  margin-top: 20px;
}
.rank {
  align-items: flex-start;
  gap: 22rpx;
  margin-top: 24rpx;
}
.rank-number {
  color: #2a7957;
  font-size: 27rpx;
  font-weight: 700;
}
.rank-title {
  flex: 1;
  font-size: 27rpx;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
@media screen and (min-width: 540px) and (max-width: 859px) {
  .layout {
    max-width: 670px;
  }
  .feature,
  .slides {
    height: 232px;
  }
  .intro {
    padding: 27px;
  }
  .cta {
    margin-top: 24px;
  }
}
@media screen and (min-width: 860px) {
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(298px, 31.3%);
    gap: 26px;
    padding: 26px 24px;
    align-items: start;
  }
  .side {
    display: block;
    min-width: 0;
  }
  .feature,
  .slides {
    height: 252px;
  }
  .feature {
    border-radius: 19px;
  }
  .intro {
    padding: 30px 0 0 34px;
  }
  .eyebrow {
    font-size: 13px;
  }
  .event-title {
    font-size: 29px;
    margin: 12px 0 8px;
    letter-spacing: 0.6px;
  }
  .time {
    font-size: 14px;
    gap: 9px;
  }
  .cta {
    margin-top: 20px;
    font-size: 14px;
    padding: 8px 18px;
  }
  .notice {
    padding: 12px 18px;
    margin-top: 14px;
    gap: 10px;
    font-size: 14px;
  }
  .panel {
    padding: 22px;
    border-radius: 16px;
  }
  .feed-heading {
    padding: 23px 0 16px;
  }
  .modes {
    gap: 30px;
  }
  .mode {
    font-size: 16px;
  }
  .mode.active {
    font-size: 20px;
  }
  .chip {
    padding: 5px 13px;
    font-size: 13px;
  }
  .chips {
    gap: 9px;
  }
  .topics {
    margin-bottom: 16px;
  }
  .stream {
    border-radius: 16px;
  }
  .quick {
    font-size: 14px;
  }
}
/* #ifdef H5 */
.no-event {
  gap: 10px;
  padding: 12px;
}
.event-mascot {
  flex: none;
  width: clamp(56px, 19vw, 92px);
  height: clamp(56px, 19vw, 92px);
}
.no-event .primary {
  flex: none;
  padding-inline: 12px;
  min-height: 44px;
  font-size: 14px;
}
.no-event .section-title {
  flex: 1;
  text-wrap: balance;
  font-size: 16px;
}
.poster:focus-visible,
.dots .touch:focus-visible {
  outline: 2px solid white;
  outline-offset: -4px;
}
.feature-share :deep(.share-trigger) {
  min-height: 44px;
}
.dots {
  right: 6px;
  bottom: 0;
}
.dots .touch {
  display: grid;
  place-items: center;
  min-width: 40px;
  min-height: 44px;
  padding: 0;
}
.indicator {
  width: 7px;
  height: 7px;
  background: #ffffffa3;
  box-shadow: 0 0 0 1px #10312759;
}
.indicator.long {
  width: 22px;
  background: #fff;
}
@media screen and (max-width: 859px) {
  .layout {
    padding: 12px var(--mobile-gutter, 14px) 0;
  }
  .feature,
  .slides {
    height: clamp(208px, 53vw, 238px);
    border-radius: 18px;
  }
  .feature .intro {
    width: calc(100% - 82px);
    padding: 10px 0 10px clamp(14px, 4.4vw, 24px);
  }
  .eyebrow,
  .time,
  .cta {
    font-size: 13px;
    line-height: 1.4;
  }
  .event-title {
    font-size: clamp(19px, 5.2vw, 24px);
    margin: 6px 0;
  }
  .cta {
    margin-top: 10px;
    padding: 6px 12px;
  }
  .notice {
    min-height: 44px;
    margin-top: 8px;
    padding: 6px 10px;
    font-size: 13px;
    gap: 8px;
  }
  .feed-heading {
    padding: 8px 0 4px;
    gap: 6px;
    flex-wrap: wrap;
  }
  .modes {
    gap: clamp(8px, 3vw, 18px);
  }
  .mode,
  .quick {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0;
    white-space: nowrap;
    font-size: clamp(13px, 3.7vw, 16px);
  }
  .mode.active {
    color: #105b43;
    font-size: clamp(15px, 4.1vw, 18px);
  }
  .quick {
    margin-left: auto;
    font-size: 13px;
    color: #106346;
  }
  .topics {
    margin-bottom: 7px;
  }
  .chips {
    gap: 7px;
  }
  .chip {
    padding: 0 13px;
    border-block: 5px solid transparent;
    background-clip: padding-box;
    line-height: 34px;
    font-size: 13px;
    color: #40544a;
  }
  .chip.current {
    background-clip: padding-box;
  }
  .chip:focus-visible {
    outline-offset: -3px;
  }
  .stream :deep(.choice),
  .stream :deep(.alternative) {
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .stream :deep(.choice),
  .stream :deep(.topic-status),
  .stream :deep(.topic-type),
  .stream :deep(.alternative),
  .stream :deep(.action),
  .stream :deep(.share-trigger) {
    min-height: 44px;
  }
}
/* #endif */
</style>
