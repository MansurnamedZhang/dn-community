<template>
  <view class="event-story">
    <view v-for="(block, i) in blocks" :key="i" class="story-block" :class="'block-' + block.type">
      <view v-if="block.heading" class="block-title">{{ block.heading }}</view>
      <template v-if="block.type === 'image'">
        <PhotoGallery v-if="block.photo" :urls="block.photo" detail />
        <view v-else class="hint">这张图片暂不可见</view>
      </template>
      <template v-if="block.type === 'guest'">
        <button
          v-if="block.guest"
          class="row guest-profile"
          role="button"
          tabindex="0"
          @keydown="press"
          @tap="person(block.guest.id)"
        >
          <Avatar :user="block.guest" :size="80" />
          <view class="guest-name"><MemberName :user="block.guest" wrap /></view>
          <DnIcon name="chevron-right" color="green" :size="30" />
        </button>
        <view v-else class="hint">这位嘉宾的资料暂不可见</view>
      </template>
      <view v-if="block.type === 'agenda'" class="timeline">
        <view v-for="(row, j) in block.items" :key="j" class="agenda-item">
          <view class="agenda-time">{{ row.label }}</view>
          <text class="agenda-detail" user-select>{{ row.text }}</text>
        </view>
      </view>
      <view v-else-if="block.type === 'faq'">
        <view v-for="(row, j) in block.items" :key="j" class="faq-item">
          <button
            class="between faq-question"
            role="button"
            tabindex="0"
            :aria-expanded="!!selected[i + '-' + j]"
            @keydown="press"
            @tap="toggle(i, j)"
          >
            <text>{{ row.label }}</text>
            <view class="caret" :class="{ open: selected[i + '-' + j] }">
              <DnIcon name="chevron-right" color="green" :size="28" />
            </view>
          </button>
          <view v-if="selected[i + '-' + j]" class="faq-answer">
            <text user-select>{{ row.text }}</text>
          </view>
        </view>
      </view>
      <template v-else-if="block.lines">
        <view v-for="(line, j) in block.lines" :key="j">
          <button
            v-if="block.type === 'checklist'"
            class="row checklist-item"
            role="checkbox"
            tabindex="0"
            :aria-checked="!!selected[i + '-' + j]"
            @keydown="press"
            @tap="toggle(i, j)"
          >
            <view class="tick" :class="{ done: selected[i + '-' + j] }">
              <DnIcon v-if="selected[i + '-' + j]" name="check" color="white" :size="26" />
            </view>
            <text>{{ line }}</text>
          </button>
          <view v-else class="list-item">
            <text user-select>{{ line }}</text>
          </view>
        </view>
      </template>
      <view v-else-if="block.text" class="block-text">
        <text user-select>{{ block.text }}</text>
      </view>
      <view v-if="block.url" class="url">
        <text user-select>{{ block.url }}</text>
      </view>
      <button
        v-if="block.type === 'place' && block.point"
        class="row copy-block open-map"
        role="button"
        tabindex="0"
        @tap="openPoint(block.point)"
        @keydown="press"
      >
        <DnIcon name="map-pin" color="green" :size="30" />
        <!-- #ifdef H5 -->
        在高德地图查看集合点
        <!-- #endif -->
        <!-- #ifdef MP-WEIXIN -->
        打开集合点地图
        <!-- #endif -->
      </button>
      <button
        v-if="block.copy"
        class="row copy-block"
        role="button"
        tabindex="0"
        @keydown="press"
        @tap="copy(block.copy)"
      >
        <DnIcon :name="block.url ? 'link' : 'map-pin'" color="green" :size="30" />
        {{ block.url ? '复制链接' : '复制地址' }}
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { meetingPoint, type EventBlock, type EventProgram } from '@/lib/model'
import { member, person, toast } from '@/lib/store'
import Avatar from './Avatar.vue'
import MemberName from './MemberName.vue'
import DnIcon from './Icon.vue'
import PhotoGallery from './PhotoGallery.vue'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ program: EventProgram; images: string[] }>()
const headings: Partial<Record<EventBlock['type'], string>> = {
  agenda: '活动流程',
  guest: '分享嘉宾',
  tips: '温馨提示',
  cost: '费用说明',
  place: '到达指引',
  link: '相关链接',
  faq: '常见问题',
  checklist: '行前清单',
}
const blocks = computed(() =>
  props.program.blocks.map((block) => {
    const src = block.type === 'image' && block.image !== undefined && props.images[block.image]
    const guest = block.type === 'guest' && block.memberId ? member(block.memberId) : undefined
    // Display the destination before copying. Never open arbitrary links in a web-view.
    const url =
      (block.type === 'link' || block.type === 'place') &&
      block.url &&
      /^https:\/\/[^\s\\/?#@]+(?:[/?#][^\s\\]*)?$/i.test(block.url)
        ? block.url
        : ''
    return {
      ...block,
      heading: block.title || headings[block.type],
      photo: src ? [src] : undefined,
      guest: guest?.active ? guest : undefined,
      lines:
        block.type === 'list' || block.type === 'checklist'
          ? block.text
              ?.split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      url,
      copy: url || (block.type === 'place' ? block.text : ''),
    }
  }),
)

const selected = ref<Record<string, boolean>>({})
function toggle(i: number, j: number) {
  const key = i + '-' + j
  selected.value[key] = !selected.value[key]
}
function copy(data: string) {
  uni.setClipboardData({ data, fail: () => toast('请长按文字手动复制') })
}
function openPoint(point: string) {
  const coords = meetingPoint(point)
  if (!coords) return toast('请复制文字地址查看')
  // Send only the marker requested by the reader. No member data or session URL.
  // #ifdef H5
  const position = coords.longitude + ',' + coords.latitude
  window.open(
    'https://uri.amap.com/marker?position=' + position + '&name=' + encodeURIComponent('集合点'),
    '_blank',
    'noopener,noreferrer',
  )
  // #endif
  // #ifdef MP-WEIXIN
  uni.openLocation({ ...coords, name: '集合点', scale: 17, fail: () => toast('地图未打开，可复制地址查询') })
  // #endif
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>

<style scoped>
.event-story {
  font-size: 30rpx;
  color: #30493d;
  line-height: 1.75;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.story-block {
  margin-top: 1.55em;
}
.block-text,
.agenda-detail,
.faq-answer {
  white-space: pre-wrap;
}
.block-title,
.block-heading {
  font-size: 1.15em;
  font-weight: 650;
  color: #183629;
  line-height: 1.5;
}
.block-title:not(:last-child) {
  margin-bottom: 0.6em;
}
.block-heading .block-title {
  font-size: inherit;
}
.block-heading + .story-block,
.block-guest + .block-guest {
  margin-top: 0.7em;
}
.block-quote {
  border-left: 3px solid #73aa90;
  padding: 0.15em 1em;
  color: #26684e;
  font-size: 1.08em;
}
.block-tips,
.block-cost,
.block-place,
.block-link {
  background: #f3f7f3;
  border-radius: 12px;
  padding: 1em 1.1em;
}
.block-tips,
.block-cost {
  background: #fff6e8;
  color: #754a18;
}
.block-image .block-text {
  margin-top: 0.6em;
  color: #62746b;
  text-align: center;
  font-size: 0.86em;
}
.guest-profile,
.faq-question,
.checklist-item {
  width: 100%;
  text-align: left;
  gap: 0.75em;
}
.guest-profile {
  color: #146848;
  font-weight: 600;
  margin-bottom: 0.45em;
}
.guest-name {
  flex: 1;
  min-width: 0;
}
.agenda-item {
  position: relative;
  padding: 0 0 1.3em 1.3em;
  margin-left: 0.38em;
}
.agenda-item:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 0.85em;
  left: 0;
  height: 100%;
  width: 1px;
  background: #c3ddd0;
}
.agenda-item::after {
  content: '';
  position: absolute;
  top: 0.85em;
  left: 0;
  width: 0.56em;
  height: 0.56em;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: #1e8059;
  box-shadow: 0 0 0 4px #e8f5ec;
}
.agenda-item:last-child {
  padding-bottom: 0;
}
.agenda-time,
.copy-block {
  color: #126b50;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.url {
  font-size: 0.89em;
  color: #52695f;
  word-break: break-all;
}
.copy-block {
  margin-top: 0.5em;
  gap: 0.4em;
  min-height: 2.4em;
  font-size: 0.9em;
}
.faq-item {
  border-bottom: 1px solid #e2ede6;
}
.faq-question {
  min-height: 3em;
  padding: 0.65em 0;
  font-weight: 550;
}
.faq-answer {
  color: #536a5f;
  padding-bottom: 0.9em;
}
.caret {
  flex: none;
  transition: transform 0.15s;
}
.open {
  transform: rotate(90deg);
}
.list-item {
  display: flex;
  margin-top: 0.5em;
}
.list-item::before {
  content: '';
  flex: none;
  margin: 0.68em 0.8em 0 0.2em;
  height: 0.4em;
  width: 0.4em;
  border-radius: 50%;
  background: #398b67;
}
.checklist-item {
  padding: 0.4em 0;
}
.tick {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 1.2em;
  height: 1.2em;
  border: 1px solid #9fb5a9;
  border-radius: 5px;
}
.tick.done {
  background: #167450;
  border-color: #167450;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .event-story {
    font-size: 16px;
  }
  .agenda-item {
    display: grid;
    grid-template-columns: 24% 1fr;
    gap: 16px;
  }
  .block-title {
    font-size: 20px;
  }
  .faq-question:hover,
  .checklist-item:hover,
  .copy-block:hover {
    color: #168559;
  }
}
/* #endif */
</style>
