<template>
  <view class="finder" @keydown.esc.stop="close">
    <view v-if="open" class="dismiss" @tap="close" />
    <view class="searchbox" :class="{ open }">
      <button v-bind="keyboardButton" class="icon-button" aria-label="搜索社区" @tap="focusSearch">
        <WebIcon name="search" :size="18" />
      </button>
      <input
        class="query"
        v-model="query"
        :focus="open"
        aria-label="搜索活动、话题、橱窗或成员"
        placeholder="搜索活动、话题、橱窗或成员"
        confirm-type="search"
        @focus="open = true"
        @confirm="pick()"
        @keydown.up.prevent="move(-1)"
        @keydown.down.prevent="move(1)"
      />
      <button v-bind="keyboardButton" v-if="open" aria-label="关闭搜索" class="icon-button" @tap="close">
        <WebIcon name="x" :size="16" />
      </button>
      <text v-else class="key">Ctrl K</text>
    </view>
    <view v-if="open" class="results">
      <view class="scopes">
        <button
          v-bind="keyboardButton"
          v-for="type in scopes"
          :key="type"
          :class="{ selected: type === scope }"
          @tap="scope = type"
        >
          {{ type }}
        </button>
      </view>
      <view class="matches">
        <view v-if="!query.trim()" class="hint">按标题、地点、作者或成员技能查找</view>
        <view v-else-if="!rows.length" class="hint">没有匹配结果，换个关键词试试</view>
        <button
          v-bind="keyboardButton"
          v-for="(item, index) in rows"
          :key="item.type + item.id"
          class="hit"
          :class="{ active: index === position }"
          @tap="pick(index)"
        >
          <text class="type">{{ item.type }}</text>
          <view class="copy">
            <view class="cut">{{ item.text }}</view>
            <view class="meta cut">{{ item.subtitle }}</view>
          </view>
          <WebIcon v-if="index === position" name="corner-down-left" color="#86958d" :size="16" />
        </button>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import { state, detail, person, member, eventTime } from '@/lib/store'
import { matches } from '@/lib/events'
import { priceLabel } from '@/lib/money'
import { memberMatches } from '@/lib/webPeople'
import { badgeLabel, identityText } from '@/lib/memberBadges'
import WebIcon from './WebIcon.vue'
const open = ref(false)
const query = ref('')
const scopes = ['全部', '活动', '话题', '动态', '橱窗', '成员']
const labels = { event: '活动', topic: '话题', note: '动态' }
const scope = ref('全部')
const position = ref(0)
const rows = computed(() => {
  const term = query.value.trim()
  if (!term) return []
  const items = state.entries
    .filter((e) => matches(e, term))
    .map((e) => ({
      id: e.id,
      type: labels[e.kind],
      text: e.title || e.body || '图片分享',
      subtitle:
        identityText(member(e.authorId)) +
        ' · ' +
        (e.kind === 'event' ? eventTime(e.startsAt!) + ' ' + e.location : e.category) +
        (e.feeFen ? ' · ' + priceLabel(e.feeFen) + '/人' : ''),
    }))
  const listings = state.listings
    .filter((e) => e.status === 'active' && matches(e, term))
    .map((e) => ({
      id: e.id,
      type: '橱窗',
      text: e.title,
      subtitle: [identityText(member(e.authorId)), e.category, priceLabel(e.priceFen)].join(' · '),
    }))
  const people = state.members
    .filter((m) => m.active && memberMatches(m, term))
    .map((m) => ({
      id: m.id,
      type: '成员',
      text: m.name,
      subtitle: [badgeLabel(m), ...m.tags].filter(Boolean).join(' · ') || m.bio || '社区成员',
    }))
  return [...items, ...listings, ...people].filter((r) => scope.value === '全部' || r.type === scope.value)
})
watch(rows, (items, previous) => {
  // Keep the highlighted hit stable when a live update changes the order.
  const old = previous[position.value]
  const index = old ? items.findIndex((hit) => hit.id === old.id && hit.type === old.type) : -1
  position.value = index < 0 ? 0 : index
})
watch([query, scope], () => {
  position.value = 0
})
function focusSearch() {
  open.value = true
  document.querySelector<HTMLInputElement>('.finder input')?.focus()
}
function close() {
  open.value = false
  query.value = ''
  scope.value = '全部'
  document.querySelector<HTMLInputElement>('.finder input')?.blur()
}
function move(by: number) {
  if (!rows.value.length) return
  position.value = (position.value + by + rows.value.length) % rows.value.length
  void nextTick(() => document.querySelector('.finder .hit.active')?.scrollIntoView({ block: 'nearest' }))
}
function pick(i = position.value) {
  const row = rows.value[i]
  if (!row) return
  close()
  if (row.type === '成员') person(row.id)
  else detail(row.id)
}
function shortcut(e: KeyboardEvent) {
  const stack = getCurrentPages()
  if (stack[stack.length - 1]?.route !== 'pages/index') return
  if (e.key === 'Escape' && open.value) close()
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    focusSearch()
  }
}
onMounted(() => window.addEventListener('keydown', shortcut))
onHide(close)
onUnmounted(() => window.removeEventListener('keydown', shortcut))
</script>
<style scoped>
.finder {
  position: relative;
  width: min(44%, 460px);
  min-width: 268px;
  z-index: 2;
}
.dismiss {
  position: fixed;
  inset: 0;
  background: #102c2314;
}
.searchbox,
.hit,
.scopes,
.icon-button {
  display: flex;
  align-items: center;
}
.searchbox {
  position: relative;
  z-index: 1;
  background: #f4f6f5;
  border: 1px solid #eaf0ec;
  height: 40px;
  border-radius: 12px;
  color: #76847c;
}
.searchbox.open {
  background: white;
  border-color: #60a891;
  box-shadow: 0 0 0 3px #def0e8;
}
.icon-button {
  width: 42px;
  height: 38px;
  justify-content: center;
  flex: none;
}
.query {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  color: #192d26;
  height: 100%;
  background: transparent;
}
.key {
  border-radius: 5px;
  border: 1px solid #dce3df;
  color: #77877f;
  font-size: 11px;
  padding: 0 6px;
  line-height: 19px;
  margin: 0 10px;
  background: white;
}
.results {
  position: absolute;
  top: 50px;
  left: 0;
  width: max(100%, 420px);
  background: white;
  padding: 12px;
  border: 1px solid #e5eae7;
  box-shadow: 0 12px 40px #112e231c;
  border-radius: 16px;
}
.scopes {
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid #edf0ee;
}
.scopes button,
.type {
  color: #687a70;
  font-size: 13px;
  border-radius: 7px;
  padding: 5px 12px;
}
.scopes button:hover,
.hit:hover,
.active {
  background: #f2f7f4;
}
.scopes .selected,
.type {
  color: #126b50;
  background: #eaf5ed;
}
.type {
  flex: none;
  padding: 3px 7px;
  font-size: 12px;
}
.hit {
  width: 100%;
  text-align: left;
  gap: 12px;
  padding: 10px;
  border-radius: 8px;
}
.matches {
  max-height: min(440px, 60vh);
  overflow-y: auto;
  padding-top: 6px;
}
.hint {
  padding: 24px 10px;
  text-align: center;
  color: #63736c;
  font-size: 14px;
}
.copy {
  min-width: 0;
  flex: 1;
  font-weight: 550;
  font-size: 14px;
}
.meta {
  font-size: 12px;
  color: #72827a;
  font-weight: 400;
  margin-top: 3px;
}
</style>
