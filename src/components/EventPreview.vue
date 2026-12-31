<script setup lang="ts">
import { computed } from 'vue'
import type { EventBlock } from '@/lib/model'
import { member } from '@/lib/store'
import { blockNames, editorKey } from '@/lib/eventTemplates'

const props = defineProps<{
  title: string
  body: string
  category: string
  templateName: string
  location: string
  starts: string
  ends: string
  deadline: string
  fee: string
  capacity: string
  blocks: EventBlock[]
  photos: string[]
  summary: string
  questions: string[]
}>()
const emit = defineEmits<{ close: [] }>()
const gallery = computed(() =>
  props.photos.filter(
    (src, i) => src && (!i || !props.blocks.some((b) => b.type === 'image' && b.image === i)),
  ),
)
</script>
<template>
  <view class="panel event-preview" @keydown="editorKey">
    <view class="between preview-bar">
      <text class="preview-caption">活动预览 · {{ templateName }}</text>
      <button role="button" tabindex="0" class="close-preview" @tap="emit('close')">返回编辑</button>
    </view>
    <image v-if="gallery.length" class="preview-cover" :src="gallery[0]" mode="aspectFill" webp />
    <view class="preview-name">{{ title.trim() || '活动名称' }}</view>
    <view class="facts">
      <text>{{ category }} · {{ capacity }} 人 · {{ fee }}</text>
      <view class="preview-time">
        <text>{{ starts }}</text>
        <text>至 {{ ends }}（北京）</text>
      </view>
      <text>{{ location || '地点待填写' }}</text>
    </view>
    <view class="prose">{{ body }}</view>
    <image
      v-for="photo in gallery.slice(1)"
      :key="photo"
      class="inline-photo"
      :src="photo"
      mode="widthFix"
      webp
    />
    <view v-for="(block, i) in blocks" :key="i" class="prose" :class="'story-' + block.type">
      <view v-if="block.title" class="subheading">{{ block.title }}</view>
      <view v-else-if="block.type === 'guest'" class="subheading">
        {{ block.memberId ? member(block.memberId).name : '待选择嘉宾' }}
      </view>
      <view
        v-else-if="block.type !== 'image' && block.type !== 'text' && block.type !== 'quote'"
        class="subheading"
      >
        {{ blockNames[block.type] }}
      </view>
      <template v-if="block.type === 'image'">
        <image
          v-if="block.image !== undefined && photos[block.image]"
          class="inline-photo"
          :src="photos[block.image]"
          mode="widthFix"
          webp
        />
        <text v-else>待添加图片</text>
      </template>
      <view v-if="block.type === 'list' || block.type === 'checklist'">
        <view v-for="(line, j) in (block.text || '').split('\n')" :key="j">
          {{ block.type === 'list' ? '· ' : '□ ' }}{{ line }}
        </view>
      </view>
      <view v-else-if="block.text">{{ block.text }}</view>
      <view v-if="block.url" class="address">{{ block.url }}</view>
      <view v-if="block.point" class="address">集合点 · {{ block.point }}</view>
      <view v-for="(item, j) in block.items" :key="j" class="pair">
        <text class="address">{{ item.label }}</text>
        <view>{{ item.text }}</view>
      </view>
    </view>
    <view class="facts">
      <text>{{ summary }}</text>
      <view class="preview-time">
        <text>报名截止</text>
        <text class="preview-deadline">{{ deadline }}</text>
      </view>
      <text v-for="(question, i) in questions" :key="i">{{ i + 1 }}. {{ question }}</text>
    </view>
  </view>
</template>
<style scoped>
.event-preview {
  max-width: 740px;
  margin: 24rpx auto;
  padding: 20px;
  overflow-wrap: anywhere;
  line-height: 1.8;
  font-size: 15px;
}
.preview-bar {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #fff;
  gap: 8px;
  padding: 8px 0;
}
/* #ifdef H5 */
.preview-bar {
  top: var(--window-top, 0px);
}
@media (min-width: 960px) {
  .preview-bar {
    top: 72px;
  }
}
/* #endif */
.preview-caption,
.close-preview,
.address {
  color: #126b50;
  font-weight: 600;
  font-size: 14px;
}
.close-preview {
  flex: none;
  background: #eaf4ec;
  border-radius: 24px;
  padding: 7px 14px;
}
.preview-cover,
.inline-photo {
  display: block;
  width: 100%;
  border-radius: 12px;
  margin-top: 16px;
}
.preview-cover {
  height: 200px;
}
.preview-name {
  font-size: 23px;
  font-weight: 700;
  margin-top: 16px;
  line-height: 1.45;
}
.facts,
.story-tips,
.story-cost {
  background: #f3f7f4;
  padding: 14px 16px;
  border-radius: 12px;
  color: #42594c;
  font-size: 14px;
  margin: 16px 0;
}
.facts {
  display: flex;
  flex-direction: column;
}
.preview-time {
  display: flex;
  flex-wrap: wrap;
  column-gap: 6px;
  white-space: nowrap;
}
.prose,
.pair {
  white-space: pre-wrap;
  margin-top: 16px;
}
.subheading {
  font-size: 17px;
  font-weight: 650;
  margin-bottom: 4px;
}
.story-quote {
  padding-left: 14px;
  border-left: 3px solid #4d9378;
  color: #416654;
}
</style>
