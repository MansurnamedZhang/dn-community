<template>
  <view class="topic-filters" @keydown="onKeydown">
    <view class="topic-types" role="group" aria-label="按话题用途筛选">
      <button
        v-for="option in filters.types"
        :key="option.key"
        role="button"
        tabindex="0"
        class="topic-type"
        :data-type="option.key"
        :class="{ selected: option.key === filters.type }"
        :aria-pressed="option.key === filters.type"
        :aria-label="typeLabels[option.key] + '，' + option.count + ' 条话题'"
        @tap="emit('type', option.key)"
      >
        <text>{{ typeLabels[option.key] }}</text>
        <text class="total">{{ option.count }}</text>
      </button>
    </view>
    <view v-if="filters.statuses.length" class="topic-statuses" role="group" aria-label="按话题进度筛选">
      <button
        v-for="option in filters.statuses"
        :key="option.key"
        role="button"
        tabindex="0"
        class="topic-status"
        :data-status="option.key"
        :class="{ selected: option.key === filters.status }"
        :aria-pressed="option.key === filters.status"
        :aria-label="statusLabels[option.key] + '，' + option.count + ' 条话题'"
        @tap="emit('status', option.key)"
      >
        <text>{{ statusLabels[option.key] }}</text>
        <text class="total">{{ option.count }}</text>
      </button>
    </view>
  </view>
</template>
<script setup lang="ts">
import { topicStatusLabels, topicTypeLabels } from '@/lib/topics'
import type { StatusFilter, TopicFilterOptions, TypeFilter } from './useTopicFeed'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

defineProps<{ filters: TopicFilterOptions }>()
const emit = defineEmits<{ type: [type: TypeFilter]; status: [status: StatusFilter] }>()
const typeLabels = { all: '全部话题', ...topicTypeLabels }
const statusLabels = { all: '全部进度', ...topicStatusLabels }
function onKeydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>
<style scoped>
.topic-filters {
  padding: 20rpx 16rpx;
  border-bottom: 1px solid #edf0ed;
}
.topic-types,
.topic-statuses {
  display: flex;
  gap: 4rpx;
}
.topic-type,
.topic-status {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #57695e;
  font-size: 24rpx;
  line-height: 1.45;
  border-radius: 16rpx;
  white-space: nowrap;
}
.topic-type {
  flex: 1;
  flex-direction: column-reverse;
  gap: 2rpx;
  padding: 8rpx 0;
}
.total {
  font-variant-numeric: tabular-nums;
}
.topic-type .total {
  font-size: 30rpx;
  font-weight: 650;
  color: #243f33;
}
.topic-type.selected {
  background: #e7f4ea;
  font-weight: 600;
}
.topic-type.selected,
.topic-type.selected .total {
  color: #126b50;
}
.topic-statuses {
  margin-top: 14rpx;
  flex-wrap: wrap;
  gap: 6rpx;
}
.topic-status {
  flex: auto;
  gap: 7rpx;
  min-height: 60rpx;
  padding: 0 8rpx;
  background: #f5f7f5;
  font-size: 23rpx;
}
.topic-status.selected {
  background: #1c7051;
  color: #fff;
  font-weight: 600;
}
@media screen and (max-width: 374px) {
  .topic-type,
  .topic-status {
    font-size: 12px;
  }
  .topic-status {
    min-height: 30px;
  }
  .topic-type .total {
    font-size: 14px;
  }
}
.topic-type:focus-visible,
.topic-status:focus-visible {
  outline: 2px solid #78bb9d;
  outline-offset: -2px;
}
@media screen and (min-width: 540px) {
  .topic-filters {
    padding: 12px;
  }
  .topic-types,
  .topic-statuses {
    gap: 5px;
    flex-wrap: wrap;
  }
  .topic-type,
  .topic-status {
    flex: auto;
    flex-direction: row;
    font-size: 13px;
    border-radius: 8px;
    gap: 5px;
    padding: 5px 7px;
    min-height: 32px;
  }
  .topic-type .total {
    font-size: 12px;
    color: #64776b;
  }
  .topic-statuses {
    margin-top: 9px;
  }
  .topic-status {
    flex: none;
    min-height: 28px;
    font-size: 12px;
    padding: 4px 10px;
  }
  .topic-type:hover,
  .topic-status:not(.selected):hover {
    background: #eef6ef;
    color: #126b50;
  }
}
@media screen and (min-width: 960px) {
  .topic-filters {
    padding: 0;
    border: 0;
  }
  .topic-type {
    flex: none;
  }
}
</style>
