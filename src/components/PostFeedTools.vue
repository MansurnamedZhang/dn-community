<template>
  <view class="feed-tools" :class="{ folded: hideFilters }" @keydown="onKeydown">
    <template v-if="!hideFilters">
      <view v-if="filters.mode === 2" class="choices relations" role="group" aria-label="按参与方式筛选">
        <button
          v-for="r in relations"
          :key="r.key"
          class="choice"
          role="button"
          tabindex="0"
          :class="{ selected: filters.relation === r.key }"
          :aria-pressed="filters.relation === r.key"
          @tap="emit('relation', r.key)"
        >
          {{ r.name }}
        </button>
      </view>
      <view class="choices order" role="group" aria-label="列表排序">
        <button
          v-for="o in orders"
          :key="o.key"
          class="choice"
          role="button"
          tabindex="0"
          :class="{ sorted: filters.order === o.key }"
          :aria-pressed="filters.order === o.key"
          @tap="emit('order', o.key)"
        >
          {{ o.name }}
        </button>
      </view>
      <view v-if="filters.order === 'waiting'" class="explain">
        还没人回复的求助和招募，较早发布的排在前面
      </view>
      <view v-if="filters.order === 'progress'" class="explain">按最近回复、小结或进度更新时间排列</view>
      <TopicFilters
        v-if="filters.mode === 0"
        :filters="filters"
        @type="emit('type', $event)"
        @status="emit('status', $event)"
      />
    </template>
    <button
      v-if="visible && filters.pending"
      class="pending"
      role="button"
      tabindex="0"
      @tap="emit('refresh')"
    >
      查看 {{ filters.pending }} 条新内容
    </button>
    <button
      v-if="filters.pinCount"
      class="pins"
      role="button"
      tabindex="0"
      :aria-expanded="!filters.collapsed"
      @tap="emit('fold')"
    >
      <text>置顶话题 · {{ filters.pinCount }}</text>
      <text class="pin-link">{{ filters.collapsed ? '查看全部置顶' : '收起置顶' }}</text>
    </button>
    <view v-if="empty" class="empty">
      <view v-if="empty.filtered">
        暂无符合筛选条件的{{ filters.mode === 2 ? '内容' : filters.mode === 1 ? '动态' : '话题' }}
      </view>
      <view v-else>
        {{ filters.mode === 2 ? '还没有参与讨论' : filters.mode === 1 ? '还没有动态' : '还没有话题' }}
      </view>
      <view class="alternatives">
        <button
          class="alternative"
          v-if="filters.status !== 'all'"
          role="button"
          tabindex="0"
          @tap="emit('status', 'all')"
        >
          查看全部进度
        </button>
        <button class="alternative" v-if="empty.filtered" role="button" tabindex="0" @tap="emit('clear')">
          清除筛选
        </button>
        <button class="alternative" v-if="empty.topics" role="button" tabindex="0" @tap="emit('switch', 0)">
          看看 {{ empty.topics }} 条话题
        </button>
        <button class="alternative" v-if="empty.notes" role="button" tabindex="0" @tap="emit('switch', 1)">
          看看 {{ empty.notes }} 条动态
        </button>
        <button class="alternative" v-if="!empty.filtered" role="button" tabindex="0" @tap="emit('write')">
          {{ filters.mode === 2 ? '发布' : filters.mode === 1 ? '分享第一条动态' : '发起话题' }}
        </button>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, watch } from 'vue'
