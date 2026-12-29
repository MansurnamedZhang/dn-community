<template>
  <view class="layout">
    <view class="main-stream">
      <template v-if="!channel">
        <view class="spotlight" :class="{ welcome: !current }">
          <view
            v-for="(scene, i) in scenes"
            v-show="i === slide"
            :key="scene.id"
            class="scene"
            :class="{ lakeside: scene.src === lake }"
          >
            <SmartCover :src="scene.src" size="preview" eager :priority="i === slide ? 'high' : 'low'" />
          </view>
          <view class="shade" />
          <button v-bind="keyboardButton" class="hero-body" @tap="current ? detail(current.id) : launch()">
            <view class="row kicker">
              <view class="dot" />
              {{ current ? '近期活动' : '杭州创营 · OPC 社区' }}
              <text v-if="current && current.feeFen">· {{ priceLabel(current.feeFen) }}/人</text>
            </view>
            <view class="hero-title">{{ current ? current.title : '从一场活动认识彼此' }}</view>
            <view class="row when" v-if="current">
              <WebIcon name="calendar-days" :size="16" />
              <text>{{ eventTime(current.startsAt!) }}</text>
              <view class="divide" />
              <WebIcon name="map-pin" :size="16" />
              <text class="cut">{{ current.location }}</text>
            </view>
            <view class="row cta">
              {{ current ? '查看活动' : '发起活动' }}
              <WebIcon name="arrow-right" :size="16" />
            </view>
          </button>
          <view v-if="current" class="feature-share">
            <ShareTrigger :item="current" tone="white" />
          </view>
          <view class="row carousel" v-if="featured.length > 1">
            <button
              v-bind="keyboardButton"
              v-for="(e, i) in featured"
              :key="e.id"
              class="slide"
              :aria-label="'查看活动 ' + e.title"
              :aria-pressed="slide === i"
              @tap="slide = i"
            >
              <view :class="{ lit: slide === i }" />
            </button>
          </view>
        </view>
        <button v-bind="keyboardButton" v-if="state.announcement" class="row notice" @tap="announcement">
          <WebIcon name="megaphone" :size="17" />
          <text class="notice-head">社区公告</text>
          <view class="divide" />
          <text class="cut notice-text">{{ state.announcement }}</text>
          <WebIcon name="chevron-right" :size="16" />
        </button>
      </template>
      <view v-else class="between channel-head">
        <text class="title"># {{ channel }}</text>
        <button v-bind="keyboardButton" class="row reset" @tap="emit('filter', channel)">
          <WebIcon name="x" :size="15" />
          退出频道
        </button>
      </view>
      <view class="feed panel">
        <view class="between tabs">
          <view class="row modes">
            <button
              v-bind="keyboardButton"
              v-for="(m, i) in modes"
              :key="m"
              class="mode"
              :class="{ active: mode === i }"
              :aria-pressed="mode === i"
              @tap="mode = i"
            >
              {{ m }}
            </button>
          </view>
          <button v-bind="keyboardButton" class="row compose" @tap="write">
            <WebIcon name="pen-line" :size="16" />
            {{ mode === 1 ? '发动态' : '发话题' }}
          </button>
        </view>
        <view class="feed-tools">
          <TopicFilters
            v-if="mode === 0"
            :filters="filters"
            @type="selectType"
            @status="topicStatus = $event"
          />
          <view class="row order">
            <button
              v-bind="keyboardButton"
              v-for="(o, i) in ['最新发布', '热门讨论']"
              :key="o"
              :class="{ sorted: sort === i }"
              :aria-pressed="i === sort"
              @tap="sort = i"
            >
              {{ o }}
            </button>
          </view>
        </view>
        <StoryItem
          v-for="item in posts.slice(0, limit)"
          :key="item.id"
          :item="item"
          :comments="repliesByEntry.get(item.id) || []"
          @filter="emit('filter', $event)"
        />
        <button v-bind="keyboardButton" v-if="posts.length > limit" class="more" @tap="limit += 16">
          查看更多
        </button>
        <view v-if="!posts.length" class="empty">
          <WebIcon name="messages-square" :size="30" color="#64917d" />
          <view v-if="mode === 0 && topicType !== 'all'">暂无符合筛选条件的话题</view>
          <view v-else>
            {{ mode === 2 ? '还没有参与讨论' : '还没有' + channel + (mode === 1 ? '动态' : '话题') }}
          </view>
          <button
            v-bind="keyboardButton"
            v-if="topicStatus !== 'all'"
            class="more"
            @tap="topicStatus = 'all'"
          >
            查看全部进度
          </button>
          <button v-bind="keyboardButton" v-else class="more" @tap="write">
            {{ mode === 1 ? '分享第一条动态' : '发起话题' }}
          </button>
        </view>
      </view>
    </view>
    <view class="side">
      <view class="panel agenda">
        <Schedule compact @select="emit('events', $event)" />
        <view class="plans">
          <button
            v-bind="keyboardButton"
            class="row plan"
            v-for="event in featured"
            :key="event.id"
            @tap="detail(event.id)"
          >
            <view class="mini">
              <SmartCover :src="cover(event)" eager />
            </view>
            <view class="info">
              <view class="timing">
                {{ eventTime(event.startsAt!) }}
                <text v-if="event.feeFen">· {{ priceLabel(event.feeFen) }}/人</text>
              </view>
              <view class="plan-title cut">{{ event.title }}</view>
              <view class="row location">
                <WebIcon name="map-pin" :size="13" />
                <text class="cut">{{ event.location }}</text>
              </view>
            </view>
          </button>
          <view v-if="!featured.length" class="blank">近期还没有活动</view>
        </view>
        <button v-bind="keyboardButton" class="row start" @tap="launch">
          <WebIcon name="plus" :size="17" />
          发起活动
        </button>
      </view>
      <view v-if="people.length" class="panel partners">
        <view class="between">
          <text class="section-title">认识伙伴</text>
          <button v-bind="keyboardButton" class="row browse" @tap="emit('navigate', 'members')">
            全部成员
            <WebIcon name="chevron-right" :size="14" />
          </button>
        </view>
        <button
          v-bind="keyboardButton"
          class="row partner"
          v-for="user in people"
          :key="user.id"
          @tap="person(user.id)"
        >
          <Avatar :user="user" :size="78" />
          <view class="info">
            <view class="person-name cut"><MemberName :user="user" /></view>
            <view class="cut short">{{ user.tags.join(' · ') || user.offer || user.bio || '社区成员' }}</view>
          </view>
          <WebIcon name="arrow-up-right" :size="16" color="#92a198" />
        </button>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref, watch } from 'vue'
