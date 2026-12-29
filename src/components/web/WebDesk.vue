<template>
  <view class="web-desk">
    <view class="mast">
      <view class="frame mast-inner">
        <button v-bind="keyboardButton" class="brand" @tap="navigate('community')">
          <image src="/static/art/mark.png" class="logo" />
          <text>杭州创营</text>
          <text class="opc">OPC 社区</text>
        </button>
        <view class="row toolbar">
          <GlobalSearch />
          <view class="row controls">
            <button v-bind="keyboardButton" class="desktop-publish" @tap="write">
              <WebIcon name="plus" :size="19" />
              发布
            </button>
            <button
              v-bind="keyboardButton"
              class="alert"
              :aria-label="'消息中心，' + unread + ' 条未读'"
              title="消息中心"
              @tap="navigate('inbox')"
            >
              <WebIcon name="bell" :size="22" />
              <view v-if="unread" class="ping" />
            </button>
            <view class="rule" />
            <button v-bind="keyboardButton" class="identity" title="我的空间" @tap="navigate('account')">
              <view class="portrait">
                <Avatar :user="state.me" :size="70" />
                <view
                  v-if="isShared"
                  class="sync-state"
                  :class="syncStatus"
                  :title="syncStatus === 'live' ? '实时连接正常' : '正在连接'"
                />
              </view>
              <view class="cut"><MemberName :user="state.me" /></view>
            </button>
          </view>
        </view>
      </view>
    </view>
    <view class="frame body-layout">
      <view class="rail">
        <view class="navigation" role="navigation" aria-label="社区导航">
          <button
            v-bind="keyboardButton"
            v-for="tab in tabs"
            :key="tab.key"
            class="nav-item"
            :class="{ selected: selectedTab === tab.key && !channel }"
            :aria-current="selectedTab === tab.key && !channel ? 'page' : undefined"
            @tap="navigate(tab.key)"
          >
            <WebIcon :name="tab.icon" :size="20" />
            <text>{{ tab.name }}</text>
            <text v-if="tab.key === 'inbox' && unread" class="badge">{{ unread > 99 ? '99+' : unread }}</text>
          </button>
        </view>
        <view class="channel-menu">
          <view class="caption">话题频道</view>
          <button
            v-bind="keyboardButton"
            v-for="(category, i) in categories"
            :key="category"
            class="channel"
            :class="{ chosen: category === channel }"
            :aria-pressed="category === channel"
            @tap="pickChannel(category)"
          >
            <WebIcon :name="channelSymbols[i].icon" :color="channelSymbols[i].color" :size="18" />
            {{ category }}
          </button>
        </view>
      </view>
      <view class="desk-content">
        <view v-if="isShared && syncStatus === 'offline'" class="disconnected" role="status">
          实时连接暂时中断，正在重连。请在提交前确认网络。
        </view>
        <EventDesk v-if="page === 'events'" :initial-day="initialDay" />
        <Showcase v-else-if="selectedTab === 'showcase'" :key="page" :initial-mine="page === 'my-showcase'" />
        <MemberDesk v-else-if="page === 'members'" />
        <SavedDesk v-else-if="page === 'saved'" @navigate="navigate" @filter="pickChannel" />
        <Inbox v-else-if="page === 'inbox'" />
        <Account v-else-if="page === 'account'" @events="events()" @navigate="navigate" />
        <CommunityDesk
          v-else
          ref="feed"
          :channel="channel"
          @filter="pickChannel"
          @events="events"
          @navigate="navigate"
        />
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref } from 'vue'
import { state, go, isShared, syncStatus, unreadCount } from '@/lib/store'
import { categories } from '@/lib/model'
import Account from '../Account.vue'
import Showcase from '../Showcase.vue'
import Inbox from '../Inbox.vue'
import Avatar from '../Avatar.vue'
import MemberName from '../MemberName.vue'
import WebIcon from './WebIcon.vue'
import GlobalSearch from './GlobalSearch.vue'
import EventDesk from './EventDesk.vue'
import CommunityDesk from './CommunityDesk.vue'
import MemberDesk from './MemberDesk.vue'
import SavedDesk from './SavedDesk.vue'

