<template>
  <Gate v-if="phase !== 'ready' || !state.me.active" />
  <!-- #ifdef H5 -->
  <WebDesk
    v-else-if="desktop"
    :key="state.me.id"
    :page="page"
    :initial-day="focusDay"
    @navigate="switchTab"
    @events="openSchedule"
  />
  <!-- #endif -->
  <view v-else class="root">
    <!-- #ifdef MP-WEIXIN -->
    <view class="mp-header">
      <!-- #endif -->
      <view class="top" :style="{ paddingTop: barHeight + 'px' }">
        <view class="header between" :style="{ paddingRight: menuInset }">
          <view
            class="row wordmark tap"
            role="button"
            tabindex="0"
            aria-label="DN营里见 · 杭州创营 OPC 社区"
            @tap="switchTab('community')"
            @keydown.enter.prevent="switchTab('community')"
            @keydown.space.prevent="switchTab('community')"
          >
            <image src="/static/art/mark.png" mode="aspectFit" class="brand-img" aria-hidden="true" />
            <view>
              <view class="row brand">
                营里见
                <view
                  v-if="isShared"
                  class="sync-state"
                  :class="syncStatus"
                  :aria-label="syncStatus === 'live' ? '实时连接正常' : '正在连接'"
                />
              </view>
              <view class="opc">杭州创营 OPC 社区</view>
            </view>
          </view>
          <view class="navigation" aria-label="社区导航">
            <view
              v-for="tab in tabs"
              :key="tab.key"
              class="nav-item tap"
              role="button"
              tabindex="0"
              :aria-label="tab.key === 'write' ? '发布' : tab.name"
              :aria-pressed="page === tab.key"
              :class="{ selected: page === tab.key, create: tab.key === 'write' }"
              @tap="switchTab(tab.key)"
              @keydown.enter.prevent="switchTab(tab.key)"
              @keydown.space.prevent="switchTab(tab.key)"
            >
              <view class="nav-symbol">
                <DnIcon
                  :name="tab.icon"
                  :size="tab.key === 'write' ? 48 : 43"
                  :color="tab.key === 'write' ? 'white' : page === tab.key ? 'green' : 'muted'"
                />
                <view v-if="tab.key === 'inbox' && unread" class="red-dot" />
              </view>
              <text class="nav-label">{{ tab.name }}</text>
            </view>
          </view>
          <view class="row tools">
            <button
              class="showcase-link"
              role="button"
              tabindex="0"
              :class="{ current: inShowcase }"
              @tap="switchTab('showcase')"
              @keydown.enter.prevent="switchTab('showcase')"
              @keydown.space.prevent="switchTab('showcase')"
            >
              小橱窗
            </button>
            <button
              v-if="!isWeixinClient || !inShowcase"
              class="icon-button"
              aria-label="搜索社区"
              role="button"
              tabindex="0"
              @tap="toggleSearch"
              @keydown.enter.prevent="toggleSearch"
              @keydown.space.prevent="toggleSearch"
            >
              <DnIcon :name="searching ? 'x' : 'search'" :size="40" />
            </button>
            <button class="primary desktop-publish" @tap="publish()">
              <DnIcon name="plus" color="white" :size="34" />
              发布
            </button>
            <view class="desktop-avatar tap" @tap="switchTab('account')">
              <Avatar :user="state.me" :size="70" />
            </view>
          </view>
        </view>
      </view>
      <view v-if="isShared && syncStatus === 'offline'" class="disconnected" role="status">
        实时连接暂时中断，正在重连。请在提交前确认网络。
      </view>
      <view v-if="searching" class="search-cap">
        <view class="row search-bar">
          <DnIcon name="search" color="muted" :size="36" />
          <input
            v-model="query"
            class="query"
            placeholder="搜索活动、话题、评论、橱窗或发起人"
            focus
            confirm-type="search"
          />
          <view v-if="query" class="tap" @tap="query = ''"><DnIcon name="x" color="muted" :size="30" /></view>
        </view>
      </view>
      <!-- #ifdef MP-WEIXIN -->
    </view>
    <!-- #endif -->
    <view v-if="searching && query.trim()" class="search-list">
      <view class="search-results">
        <view v-if="!results.length" class="empty">没有找到相关内容，换个关键词试试</view>
        <view
          v-for="result in results"
          :key="result.id"
          class="hit row tap"
          @tap="detail(result.id, result.comment?.id)"
        >
          <text class="tag">{{ result.type }}</text>
          <view class="hit-text">
            <view class="cut">{{ result.text }}</view>
            <CommentMatch v-if="result.comment" :match="result.comment" />
            <view class="hint cut">{{ result.subtitle }}</view>
          </view>
          <DnIcon name="chevron-right" color="muted" :size="32" />
        </view>
      </view>
    </view>
    <view v-if="!searching || !query.trim()">
      <HomeFeed v-if="page === 'community'" ref="feed" @events="openSchedule" />
      <Showcase v-else-if="inShowcase" :key="page" :initial-mine="page === 'my-showcase'" />
      <EventBoard v-else-if="page === 'events'" :initial-day="focusDay" />
      <Inbox v-else-if="page === 'inbox'" />
      <!-- #ifdef H5 -->
      <view v-else-if="page === 'members' || page === 'saved'" class="page narrow-web">
        <button class="row return-account" @tap="switchTab('account')">
          <WebIcon name="chevron-left" :size="16" />
          我的
        </button>
        <MemberDesk v-if="page === 'members'" />
        <SavedDesk v-else @navigate="switchTab" @filter="searchCategory" />
      </view>
      <!-- #endif -->
      <Account v-else @navigate="switchTab" />
    </view>
    <view class="bottom-space" />
  </view>
  <ShareSheet v-if="sharing" :target="sharing" @close="closeShare" />
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isWeixinClient } from '@/lib/identity'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { detail, go, phase, refresh, state, isShared, syncStatus, unreadCount } from '@/lib/store'
import { searchContent } from '@/lib/search'
import CommentMatch from '@/components/CommentMatch.vue'
import Showcase from '@/components/Showcase.vue'
import Gate from '@/components/Gate.vue'
import DnIcon from '@/components/Icon.vue'
import Avatar from '@/components/Avatar.vue'
import HomeFeed from '@/components/HomeFeed.vue'
import EventBoard from '@/components/EventBoard.vue'
import Inbox from '@/components/Inbox.vue'
import Account from '@/components/Account.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { usePageShare } from '@/lib/share'
const { sharing, closeShare, shareMessage } = usePageShare()
// #ifdef MP-WEIXIN
import { onShareAppMessage } from '@dcloudio/uni-app'
onShareAppMessage(shareMessage)
// #endif
// #ifdef H5
import WebDesk from '@/components/web/WebDesk.vue'
import MemberDesk from '@/components/web/MemberDesk.vue'
import SavedDesk from '@/components/web/SavedDesk.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { useDesktop } from '@/lib/webLayout'
const desktop = useDesktop()
function searchCategory(name: string) {
  switchTab('community')
  searching.value = true
  query.value = name
}
// #endif
const tabs = [
  { key: 'community', name: '社区', icon: 'house' },
  { key: 'events', name: '活动', icon: 'calendar-days' },
  { key: 'write', name: '发布', icon: 'plus' },
  { key: 'inbox', name: '消息', icon: 'bell' },
  { key: 'account', name: '我的', icon: 'user-round' },
]
const page = ref('community')
watch(
  () => state.me.id,
  (id, previous) => {
    if (previous && previous !== id) switchTab('community')
  },
)
const focusDay = ref<number | undefined>(undefined)
const unread = computed(() => unreadCount() > 0)
const searching = ref(false)
const query = ref('')
const inShowcase = computed(() => page.value === 'showcase' || page.value === 'my-showcase')
const results = computed(() => searchContent(query.value))
let barHeight = 0
let menuInset = ''
// #ifdef MP-WEIXIN
watch(query, () => {
  if (searching.value) uni.pageScrollTo({ scrollTop: 0, duration: 0 })
})
const capsule = uni.getMenuButtonBoundingClientRect()
barHeight = Math.max(0, capsule.top - 4)
const windowWidth = uni.getWindowInfo?.()?.windowWidth
if (windowWidth && capsule.left > 0 && capsule.left < windowWidth) {
  menuInset = windowWidth - capsule.left + 8 + 'px'
}
// #endif
const feed = ref<{ chooseWrite: () => void }>()
function publish() {
  if (page.value === 'community' && feed.value) return feed.value.chooseWrite()
  go('/pages/write?kind=' + (inShowcase.value ? 'listing' : page.value === 'events' ? 'event' : 'topic'))
}
function switchTab(key: string) {
  if (key === 'write') return publish()
  focusDay.value = undefined
  page.value = key
  query.value = ''
  searching.value = false
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}
function openSchedule(day?: number) {
  switchTab('events')
  focusDay.value = day
}
function toggleSearch() {
  query.value = ''
  searching.value = !searching.value
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}
onPullDownRefresh(() => refresh().finally(() => uni.stopPullDownRefresh()))
onShow(() => {
  if (phase.value === 'ready') void refresh(true)
})
</script>
<style scoped>
/* #ifdef H5 */
.return-account {
  gap: 4px;
  font-size: 14px;
  color: #126b50;
  margin-bottom: 16px;
  padding: 5px 0;
}
/* #endif */
.sync-state {
  width: 13rpx;
  height: 13rpx;
  background: #d59339;
  border-radius: 50%;
}
.sync-state.live {
  background: #28a17c;
}
.disconnected {
  padding: 16rpx 32rpx;
  color: #754614;
  background: #fff0d5;
  text-align: center;
  font-size: 25rpx;
}
.top {
  background: #fff;
  border-bottom: 1px solid #e6ebe6;
}
.header {
  max-width: 1112px;
  margin: auto;
  height: 124rpx;
  padding: 0 32rpx;
}
.wordmark {
  gap: 15rpx;
  white-space: nowrap;
  line-height: 1.2;
}
.brand {
  gap: 10rpx;
  font-size: max(17px, 36rpx);
  letter-spacing: 0.5px;
  font-weight: 750;
}
.opc {
  margin-top: 2px;
  font-size: max(11px, 22rpx);
  font-weight: 500;
  color: #43745d;
}
.showcase-link {
  color: #106c4f;
  background: #eaf4ee;
  border-radius: 32rpx;
  padding: 11rpx 19rpx;
  margin-right: 8rpx;
  font-size: 25rpx;
  font-weight: 600;
  white-space: nowrap;
}
.showcase-link.current {
  color: white;
  background: #147653;
}
.icon-button {
  width: 68rpx;
  height: 72rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.navigation {
  display: flex;
  align-items: center;
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 12;
  background: #fff;
  box-shadow:
    0 -1px 0 rgba(19, 47, 33, 0.06),
    0 -5px 16px rgba(22, 62, 43, 0.035);
  padding: 12rpx 0 calc(9rpx + env(safe-area-inset-bottom));
}
.nav-item {
  flex: 1;
  display: flex;
  align-items: center;
  flex-direction: column;
  justify-content: center;
  gap: 5rpx;
  font-size: max(12px, 22rpx);
  min-height: 44px;
  color: #5d6e66;
}
.nav-symbol {
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
}
.create .nav-symbol {
  width: 88rpx;
  height: 76rpx;
  min-width: 44px;
  min-height: 40px;
  border-radius: 29rpx;
  background: #116e50;
  box-shadow: 0 3px 8px #0d5a4124;
}
.create .nav-label,
.desktop-publish,
.desktop-avatar {
  display: none;
}
.selected {
  color: #167450;
  font-weight: 700;
}
.red-dot {
  position: absolute;
  top: -2rpx;
  right: -6rpx;
  border-radius: 50%;
  background: #e46c49;
  width: 17rpx;
  height: 17rpx;
  border: 3rpx solid white;
}
.search-cap,
.search-list {
  margin: 0 auto;
  max-width: 840px;
  padding: 30rpx 32rpx 0;
}
.search-list {
  padding-top: 20rpx;
}
.search-bar,
.search-results {
  background: white;
  border: 1px solid #e3eae5;
  padding: 0 28rpx;
  border-radius: 22rpx;
}
.query {
  height: 88rpx;
  margin-left: 20rpx;
  flex: 1;
  font-size: 28rpx;
}
.hit {
  gap: 20rpx;
  padding: 26rpx 0;
  border-bottom: 1px solid #eef0ed;
}
.hit-text {
  flex: 1;
  min-width: 0;
}
.hit .hint {
  margin-top: 7rpx;
}
@media screen and (max-width: 414px) {
  .showcase-link {
    min-height: 32px;
    font-size: 13px;
    display: flex;
    align-items: center;
  }
  .header .icon-button {
    height: 40px;
  }
}
/* #ifdef MP-WEIXIN */
.mp-header {
  position: sticky;
  top: 0;
  z-index: 12;
  background: #f4f7f4;
}
.header {
  height: 46px;
  padding-right: 106px;
  padding-left: 14px;
}
.brand-img {
  width: 31px;
  height: 31px;
}
.wordmark {
  gap: 6px;
}
.brand {
  font-size: 17px;
}
.opc {
  font-size: 11px;
}
.icon-button {
  width: 31px;
}
@media (max-width: 365px) {
  .opc {
    display: none;
  }
  .header {
    padding-left: 10px;
  }
  .brand {
    font-size: 16px;
  }
  .wordmark {
    gap: 4px;
  }
  .brand-img {
    width: 28px;
    height: 28px;
  }
  .showcase-link {
    padding-left: 6px;
    padding-right: 6px;
  }
}
/* #endif */
@media screen and (min-width: 860px) {
  .top,
  .mp-header {
    position: sticky;
    top: 0;
    z-index: 12;
  }
  .header {
    height: 74px;
    padding: 0 24px;
  }
  .navigation {
    position: static;
    gap: 42px;
    padding: 0;
    box-shadow: none;
  }
  .nav-item {
    flex: none;
    flex-direction: row;
    gap: 8px;
    font-size: 16px;
    height: 74px;
    color: #5b6a63;
    position: relative;
  }
  .nav-item.selected {
    color: #146844;
  }
  .selected::after {
    position: absolute;
    bottom: 0;
    left: 25%;
    width: 50%;
    height: 3px;
    background: #167450;
    border-radius: 8px;
    content: '';
  }
  .create {
    display: none;
  }
  .desktop-publish,
  .desktop-avatar {
    display: flex;
  }
  .desktop-publish {
    min-height: 38px;
    padding: 0 19px;
    font-size: 15px;
    gap: 5px;
  }
  .tools {
    gap: 16px;
  }
}
</style>
