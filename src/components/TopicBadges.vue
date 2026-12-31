<template>
  <view class="topic-badges">
    <text v-if="topic.pinnedAt" class="topic-pin">置顶</text>
    <text class="topic-kind">{{ topicTypeLabels[topic.type] }}</text>
    <view v-if="topic.status" class="topic-state" :class="{ done: !topic.open }">
      <view class="marker" />
      {{ topicStatusLabels[topic.status] }}
    </view>
    <text v-if="topic.accepted" class="outcome">已采纳回答</text>
    <text v-if="topic.assigned && topic.open" class="outcome">已认领</text>
    <text v-if="topic.responses && topic.type === 'recruit'" class="reach">
      {{ topic.responses }} 人感兴趣
    </text>
    <text v-if="topic.responses && topic.type === 'feedback'" class="reach">
      {{ topic.responses }} 人也遇到
    </text>
    <text v-if="topic.following" class="following">已关注</text>
  </view>
</template>
<script setup lang="ts">
import type { TopicPreview } from './useTopicFeed'
import { topicStatusLabels, topicTypeLabels } from '@/lib/topics'
defineProps<{ topic: TopicPreview }>()
</script>
<style scoped>
.topic-badges,
.topic-state {
  display: flex;
  align-items: center;
}
.topic-badges {
  flex-wrap: wrap;
  gap: 7px;
  margin: 12px 0 -5px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}
.outcome,
.topic-pin,
.topic-kind,
.topic-state {
  padding: 2px 8px;
  border-radius: 6px;
}
.topic-pin {
  color: #fff;
  background: #186749;
}
.topic-kind {
  color: #38624e;
  background: #eef5ef;
}
.topic-state {
  gap: 5px;
  color: #885019;
  background: #fff4e1;
}
.outcome {
  background: #e3f4e9;
  color: #0e6847;
}
.reach,
.following {
  font-weight: 500;
  color: #536e60;
}
.following {
  margin-left: auto;
  color: #167450;
}
.marker {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.done {
  color: #5b6a61;
  background: #f2f4f2;
}
</style>