import { state, go, person, detail, eventTime } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import { priceLabel } from '@/lib/money'
import { cover, upcoming } from '@/lib/events'
import { repliesByEntry } from '@/lib/webReplies'
import TopicFilters from '../TopicFilters.vue'
import { useTopicFeed } from '../useTopicFeed'
import WebIcon from './WebIcon.vue'
import StoryItem from './StoryItem.vue'
import Avatar from '../Avatar.vue'
import MemberName from '../MemberName.vue'
import Schedule from '../Schedule.vue'
import SmartCover from '../SmartCover.vue'
import lake from './lakeside.webp'
const props = defineProps<{ channel: string }>()
const emit = defineEmits<{ events: [day?: number]; navigate: [tab: string]; filter: [channel: string] }>()
const modes = ['社区话题', '新鲜动态', '我参与的']
const mode = ref(0),
  sort = ref(0),
  limit = ref(16),
  slide = ref(0)
const featured = computed(() => upcoming.value.slice(0, 3))
const current = computed(() => featured.value[slide.value])
watch(
  () => featured.value.length,
  (n) => {
    if (slide.value >= n) slide.value = 0
  },
)
const scenes = computed(() => {
  if (!featured.value.length) return [{ id: 'welcome', src: lake }]
  return featured.value.map((event) => {
    const src = cover(event)
    return { id: event.id, src: !src || src === '/static/art/lake.png' ? lake : src }
  })
})
const people = computed(() => {
  const active = state.members.filter((m) => m.active && m.id !== state.me.id)
  const recent = new Set(state.entries.filter((e) => e.kind !== 'event').map((e) => e.authorId))
  return [...active.filter((m) => recent.has(m.id)), ...active.filter((m) => !recent.has(m.id))].slice(0, 3)
})
function announcement() {
  uni.showModal({
    title: '社区公告',
    content: state.announcement,
    showCancel: false,
    confirmText: '知道了',
    confirmColor: '#126b50',
  })
}
const launch = () => go('/pages/write?kind=event')
const {
  posts,
  filters,
  type: topicType,
  status: topicStatus,
  selectType,
  writePath,
} = useTopicFeed(
  state,
  mode,
  () => props.channel,
  (entry) => (sort.value ? entry.likes.length + 2 * (repliesByEntry.value.get(entry.id)?.length || 0) : 0),
)
defineExpose({ writePath })
function write() {
  go(writePath())
}
watch(
  () => props.channel,
  (name) => {
    if (!name || (mode.value === 0 && topicType.value !== 'all')) return
    const entries = state.entries.filter((e) => e.kind !== 'event' && e.category === name)
    const preferred = mode.value === 1 ? 'note' : 'topic'
    if (mode.value === 2 || entries.some((e) => e.kind === preferred)) return
    mode.value = entries.some((e) => e.kind === 'note') ? 1 : 0
  },
  { immediate: true },
)
watch([mode, sort, () => props.channel, topicType, topicStatus], () => {
  limit.value = 16
})
</script>
<style scoped>
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(287px, 23.6vw, 352px);
  align-items: start;
  gap: var(--gutter);
}
.main-stream,
.side {
  min-width: 0;
}
.spotlight {
  width: 100%;
  max-width: 100%;
  position: relative;
  overflow: hidden;
  isolation: isolate;
  aspect-ratio: 2.88;
  min-height: 226px;
  max-height: 306px;
  border-radius: 18px;
  background: #113d30;
  box-shadow: 0 6px 18px #12372812;
}
.scene,
.shade,
.hero-body {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.shade {
  background: linear-gradient(
    95deg,
    rgba(3, 39, 29, 0.9),
    rgba(6, 46, 33, 0.65) 34%,
    rgba(4, 28, 18, 0.1) 80%
  );
}
.hero-body {
  color: white;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  text-align: left;
  padding: 18px clamp(24px, 2.4vw, 39px);
  border-radius: 0;
}
.kicker {
  font-size: 13px;
  letter-spacing: 0.6px;
  color: #def9aa;
  gap: 8px;
  font-weight: 600;
}
.dot {
  border-radius: 50%;
  width: 7px;
  height: 7px;
  background: #c9ed84;
}
.hero-title {
  font-size: clamp(26px, 2.2vw, 36px);
  font-weight: 730;
  line-height: 1.3;
  margin: 12px 0 11px;
  letter-spacing: 0.5px;
  white-space: normal;
  overflow-wrap: anywhere;
  max-width: 76%;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-shadow: 0 1px 6px #12352440;
}
.when {
  min-width: 0;
  gap: 7px;
  color: #fafefb;
  max-width: 87%;
  white-space: nowrap;
  font-size: 14px;
  text-shadow: 0 1px 6px #0a372a;
}
.when text:first-of-type {
  flex: none;
}
.divide {
  height: 13px;
  border-left: 1px solid #ffffff5c;
  margin: 0 6px;
  flex: none;
}
.cta {
  background: #d7f5a3;
  color: #13422f;
  height: 37px;
  padding: 0 18px;
  border-radius: 22px;
  font-size: 14px;
  font-weight: 600;
  gap: 8px;
  margin-top: 25px;
  flex: none;
}
.hero-body:hover .cta {
  background: #e4ffb9;
}
.feature-share {
  position: absolute;
  top: 16px;
  right: 20px;
  padding: 0 10px;
  border-radius: 20px;
  background: rgba(10, 38, 29, 0.62);
}
.carousel {
  position: absolute;
  bottom: 12px;
  right: 20px;
}
.slide {
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 4px;
}
.slide view {
  height: 6px;
  width: 6px;
  background: #ffffff9c;
  box-shadow: 0 1px 3px #102a1c30;
  border-radius: 4px;
}
.slide .lit {
  background: white;
  width: 21px;
}
.notice {
  width: 100%;
  padding: 0 18px;
  height: 46px;
  gap: 9px;
  background: #e7f1e9;
  color: #22694e;
  border-radius: 11px;
  margin-top: 14px;
  font-size: 13px;
  text-align: left;
}
.notice:hover {
  background: #deeee2;
}
.notice .divide {
  border-color: #b6cfc1;
  margin: 0 3px;
}
.notice-head {
  font-weight: 650;
  flex: none;
}
.notice-text {
  color: #486757;
  flex: 1;
}
.channel-head {
  margin: 3px 0 21px;
}
.channel-head .title {
  font-size: 25px;
}
.reset,
.compose,
.more {
  gap: 6px;
  color: #126b50;
  font-size: 14px;
  font-weight: 600;
}
.feed {
  padding: 0;
  overflow: hidden;
}
.spotlight + .feed,
.notice + .feed {
  margin-top: 18px;
}
.tabs {
  border-bottom: 1px solid #e9edea;
  padding: 0 26px;
}
.modes {
  gap: 29px;
}
.mode {
  display: flex;
  align-items: center;
  position: relative;
  font-size: 16px;
  font-weight: 500;
  color: #54695e;
  height: 62px;
  border-radius: 0;
}
.mode.active {
  font-weight: 680;
  color: #172e23;
}
.mode.active::before {
  content: '';
  position: absolute;
  bottom: 0;
  left: calc(50% - 14px);
  height: 3px;
  width: 28px;
  border-radius: 4px;
  background: #157654;
}
.mode:hover,
.order button:hover {
  color: #126b50;
}
.compose {
  font-size: 13px;
}
.feed-tools {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin: 14px 26px 0;
}
.order {
  gap: 4px;
  min-height: 32px;
}
.order button {
  color: #79877f;
  font-size: 13px;
  padding: 4px 10px;
  border-radius: 7px;
}
.order button.sorted {
  color: #126b50;
  font-weight: 600;
  background: #eaf4ed;
}
.more {
  margin: 20px auto;
}
.side .panel {
  padding: 22px;
}
.side :deep(.section-title) {
  font-size: 17px;
}
.side :deep(.all),
.browse {
  gap: 3px;
  font-size: 13px;
  color: #6b7b72;
  font-weight: 400;
}
.side :deep(.week .date-head) {
  margin-bottom: 16px;
}
.side :deep(.week .day) {
  border-radius: 10px;
  min-height: 62px;
  gap: 4px;
}
.side :deep(.week .day:hover) {
  background: #e4efe8;
}
.side :deep(.week .day.today) {
  color: white;
  background: #146d51;
}
.side :deep(.week .today .weekday) {
  color: white;
}
.side :deep(.today .pin.has) {
  background: #d6f69b;
}
.side :deep(.week .weekday) {
  font-size: 12px;
}
.side :deep(.week .num) {
  font-size: 16px;
}
.plans {
  border-top: 1px solid #e8ede9;
  margin: 17px 0 19px;
}
.plan,
.partner {
  width: 100%;
  text-align: left;
  gap: 13px;
  margin-top: 19px;
}
.mini {
  overflow: hidden;
  width: 65px;
  height: 65px;
  border-radius: 11px;
  flex: none;
}
.info {
  min-width: 0;
  flex: 1;
}
.timing {
  font-size: 12px;
  font-weight: 600;
  color: #17714f;
  line-height: 1.4;
}
.plan-title,
.person-name {
  font-size: 15px;
  line-height: 1.5;
  font-weight: 650;
  margin: 3px 0;
}
.location,
.short {
  font-size: 12px;
  color: #76857c;
  gap: 4px;
}
.start {
  justify-content: center;
  gap: 5px;
  background: #edf5ef;
  color: #14694d;
  font-weight: 600;
  width: 100%;
  height: 39px;
  font-size: 14px;
  border-radius: 10px;
}
.start:hover {
  background: #deeee2;
}
.blank {
  font-size: 14px;
  color: #7a887f;
  text-align: center;
  padding-top: 22px;
}
.partners {
  margin-top: 18px;
}
.partner {
  gap: 11px;
  margin-top: 16px;
}
.person-name {
  font-size: 14px;
  margin: 0 0 2px;
}
.partner:hover,
.plan:hover,
.browse:hover {
  color: #126b50;
}
@media (max-width: 1190px) {
  .scene.lakeside :deep(div) {
    background-position: 74% center !important;
  }
  .layout {
    grid-template-columns: minmax(0, 1fr) 268px;
    gap: 16px;
  }
  .side .panel {
    padding: 17px;
  }
  .mini {
    width: 54px;
    height: 59px;
  }
  .tabs {
    padding: 0 18px;
  }
  .feed-tools {
    margin: 14px 18px 0;
  }
  .modes {
    gap: 18px;
  }
  .mode {
    font-size: 15px;
    height: 55px;
  }
  .when {
    font-size: 13px;
    gap: 5px;
  }
  .cta {
    margin-top: 17px;
  }
  .hero-title {
    font-size: 25px;
  }
  .plan,
  .partner {
    gap: 10px;
  }
}
</style>
