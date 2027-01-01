<template>
  <!-- #ifdef MP-WEIXIN -->
  <view class="identity-entry"><IdentityHome /></view>
  <!-- #endif -->
  <!-- #ifdef H5 -->
  <Gate v-if="phase !== 'ready' || !state.me.active" />
  <WebDesk
    v-else-if="desktop"
    :key="state.me.id"
    :page="page"
    :initial-day="focusDay"
    @navigate="switchTab"
    @events="openSchedule"
  />
  <view v-else :key="state.me.id" class="root">
    <view class="top">
      <view class="header between">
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
        <view class="navigation" role="navigation" aria-label="社区导航">
          <view
            v-for="tab in tabs"
            :key="tab.key"
            class="nav-item tap"
            role="button"
            tabindex="0"
            :aria-label="tab.key === 'inbox' && unread ? '消息，' + unread + ' 条未读' : tab.name"
            :aria-current="page === tab.key ? 'page' : undefined"
            :aria-pressed="page === tab.key"
            :class="{ selected: page === tab.key, create: tab.key === 'write' }"
            @tap="switchTab(tab.key)"
            @keydown.enter.prevent="switchTab(tab.key)"
            @keydown.space.prevent="switchTab(tab.key)"
          >
            <view
              class="nav-symbol"
              :class="{ 'has-unread': tab.key === 'inbox' && unread }"
              aria-hidden="true"
            >
              <WebIcon :name="tab.icon" :size="tab.key === 'write' ? 24 : 22" />
              <view v-if="tab.key === 'inbox' && unread" class="red-dot">
                {{ unread > 99 ? '99+' : unread }}
              </view>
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
            :aria-current="inShowcase ? 'page' : undefined"
            @tap="switchTab('showcase')"
            @keydown.enter.prevent="switchTab('showcase')"
            @keydown.space.prevent="switchTab('showcase')"
          >
            <WebIcon name="tag" :size="16" />
            小橱窗
          </button>
          <button
            class="icon-button"
            aria-label="搜索社区"
            :aria-expanded="searching"
            role="button"
            tabindex="0"
            @tap="toggleSearch"
            @keydown.enter.prevent="toggleSearch"
            @keydown.space.prevent="toggleSearch"
          >
            <WebIcon :name="searching ? 'x' : 'search'" :size="22" />
          </button>
          <button v-bind="keyboardButton" class="primary desktop-publish" @tap="publish()">
            <DnIcon name="plus" color="white" :size="34" />
            发布
          </button>
          <view
            class="desktop-avatar tap"
            role="button"
            tabindex="0"
            aria-label="我的空间"
            @keydown.enter.space.prevent="switchTab('account')"
            @tap="switchTab('account')"
          >
            <Avatar :user="state.me" :size="70" />
          </view>
        </view>
      </view>
    </view>
    <view v-if="isShared && syncStatus === 'offline'" class="disconnected" role="status">
      实时连接暂时中断，正在重连。请在提交前确认网络。
    </view>
    <view v-if="searching" class="search-cap" role="search" @keydown.esc="toggleSearch">
      <view class="row search-bar">
        <DnIcon name="search" color="muted" :size="36" />
        <input
          v-model="query"
          class="query"
          aria-label="搜索社区内容"
          placeholder="搜索活动、话题、评论、橱窗或发起人"
          focus
          confirm-type="search"
        />
        <view
          v-if="query"
          class="tap clear-query"
          role="button"
          tabindex="0"
          aria-label="清空搜索"
          @tap="query = ''"
          @keydown.enter.space.prevent="query = ''"
        >
          <DnIcon name="x" color="muted" :size="30" />
        </view>
      </view>
    </view>
    <view v-if="searching && query.trim()" class="search-list">
      <view class="search-results">
        <view v-if="!results.length" class="empty" role="status">
          <image
            aria-hidden="true"
            class="empty-mascot"
            mode="aspectFit"
            :src="'/room/static/stickers/a12.png'"
          />
          没有找到相关内容，换个关键词试试
        </view>
        <view
          v-for="result in results"
          :key="result.id"
          class="hit row tap"
          role="button"
          tabindex="0"
          @keydown.enter.space.prevent="detail(result.id, result.comment?.id)"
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
    <view role="main">
      <HomeFeed ref="feed" :active="showContent && page === 'community'" @events="openSchedule">
        <WebAccountHint v-if="!apk && !searching" @account="switchTab('account')" />
        <InstallGuide v-if="!apk && isShared && !searching" class="home-install" hint />
      </HomeFeed>
      <KeepAlive :max="3">
        <EventBoard
          v-if="showContent && page === 'events'"
          :key="focusDay ?? 'events'"
          :initial-day="focusDay"
        />
        <Showcase v-else-if="showContent && inShowcase" :key="page" :initial-mine="page === 'my-showcase'" />
      </KeepAlive>
      <Inbox v-if="showContent && page === 'inbox'" />
      <view v-else-if="showContent && (page === 'members' || page === 'saved')" class="page narrow-web">
        <button
          class="row return-account"
          role="button"
          tabindex="0"
          @keydown.enter.space.prevent="switchTab('account')"
          @tap="switchTab('account')"
        >
          <WebIcon name="chevron-left" :size="16" />
          我的
        </button>
        <MemberDesk v-if="page === 'members'" />
        <SavedDesk v-else @navigate="switchTab" @filter="searchCategory" />
      </view>
      <Account v-else-if="showContent && page === 'account'" @navigate="switchTab" />
    </view>
    <view class="bottom-space" />
  </view>
  <AccountSecurity
    v-if="phase === 'ready' && state.me.active && isShared && page === 'account'"
    :key="'account-security-' + state.me.id"
  />
  <ShareSheet v-if="sharing" :target="sharing" @close="closeShare" />
  <!-- #endif -->
