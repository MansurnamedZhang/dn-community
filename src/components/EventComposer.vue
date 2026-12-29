<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EventBlock } from '@/lib/model'
import { blockNames, editorKey } from '@/lib/eventTemplates'
import { state } from '@/lib/store'

const props = defineProps<{ blocks: EventBlock[]; photos: string[] }>()
const emit = defineEmits<{ change: [blocks: EventBlock[]] }>()
const adding = ref(false)
const types = Object.keys(blockNames) as EventBlock['type'][]
const guests = computed(() => state.members.filter((user) => user.active))
const guestNames = computed(() => guests.value.map((user) => user.name))
function guestIndex(id?: string) {
  return guests.value.findIndex((member) => member.id === id)
}
const blankRow = () => ({ label: '', text: '' })

function valueOfInput(event: Event) {
  return (event as CustomEvent<{ value: string }>).detail.value
}
function add(type: EventBlock['type']) {
  if (props.blocks.length >= 20) return
  const block: EventBlock = { type }
  if (type === 'agenda' || type === 'faq') block.items = [blankRow()]
  if (type === 'image' && props.photos.length) block.image = props.photos.length > 1 ? 1 : 0
  emit('change', [...props.blocks, block])
  adding.value = false
}
function update(i: number, fields: Partial<EventBlock>) {
  const next = props.blocks.slice()
  next[i] = { ...next[i], ...fields }
  emit('change', next)
}
function row(i: number, j: number, fields?: { label?: string; text?: string }) {
  const items = props.blocks[i].items!.slice()
  if (!fields) items.splice(j, 1)
  else items[j] = { ...blankRow(), ...items[j], ...fields }
  update(i, { items })
}
function move(i: number, offset: number) {
  const next = props.blocks.slice()
  const [block] = next.splice(i, 1)
  if (offset) next.splice(i + offset, 0, block)
  emit('change', next)
}
</script>

<template>
  <view class="blocks-editor" @keydown="editorKey">
    <view class="between">
      <text class="section-title">图文模块</text>
      <text class="hint">{{ blocks.length }} / 20</text>
    </view>
    <view v-if="!blocks.length" class="hint">选填，可穿插图片、日程、嘉宾与常见问题。</view>
    <view v-for="(block, i) in blocks" :key="i" class="event-block">
      <view class="between">
        <text class="block-name">{{ i + 1 }} · {{ blockNames[block.type] }}</text>
        <view class="row tools">
          <button role="button" tabindex="0" class="move-up" :disabled="!i" @tap="move(i, -1)">上移</button>
          <button
            role="button"
            tabindex="0"
            class="move-down"
            :disabled="i === blocks.length - 1"
            @tap="move(i, 1)"
          >
            下移
          </button>
          <button role="button" tabindex="0" class="remove-block" @tap="move(i, 0)">删除</button>
        </view>
      </view>
      <input
        v-if="block.type !== 'guest' && block.type !== 'image'"
        class="field block-title"
        :value="block.title"
        :maxlength="80"
        :placeholder="block.type === 'heading' || block.type === 'link' ? '请输入标题' : '模块标题（选填）'"
        @input="update(i, { title: valueOfInput($event) })"
      />
      <template v-if="block.items">
        <view v-for="(item, j) in block.items" :key="j" class="item-pair">
          <view class="row">
            <input
              class="field row-label"
              :value="item.label"
              :maxlength="80"
              :placeholder="block.type === 'agenda' ? '时间或环节' : '问题'"
              @input="row(i, j, { label: valueOfInput($event) })"
            />
            <button
              role="button"
              tabindex="0"
              v-if="block.items.length > 1"
              class="remove-row"
              @tap="row(i, j)"
            >
              移除
            </button>
          </view>
          <textarea
            class="field row-value"
            :value="item.text"
            :maxlength="300"
            :placeholder="block.type === 'agenda' ? '安排与内容' : '答案'"
            :cursor-spacing="48"
            auto-height
            @input="row(i, j, { text: valueOfInput($event) })"
          />
        </view>
        <button
          role="button"
          tabindex="0"
          v-if="block.items.length < 12"
          class="add-row"
          @tap="row(i, block.items.length, {})"
        >
          ＋ {{ block.type === 'agenda' ? '添加环节' : '添加问答' }}
        </button>
      </template>
      <input
        v-else-if="block.type === 'link'"
        class="field block-url"
        :value="block.url"
        :maxlength="500"
        placeholder="https://"
        @input="update(i, { url: valueOfInput($event) })"
      />
      <template v-else-if="block.type !== 'heading'">
        <view v-if="block.type === 'place'">
          <input
            class="field meeting-point"
            :value="block.point"
            :maxlength="40"
            placeholder="集合点经度,纬度（选填）"
            @input="update(i, { point: valueOfInput($event) })"
          />
          <view class="hint">可粘贴高德或腾讯地图坐标。请先核对地点，坐标将随活动展示。</view>
        </view>
        <picker
          v-if="block.type === 'guest'"
          mode="selector"
          :range="guestNames"
          :value="Math.max(0, guestIndex(block.memberId))"
          @change="update(i, { memberId: guests[Number(valueOfInput($event))].id })"
        >
          <view class="field between">
            {{ guestNames[guestIndex(block.memberId)] || (block.memberId ? '嘉宾已离开' : '选择在册成员') }}
            <text class="hint">选择</text>
          </view>
        </picker>
        <view v-if="block.type === 'image'" class="pictures row">
          <text v-if="!photos.length" class="hint">请先在上方添加图片。</text>
          <button
            role="button"
            tabindex="0"
            v-for="(photo, n) in photos"
            :key="n"
            class="picture"
            :aria-label="'使用第' + (n + 1) + '张图片'"
            :class="{ picked: block.image === n }"
            @tap="update(i, { image: n })"
          >
            <image class="picture-photo" v-if="photo" :src="photo" mode="aspectFill" webp />
            <text v-else>原图 {{ n + 1 }}</text>
          </button>
        </view>
        <textarea
          class="field block-text"
          :value="block.text"
          :maxlength="1000"
          :placeholder="
            block.type === 'checklist' || block.type === 'list'
              ? '每行写一项'
              : block.type === 'guest'
                ? '嘉宾介绍（选填）'
                : block.type === 'image'
                  ? '图片说明（选填）'
                  : block.type === 'place'
                    ? '填写集合位置和到达路线'
                    : '填写内容'
          "
          :cursor-spacing="48"
          auto-height
          @input="update(i, { text: valueOfInput($event) })"
        />
      </template>
    </view>
    <button
      role="button"
      tabindex="0"
      v-if="blocks.length < 20"
      class="add-block"
      :aria-expanded="adding"
      @tap="adding = !adding"
    >
      {{ adding ? '收起模块' : '＋ 添加图文模块' }}
    </button>
    <view v-if="adding" class="block-options">
      <button
        role="button"
        tabindex="0"
        v-for="type in types"
        :key="type"
        class="block-option"
        :class="'block-type-' + type"
        @tap="add(type)"
      >
        {{ blockNames[type] }}
      </button>
    </view>
  </view>
