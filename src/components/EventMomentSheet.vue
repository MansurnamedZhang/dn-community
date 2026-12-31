<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from 'vue'
import { wheel, type WheelSpec } from '@/lib/momentWheel'
import type { PickMoment } from '@/lib/eventMoment'

// The native page-container receives Android Back before the publish page.
// Keep the whole choice provisional until the member explicitly confirms.
const shown = ref(false)
const title = ref('')
const moving = ref(false)
const draft = shallowRef<ReturnType<typeof wheel>>()
let scrolling = 0
let settleTimer: ReturnType<typeof setTimeout> | undefined
let spec: WheelSpec | undefined
let apply: ((value: string) => void) | undefined

const open: PickMoment = (label, source, commit) => {
  if (spec) return
  try {
    draft.value = wheel(source)
  } catch {
    uni.showToast({ title: '请先检查活动开始日期和报名截止日期', icon: 'none' })
    return
  }
  title.value = label
  spec = source
  apply = commit
  shown.value = true
}
defineExpose({ open })

function startScroll() {
  if (!shown.value) return
  clearTimeout(settleTimer)
  scrolling++
  moving.value = true
}
// On Android a final change can follow pickend. Keep Confirm disabled until
// every column has stopped and the displayed value has settled.
function settle() {
  if (scrolling || !shown.value) return
  clearTimeout(settleTimer)
  moving.value = true
  settleTimer = setTimeout(() => {
    moving.value = false
  }, 120)
}
function endScroll() {
  scrolling = Math.max(0, scrolling - 1)
  settle()
}
function change(event: { detail: { value: number[] } }) {
  if (!shown.value || !spec || !draft.value) return
  try {
    draft.value = wheel(spec, { columns: draft.value.columns, indices: event.detail.value })
    settle()
  } catch {
    // A late event can still refer to a longer day column, e.g. after switching
    // from January to February. Don't submit a value the wheel didn't display.
    cancel()
    uni.showToast({ title: '选项已变化，请重新选择', icon: 'none' })
  }
}
function cancel() {
  clearTimeout(settleTimer)
  scrolling = 0
  apply = undefined
  shown.value = false
}
function confirm() {
  if (!shown.value || moving.value || !draft.value) return
  const commit = apply
  const next = draft.value.value
  cancel()
  commit?.(next)
}
function reset() {
  cancel()
  draft.value = undefined
  spec = undefined
  moving.value = false
}
onBeforeUnmount(reset)
</script>

<template>
  <page-container
    :show="shown"
    position="bottom"
    :round="true"
    :overlay="true"
    :duration="180"
    @clickoverlay="cancel"
    @beforeleave="cancel"
    @afterleave="reset"
  >
    <view v-if="draft" class="sheet">
      <view class="toolbar">
        <button class="dismiss" @tap="cancel">取消</button>
        <view class="label">{{ title }}</view>
        <button class="commit" :disabled="moving || !shown" @tap="confirm">确定</button>
      </view>
      <view class="selection">北京时间 · {{ draft.value }}</view>
      <picker-view
        class="wheel"
        :value="draft.indices"
        indicator-style="height: 46px;"
        @change="change"
        @pickstart="startScroll"
        @pickend="endScroll"
      >
        <picker-view-column v-for="(column, i) in draft.columns" :key="i">
          <view v-for="n in column" :key="n" class="digit">
            {{ n < 10 ? '0' + n : n
            }}{{
              draft.columns.length === 3 ? (i === 0 ? '年' : i === 1 ? '月' : '日') : i === 0 ? '时' : '分'
            }}
          </view>
        </picker-view-column>
      </picker-view>
    </view>
  </page-container>
</template>

<style scoped>
.sheet {
  background: #fff;
  color: #172923;
  padding: 10px 14px calc(16px + env(safe-area-inset-bottom));
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.label {
  font-size: 16px;
  font-weight: 650;
  text-align: center;
}
.dismiss,
.commit {
  font-size: 15px;
  min-width: 64px;
  height: 44px;
  line-height: 44px;
  border-radius: 14px;
}
.dismiss {
  color: #586e65;
}
.commit {
  color: white;
  background: #167450;
  font-weight: 600;
}
.selection {
  text-align: center;
  color: #537064;
  font-size: 13px;
  margin: 8px 0;
  font-variant-numeric: tabular-nums;
}
.wheel {
  width: 100%;
  height: 230px;
  max-height: 54vh;
}
.digit {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}
</style>