</template>
<script setup lang="ts">
import { onPullDownRefresh } from '@dcloudio/uni-app'
import { refresh } from '@/lib/store'
onPullDownRefresh(() => refresh().finally(() => uni.stopPullDownRefresh()))

// #ifdef MP-WEIXIN
import IdentityHome from '@/components/IdentityHome.vue'
// #endif
// #ifdef H5
import { computed, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { detail, go, phase, state, isShared, syncStatus, unreadCount } from '@/lib/store'
import { searchContent } from '@/lib/search'
import CommentMatch from '@/components/CommentMatch.vue'
import Showcase from '@/components/Showcase.vue'
import Gate from '@/components/Gate.vue'
import DnIcon from '@/components/Icon.vue'
import Avatar from '@/components/Avatar.vue'
import HomeFeed from '@/components/HomeFeed.vue'
import WebAccountHint from '@/components/WebAccountHint.vue'
import EventBoard from '@/components/EventBoard.vue'
import Inbox from '@/components/Inbox.vue'
import Account from '@/components/Account.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { usePageShare } from '@/lib/share'
const { sharing, closeShare } = usePageShare()
import WebDesk from '@/components/web/WebDesk.vue'
import MemberDesk from '@/components/web/MemberDesk.vue'
import SavedDesk from '@/components/web/SavedDesk.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import InstallGuide from '@/components/InstallGuide.vue'
import { nextTick } from 'vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'
import { provideDeskViewState } from '@/lib/deskViewState'
import { invalidateUpdateConfirmation } from '@/lib/webUpdate'
import AccountSecurity from '@/components/AccountSecurity.vue'
const apk = navigator.userAgent.includes('DNCommunityAndroid/')
const desktop = useDesktop()
const positions = new Map<string, number>()
const showContent = computed(() => !searching.value || !query.value.trim())
function savePosition() {
  if (!searching.value) positions.set(page.value, Math.max(0, window.scrollY))
}
function scrollMobile(top = 0) {
  // Restore only once the old list has been replaced and the document is tall enough.
  void nextTick(() => window.scrollTo(0, top))
}
watch(desktop, () => positions.clear())
function searchCategory(name: string) {
  switchTab('community')
  searching.value = true
  query.value = name
}
const tabs = [
  { key: 'community', name: '社区', icon: 'house' },
  { key: 'events', name: '活动', icon: 'calendar-days' },
  { key: 'write', name: '发布', icon: 'plus' },
  { key: 'inbox', name: '消息', icon: 'bell' },
  { key: 'account', name: '我的', icon: 'user-round' },
]
const page = ref('community')
watch([page, phase, () => state.me.id], invalidateUpdateConfirmation, { flush: 'sync' })
provideDeskViewState(page)
// Reset only when the guest gate is replaced. Preserve a returning member's scroll on back.
watch(
  () => phase.value === 'ready' && state.me.active,
  (active, previous) => {
    if (active && !previous) {
      positions.clear()
      scrollMobile()
    }
  },
)
watch(
  () => state.me.id,
  (id, previous) => {
    if (previous && previous !== id) {
      switchTab('community')
      positions.clear()
      if (!desktop.value) scrollMobile()
    }
  },
)
const focusDay = ref<number | undefined>(undefined)
const unread = computed(unreadCount)
const searching = ref(false)
const query = ref('')
const inShowcase = computed(() => page.value === 'showcase' || page.value === 'my-showcase')
const results = computed(() => searchContent(query.value))
watch(query, () => {
  if (searching.value && !desktop.value) scrollMobile()
})
const feed = ref<{ chooseWrite: () => void }>()
function publish() {
  if (page.value === 'community' && feed.value) return feed.value.chooseWrite()
  go('/pages/write?kind=' + (inShowcase.value ? 'listing' : page.value === 'events' ? 'event' : 'topic'))
}
function switchTab(key: string) {
  if (key === 'write') return publish()
  if (!desktop.value) savePosition()
  const back = page.value !== key || searching.value
  focusDay.value = undefined
  page.value = key
  query.value = ''
  searching.value = false
  if (!desktop.value) return scrollMobile(back ? positions.get(key) : 0)
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}
function openSchedule(day?: number) {
  positions.delete('events')
  switchTab('events')
  focusDay.value = day
}
function toggleSearch() {
  savePosition()
  query.value = ''
  searching.value = !searching.value
  scrollMobile(searching.value ? 0 : positions.get(page.value))
}
onShow(() => {
  if (phase.value === 'ready') void refresh(true)
})
// #endif
</script>
<style scoped>
/* #ifdef MP-WEIXIN */
.identity-entry {
  min-height: 100vh;
  background: #f4f7f4;
}
/* #endif */
/* #ifdef H5 */
.return-account {
  gap: 4px;
  font-size: 14px;
  color: #126b50;
  min-height: 44px;
  margin-bottom: 16px;
  padding: 5px 0;
}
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
.root {
  padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
}
.top {
  position: sticky;
  top: 0;
  z-index: 12;
  padding-top: env(safe-area-inset-top, 0px);
}
.home-install {
  margin-top: 8px;
}
.header .icon-button,
.tools .showcase-link,
.clear-query,
.wordmark {
  min-height: 44px;
  display: flex;
  align-items: center;
}
.header .icon-button,
.clear-query {
  min-width: 44px;
  justify-content: center;
}
.tools .showcase-link {
  gap: 5px;
  padding: 0 13px;
  border-radius: 14px;
  font-size: 14px;
}
.nav-item .red-dot {
  top: -6px;
  right: -12px;
  width: auto;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 12px;
  border: 1.5px solid #fff;
  background: #bd3f27;
  color: #fff;
  font:
    700 11px/15px system-ui,
    sans-serif;
  text-align: center;
}
.search-cap {
  padding-top: 10px;
}
.search-bar {
  padding-inline: 12px 4px;
}
.search-bar:focus-within {
  border-color: #167450;
}
.query {
  height: 46px;
  min-width: 0;
  margin-left: 8px;
  font-size: 16px;
}
.query :deep(.uni-input-placeholder) {
  font-size: 13px;
}
.empty-mascot {
  display: block;
  width: 96px;
  height: 96px;
  margin: 0 auto 10px;
}
[role='main'] :deep([tabindex='0']),
.hit {
  scroll-margin-top: calc(84px + env(safe-area-inset-top, 0px));
  scroll-margin-bottom: calc(78px + env(safe-area-inset-bottom, 0px));
}
@media screen and (min-width: 860px) and (max-width: 959px) {
  .header {
    padding-inline: 14px;
  }
  .navigation {
    gap: 20px;
  }
  .nav-item {
    gap: 5px;
    font-size: 15px;
  }
  .nav-symbol.has-unread {
    margin-right: 14px;
  }
  .nav-item .red-dot {
    right: -13px;
    top: -9px;
  }
  .tools {
    gap: 8px;
  }
  .desktop-publish {
    min-height: 44px;
    white-space: nowrap;
  }
}
@media screen and (max-width: 859px) {
  .root {
    --mobile-nav-height: 66px;
    --mobile-gutter: clamp(13px, 4.5vw, 22px);
  }
  .header {
    height: 66px;
    padding-inline: var(--mobile-gutter) 6px;
    gap: 4px;
  }
  .wordmark {
    gap: 8px;
  }
  .brand-img {
    width: 38px;
    height: 38px;
    border-radius: 11px;
  }
  .brand {
    font-size: 19px;
  }
  .opc {
    font-size: 11px;
  }
  .tools .showcase-link {
    margin-right: 2px;
    font-size: 13px;
    padding-inline: 10px;
    border-radius: 11px;
  }
  .tools .icon-button {
    width: 44px;
    height: 44px;
  }
  .navigation {
    min-height: var(--mobile-nav-height);
    padding: 4px 0;
    padding: 4px env(safe-area-inset-right, 0px) calc(4px + env(safe-area-inset-bottom, 0px))
      env(safe-area-inset-left, 0px);
  }
  .nav-item {
    min-height: calc(var(--mobile-nav-height) - 8px);
    gap: 2px;
    font-size: 12px;
    line-height: 1.35;
  }
  .nav-item:focus-visible {
    outline-offset: -3px;
    border-radius: 12px;
  }
  .nav-item.selected {
    color: #0e6349;
  }
  .nav-symbol {
    height: 30px;
  }
  .selected .nav-symbol :deep(svg) {
    stroke-width: 2.35;
  }
  .create .nav-symbol {
    width: 50px;
    min-height: 30px;
    height: 30px;
    border-radius: 11px;
    color: #fff;
    box-shadow: none;
  }
  .create .nav-label {
    display: block;
    color: #0e6349;
    font-weight: 650;
  }
  .search-cap,
  .search-list {
    padding-inline: var(--mobile-gutter);
  }
  .root .bottom-space {
    height: 82px;
    height: calc(var(--mobile-nav-height) + 16px + env(safe-area-inset-bottom, 0px));
  }
}
@media (forced-colors: active) {
  .nav-item.selected .nav-label,
  .showcase-link.current {
    text-decoration: underline;
  }
}
/* #endif */
</style>
