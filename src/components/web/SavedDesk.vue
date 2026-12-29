<template>
  <view class="saved-desk">
    <view class="title">收藏夹</view>
    <view class="description">仅保存在当前浏览器，按收藏时间排序。</view>
    <view class="panel collection">
      <view class="tabs row">
        <button
          v-bind="keyboardButton"
          v-for="(label, i) in ['全部', '活动', '话题', '动态']"
          :key="label"
          :class="{ active: filter === i }"
          @tap="filter = i"
        >
          {{ label }}
        </button>
      </view>
      <template v-for="(item, i) in items" :key="item.id">
        <view v-if="item.kind === 'event'" class="row saved-event">
          <button v-bind="keyboardButton" class="row open-event" @tap="detail(item.id)">
            <view class="thumb">
              <SmartCover :src="cover(item)" :eager="i < 4" />
            </view>
            <view class="words">
              <view class="meta">
                {{ eventTime(item.startsAt!) }} · {{ status(item) }}
                <text v-if="item.feeFen">· {{ priceLabel(item.feeFen) }}/人</text>
              </view>
              <view class="section-title cut">{{ item.title }}</view>
              <view class="hint cut">{{ item.location }}</view>
            </view>
          </button>
          <view class="row event-actions">
            <button
              v-bind="keyboardButton"
              class="remove row"
              aria-label="取消收藏"
              @tap="toggleSaved(item.id)"
            >
              <WebIcon name="bookmark-check" :size="18" />
              已收藏
            </button>
            <ShareTrigger :item="item" />
          </view>
        </view>
        <StoryItem
          v-else
          :item="item"
          :comments="repliesByEntry.get(item.id) || []"
          @filter="emit('filter', $event)"
        />
      </template>
      <view v-if="!items.length" class="empty">
        <WebIcon name="bookmark" :size="32" color="#5e8977" />
        <view>还没有收藏{{ ['内容', '活动', '话题', '动态'][filter] }}</view>
        <button v-bind="keyboardButton" @tap="emit('navigate', filter === 1 ? 'events' : 'community')">
          {{ filter === 1 ? '浏览活动' : '去社区看看' }}
        </button>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref } from 'vue'
import { state, detail, eventTime } from '@/lib/store'
import { priceLabel } from '@/lib/money'
import { cover, status } from '@/lib/events'
import { saved, toggleSaved } from '@/lib/webSaved'
import ShareTrigger from '@/components/ShareTrigger.vue'
import { repliesByEntry } from '@/lib/webReplies'
import WebIcon from './WebIcon.vue'
import StoryItem from './StoryItem.vue'
import SmartCover from '../SmartCover.vue'
const emit = defineEmits<{ navigate: [tab: string]; filter: [name: string] }>()
const filter = ref(0)
const items = computed(() => {
  const entries = new Map(state.entries.filter((e) => !e.hidden).map((e) => [e.id, e]))
  return saved.value.flatMap((id) => {
    const item = entries.get(id)
    return item && (!filter.value || item.kind === ['', 'event', 'topic', 'note'][filter.value]) ? [item] : []
  })
})
</script>
<style scoped>
.title {
  font-size: 26px;
}
.description {
  margin: 6px 0 22px;
  font-size: 14px;
  color: #73837a;
}
.collection {
  padding: 0;
  overflow: hidden;
}
.tabs {
  gap: 30px;
  padding: 0 26px;
  border-bottom: 1px solid #e6ece7;
}
.tabs button {
  height: 58px;
  display: flex;
  align-items: center;
  color: #68796f;
  font-size: 15px;
  border-radius: 0;
}
.tabs .active {
  box-shadow: inset 0 -3px #126b50;
  color: #126b50;
  font-weight: 650;
}
.saved-event {
  padding: 21px 26px;
  gap: 18px;
  border-bottom: 1px solid #e9edea;
}
.open-event {
  min-width: 0;
  flex: 1;
  text-align: left;
  gap: 18px;
}
.thumb {
  overflow: hidden;
  width: 140px;
  height: 94px;
  border-radius: 10px;
  flex: none;
}
.words {
  min-width: 0;
}
.meta,
.remove,
.empty button {
  color: #126b50;
  font-size: 14px;
}
.section-title {
  margin: 6px 0;
  font-size: 18px;
}
.event-actions {
  flex: none;
  gap: 24px;
}
.remove {
  gap: 6px;
  font-size: 13px;
}
.empty {
  padding: 80px 0;
  line-height: 2;
  font-size: 15px;
}
.empty button {
  margin: 12px auto;
}
@media (max-width: 680px) {
  .title {
    font-size: 21px;
  }
  .tabs {
    gap: 0;
    justify-content: space-between;
    padding: 0 18px;
  }
  .tabs button {
    font-size: 14px;
    height: 46px;
  }
  .description {
    font-size: 13px;
    margin-bottom: 15px;
  }
  .saved-event,
  .open-event {
    gap: 9px;
  }
  .saved-event {
    padding: 16px;
  }
  .thumb {
    width: 64px;
    height: 64px;
  }
  .meta,
  .remove,
  .hint {
    font-size: 12px;
  }
  .section-title {
    font-size: 15px;
  }
  .event-actions {
    flex-direction: column;
    gap: 2px;
  }
}
</style>