const props = defineProps<{ page: string; initialDay?: number }>()
const selectedTab = computed(() => (props.page === 'my-showcase' ? 'showcase' : props.page))
const emit = defineEmits<{ navigate: [tab: string]; events: [day?: number] }>()
const tabs = [
  { key: 'community', name: '社区首页', icon: 'house' },
  { key: 'events', name: '活动日历', icon: 'calendar-days' },
  { key: 'showcase', name: '小橱窗', icon: 'tag' },
  { key: 'members', name: '成员广场', icon: 'users' },
  { key: 'saved', name: '收藏夹', icon: 'bookmark' },
  { key: 'inbox', name: '消息中心', icon: 'bell' },
  { key: 'account', name: '我的空间', icon: 'user-round' },
]
const channelSymbols = [
  { icon: 'mountain', color: '#478461' },
  { icon: 'coffee', color: '#ad7443' },
  { icon: 'code-xml', color: '#537cb5' },
  { icon: 'briefcase-business', color: '#8970b2' },
  { icon: 'heart-handshake', color: '#c46559' },
  { icon: 'message-circle', color: '#378d93' },
]
const unread = computed(unreadCount)
const channel = ref('')
function navigate(tab: string) {
  channel.value = ''
  emit('navigate', tab)
}
function events(day?: number) {
  channel.value = ''
  emit('events', day)
}
function pickChannel(name: string) {
  channel.value = channel.value === name ? '' : name
  emit('navigate', 'community')
}
const feed = ref<{ writePath: () => string }>()
function write() {
  if (props.page === 'community' && feed.value) return go(feed.value.writePath())
  const selected = channel.value ? '&category=' + encodeURIComponent(channel.value) : ''
  const kind = selectedTab.value === 'showcase' ? 'listing' : props.page === 'events' ? 'event' : 'topic'
  go('/pages/write?kind=' + kind + selected)
}
</script>
<style scoped>
.web-desk {
  --rail: clamp(174px, 14.6vw, 216px);
  --gutter: clamp(18px, 1.85vw, 30px);
  background: #f5f7f6;
  min-height: 100vh;
  font-size: 15px;
}
.frame {
  display: grid;
  grid-template-columns: var(--rail) minmax(0, 1fr);
  column-gap: var(--gutter);
  width: 100%;
  max-width: 1504px;
  margin: 0 auto;
  padding: 0 clamp(24px, 3.6vw, 62px);
}
.mast {
  position: sticky;
  top: 0;
  z-index: 30;
  background: #fff;
  border-bottom: 1px solid #e5eae7;
}
.mast-inner {
  align-items: center;
  height: 71px;
}
.brand,
.desktop-publish,
.identity,
.alert,
.nav-item,
.channel {
  display: flex;
  align-items: center;
  text-align: left;
}
.brand {
  width: max-content;
  gap: 9px;
  font-size: 20px;
  font-weight: 750;
  white-space: nowrap;
  letter-spacing: -0.4px;
}
.brand text {
  flex: none;
  white-space: nowrap;
}
.logo {
  width: 36px;
  height: 36px;
  border-radius: 11px;
  flex: none;
}
.opc {
  background: #ebf4ef;
  color: #376853;
  font-weight: 600;
  font-size: 11px;
  letter-spacing: 0;
  border-radius: 5px;
  padding: 2px 6px;
}
.toolbar {
  justify-content: space-between;
  gap: 24px;
  min-width: 0;
}
.controls {
  gap: 22px;
  flex: none;
}
.desktop-publish {
  background: #126b50;
  color: white;
  gap: 6px;
  justify-content: center;
  font-weight: 600;
  height: 38px;
  min-width: 98px;
  border-radius: 10px;
}
.desktop-publish:hover {
  background: #0b583e;
  box-shadow: 0 3px 8px #19644524;
}
.alert {
  position: relative;
  width: 34px;
  height: 38px;
  justify-content: center;
  color: #45574e;
}
.alert:hover,
.identity:hover {
  color: #116e50;
}
.ping,
.sync-state {
  height: 10px;
  width: 10px;
  border-radius: 50%;
  position: absolute;
  background: #ed7651;
  border: 2px solid white;
  right: 4px;
  top: 6px;
}
.sync-state {
  bottom: 0;
  right: 0;
  top: auto;
  background: #d99237;
  width: 12px;
  height: 12px;
}
.sync-state.live {
  background: #2aa879;
}
.identity {
  gap: 10px;
  font-weight: 600;
  max-width: 202px;
  height: 44px;
}
.portrait {
  position: relative;
  flex: none;
}
.rule {
  height: 20px;
  width: 1px;
  background: #e0e6e2;
}
.body-layout {
  align-items: start;
  padding-top: 28px;
  padding-bottom: 52px;
}
.desk-content {
  min-width: 0;
}
.rail {
  position: sticky;
  top: 100px;
  max-height: calc(100vh - 116px);
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #c8d6cf transparent;
  padding: 2px 4px 8px 1px;
}
.navigation,
.channel-menu {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.nav-item,
.channel {
  width: 100%;
  font-size: 15px;
  font-weight: 500;
  gap: 14px;
  padding: 0 16px;
  height: 46px;
  line-height: 1.4;
  color: #485b53;
  border-radius: 11px;
}
.nav-item.selected,
.channel.chosen {
  color: #105f45;
  background: #deefe6;
  box-shadow: inset 3px 0 #168460;
  font-weight: 650;
}
.nav-item:hover,
.channel:hover {
  background-color: #e7eee9;
  color: #165d44;
}
.nav-item.selected:hover,
.channel.chosen:hover {
  background: #daeade;
}
.badge {
  margin-left: auto;
  border-radius: 9px;
  min-width: 19px;
  line-height: 19px;
  background: #ec7351;
  color: white;
  text-align: center;
  font-size: 12px;
  padding: 0 4px;
  font-weight: 600;
}
.channel-menu {
  margin: 19px 0 0;
  padding-top: 19px;
  border-top: 1px solid #dfe6e1;
  gap: 3px;
}
.caption {
  font-weight: 550;
  padding: 0 16px 8px;
  font-size: 13px;
  color: #79877f;
}
.channel {
  font-size: 14px;
  gap: 15px;
  height: 40px;
}
.disconnected {
  margin-bottom: 18px;
  padding: 12px;
  border-radius: 10px;
  color: #754614;
  background: #fff0d5;
  text-align: center;
  font-size: 14px;
}
@media (max-width: 1359px) {
  .brand {
    gap: 6px;
    font-size: 18px;
  }
  .opc {
    font-size: 10px;
    padding: 2px 5px;
  }
  .logo {
    width: 32px;
    height: 32px;
  }
}
@media (max-width: 1190px) {
  .frame {
    padding-inline: 22px;
  }
  .controls {
    gap: 15px;
  }
  .nav-item,
  .channel {
    padding-inline: 13px;
  }
}
@media (max-height: 760px) {
  .nav-item {
    height: 40px;
  }
  .channel {
    height: 34px;
  }
  .channel-menu {
    margin-top: 14px;
    padding-top: 14px;
  }
}
</style>