</template>

<style scoped>
.blocks-editor {
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid #e7eee9;
  font-size: 14px;
}
.section-title {
  font-size: 16px;
}
.hint {
  font-size: 13px;
  color: #63786c;
  margin-top: 4px;
}
.event-block {
  margin-top: 16px;
  border-left: 3px solid #b9d7c6;
  padding-left: 12px;
}
.block-name {
  font-weight: 600;
  color: #23563e;
}
.move-up,
.move-down,
.remove-block,
.remove-row,
.add-row {
  font-size: 13px;
  padding: 7px;
  color: #247153;
}
.remove-block,
.remove-row {
  color: #a24d35;
}
.remove-row {
  flex-shrink: 0;
}
.field {
  background: #f5f7f6;
  margin-top: 7px;
  height: 42px;
  font-size: 14px;
  padding: 9px 12px;
  border-radius: 9px;
  min-width: 0;
}
.block-text,
.row-value {
  min-height: 48px;
  height: auto;
  line-height: 1.65;
}
.item-pair {
  margin: 4px 0 12px;
}
.add-block {
  margin-top: 14px;
  color: #17674b;
  border: 1px dashed #a4c9b6;
  border-radius: 10px;
  padding: 10px;
}
.block-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 10px;
}
.block-option {
  background: #edf6ef;
  color: #175739;
  padding: 9px 0;
  border-radius: 8px;
  font-size: 13px;
  width: 100%;
}
.pictures {
  gap: 8px;
  margin: 8px 0;
}
.picture {
  border: 2px solid transparent;
  border-radius: 10px;
  padding: 2px;
}
.picture-photo {
  display: block;
  width: 60px;
  height: 50px;
  border-radius: 7px;
}
.picked {
  border-color: #167450;
}
@media screen and (min-width: 960px) {
  .block-options {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .block-option:hover,
  .add-block:hover {
    background: #e1f1e7;
  }
}
</style>
