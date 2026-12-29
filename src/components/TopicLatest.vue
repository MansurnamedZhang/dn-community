<template>
  <view class="topic-latest">
    <text class="progress-label">最新进度</text>
    <text class="summary">{{ note }}</text>
  </view>
</template>
<script setup lang="ts">
defineProps<{ note: string }>()
</script>
<style scoped>
.topic-latest {
  display: flex;
  align-items: baseline;
  gap: 9px;
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #f2f7f2;
  color: #41594b;
  font-size: 13px;
  line-height: 1.6;
}
.progress-label {
  flex: none;
  color: #166849;
  font-size: 12px;
  font-weight: 600;
}
.summary {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