import { usePhotoVisibility } from '@/lib/photoVisibility'
import TopicFilters from './TopicFilters.vue'
import type {
  EmptyOptions,
  Participation,
  PostOrder,
  StatusFilter,
  TopicFilterOptions,
  TypeFilter,
} from './useTopicFeed'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ filters: TopicFilterOptions; empty?: EmptyOptions; hideFilters?: boolean }>()
const emit = defineEmits<{
  type: [type: TypeFilter]
  status: [status: StatusFilter]
  order: [order: PostOrder]
  relation: [relation: Participation]
  switch: [mode: number]
  fold: []
  reading: [away: boolean]
  refresh: []
  clear: []
  write: []
}>()
const { visible } = usePhotoVisibility('.feed-tools', false)
watch(visible, (shown) => emit('reading', !shown))
const relationChoices = [
  { key: 'all', name: '全部' },
  { key: 'mine', name: '我发的' },
  { key: 'replied', name: '我回复的' },
  { key: 'followed', name: '我关注的' },
] as const
const orderChoices = [
  { key: 'latest', name: '最新发布' },
  { key: 'waiting', name: '待回应' },
  { key: 'progress', name: '最近进展' },
  { key: 'popular', name: '热门讨论' },
] as const
const relations = computed(() =>
  relationChoices.filter((r) => props.filters.canFollow || r.key !== 'followed'),
)
const orders = computed(() =>
  orderChoices.filter((o) => props.filters.mode === 0 || o.key === 'latest' || o.key === 'popular'),
)
function onKeydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>
<style scoped>
.feed-tools {
  padding: 10px 10px 0;
  border-bottom: 1px solid #edf0ed;
}
.choices,
.alternatives,
.pins {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.choice {
  flex: 1 0 auto;
  padding: 7px 4px;
  font-size: 12px;
  border-radius: 8px;
  color: #5b6e64;
}
.order {
  margin-bottom: 10px;
  background: #f3f6f3;
  padding: 3px;
  border-radius: 11px;
}
.relations {
  margin-bottom: 5px;
}
.sorted,
.selected,
.choice:hover {
  background: #eaf4ed;
  color: #126b50;
  font-weight: 600;
}
.order .choice.sorted {
  background: #fff;
  color: #0c6749;
  box-shadow: 0 1px 4px #1b50341a;
}
.selected {
  background: #1c7051;
  color: white;
}
.explain {
  margin: 0 4px 9px;
  font-size: 12px;
  color: #64766d;
}
.pending {
  width: 100%;
  color: #146c4c;
  background: #edf8f0;
  border-radius: 8px;
  margin-bottom: 10px;
  padding: 8px;
  font-size: 13px;
}
.pins {
  width: 100%;
  padding: 8px 11px;
  justify-content: space-between;
  margin-bottom: 9px;
  background: #f3f7ee;
  color: #38624e;
  font-size: 13px;
  font-weight: 600;
  border-radius: 9px;
}
.pin-link {
  font-weight: 400;
  font-size: 12px;
}
.empty {
  padding: 36px 6px;
  font-size: 14px;
}
.alternatives {
  justify-content: center;
  margin-top: 12px;
  gap: 8px;
}
.alternative {
  color: #126b50;
  font-size: 13px;
  padding: 8px 12px;
  background: #eaf4ed;
  border-radius: 10px;
}
/* #ifdef H5 */
.dn-mobile .feed-tools {
  padding: 0 12px;
  font-size: 13px;
}
.dn-mobile .feed-tools.folded {
  /* Keep the reading sentinel observable while sorting controls are collapsed. */
  min-height: 1px;
  border-bottom: 0;
}
.dn-mobile .folded > :first-child {
  margin-top: 12px;
}
.dn-mobile .feed-tools .choice {
  font-size: 13px;
  min-height: 44px;
}
button:focus-visible {
  outline: 2px solid #78bb9d;
  outline-offset: -2px;
}
/* #endif */
@media screen and (min-width: 540px) {
  .feed-tools {
    padding: 13px 18px 0;
  }
  .order {
    width: fit-content;
    max-width: 100%;
  }
  .choice {
    flex: none;
    padding: 6px 11px;
    font-size: 13px;
  }
}
@media screen and (min-width: 1191px) {
  .feed-tools {
    padding: 14px 26px 0;
  }
}
</style>
