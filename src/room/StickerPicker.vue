<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { stickerPacks } from '@/lib/stickers'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ open: boolean; busy: boolean; selected?: string }>()
defineEmits<{ send: [code: string] }>()
const choosing = computed(() => props.selected !== undefined)
const tab = ref(0)
const opened = ref<number[]>([])
const grids = computed(() => opened.value.map((index) => ({ index, ...stickerPacks[index] })))
const failed = ref(new Set<string>())
const failedIcons = ref(new Set<number>())

function press(event: KeyboardEvent) {
  // #ifdef H5
  // Chat delegates keyboard activation to the enclosing composer.
  if (!choosing.value || (event.key !== 'Enter' && event.key !== ' ')) return
  event.stopPropagation()
  keyboardButton.onKeydown(event)
  // #endif
}

watch(
  () => props.open,
  (open) => {
    if (!open || !props.selected) return
    const index = stickerPacks.findIndex((pack) => pack.items.some((item) => item.code === props.selected))
    if (index >= 0) tab.value = index
  },
  { immediate: true },
)

// Keep visited grids mounted for this picker only. Retry just the failed images
// when their pack becomes visible again, leaving all working image nodes intact.
watch(
  [() => props.open, tab],
  ([open, index]) => {
    if (!open) return
    if (!opened.value.includes(index)) opened.value.push(index)
    if (failed.value.size) {
      for (const item of stickerPacks[index].items) failed.value.delete(item.id)
    }
    failedIcons.value.clear()
  },
  { immediate: true },
)
</script>

<template>
  <view
    v-if="opened.length"
    class="stickers-panel"
    :class="{ 'stickers-hidden': !open, choosing, 'wide-pack': tab === 1 }"
    @keydown="press"
  >
    <view class="stickers-tabs">
      <button
        v-for="(option, index) in stickerPacks"
        :key="option.name"
        class="stickers-tab"
        :class="{ active: index === tab }"
        role="button"
        tabindex="0"
        :aria-pressed="index === tab"
        @tap="tab = index"
      >
        <image
          v-if="!failedIcons.has(index)"
          :src="option.items[0].src"
          class="pack-icon"
          :class="{ wide: index === 1 }"
          mode="aspectFit"
          @error="failedIcons.add(index)"
        />
        <text>{{ option.name }}</text>
      </button>
    </view>
    <scroll-view class="stickers-scroll" scroll-y :scroll-into-view="'top-' + tab">
      <view
        v-for="pack in grids"
        :id="'top-' + pack.index"
        :key="pack.name"
        class="stickers-grid"
        :class="{ wide: pack.index === 1, 'stickers-hidden': pack.index !== tab }"
      >
        <button
          v-for="item in pack.items"
          :key="item.id"
          class="sticker-choice"
          :class="{ selected: selected === item.code }"
          role="button"
          tabindex="0"
          :data-code="item.code"
          :aria-label="(choosing ? '选择' : '发送') + item.code"
          :aria-pressed="choosing ? selected === item.code : undefined"
          :disabled="busy"
          @tap="$emit('send', item.code)"
        >
          <image
            v-if="!failed.has(item.id)"
            class="sticker-thumb"
            :src="item.src"
            mode="aspectFit"
            @error="failed.add(item.id)"
          />
          <view v-else class="sticker-thumb missing">表情</view>
          <text class="sticker-label">{{ item.label }}</text>
        </button>
      </view>
    </scroll-view>
  </view>
</template>

<style scoped>
.stickers-panel {
  margin-top: 10px;
  border-top: 1px solid #edf2ed;
}
.stickers-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 0 6px;
}
.stickers-tab {
  display: flex;
  flex: 1;
  justify-content: center;
  align-items: center;
  gap: 5px;
  line-height: 40px;
  font-size: 13px;
  color: #536c62;
  border-radius: 12px;
  white-space: nowrap;
}
.stickers-tab.active {
  color: #106844;
  background: #e5f4eb;
  font-weight: 600;
}
.pack-icon {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}
.pack-icon.wide {
  width: 36px;
  height: 18px;
  border-radius: 4px;
}
.stickers-scroll {
  height: 28vh;
  max-height: 264px;
}
.stickers-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 2px 0 8px;
}
.stickers-grid.wide {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.stickers-panel.stickers-hidden,
.stickers-grid.stickers-hidden {
  display: none;
}
.sticker-choice {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  padding: 6px 2px;
  color: #4a6257;
  border-radius: 12px;
  line-height: 18px;
  font-size: 12px;
}
.sticker-choice:active {
  background: #ecf5ef;
}
.sticker-thumb {
  width: 100%;
  max-width: 72px;
  height: 64px;
}
.wide .sticker-thumb {
  max-width: 120px;
  height: 54px;
  border-radius: 8px;
  background: #faf8f1;
}
.missing {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #72867c;
}
.choosing .stickers-tab {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0;
  line-height: 18px;
  white-space: normal;
}
.choosing .stickers-grid {
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
}
.choosing .stickers-grid.wide {
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
}
.choosing .sticker-choice {
  padding: 6px 3px;
  white-space: normal;
}
.choosing .sticker-thumb {
  flex-shrink: 0;
  max-width: 64px;
}
.choosing .wide .sticker-thumb {
  max-width: 108px;
  background: transparent;
}
.choosing .sticker-choice.selected {
  background: #e5f4eb;
  box-shadow: inset 0 0 0 1.5px #419568;
  color: #106844;
  font-weight: 600;
}
@media (max-width: 359px) {
  .choosing .pack-icon {
    display: none;
  }
  .stickers-tab {
    font-size: 12px;
    gap: 3px;
  }
  .sticker-thumb {
    height: 56px;
  }
  .wide .sticker-thumb {
    height: 44px;
  }
}
@media (min-width: 550px) {
  .stickers-tabs {
    gap: 12px;
  }
  .stickers-tab {
    flex: none;
    padding: 0 16px;
    font-size: 14px;
  }
  .stickers-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .stickers-grid.wide {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
@media (min-width: 1100px) {
  .stickers-scroll {
    height: 32vh;
  }
  .wide .sticker-choice {
    padding: 4px 2px;
    gap: 2px;
  }
  .stickers-grid {
    grid-template-columns: repeat(9, minmax(0, 1fr));
  }
  .stickers-grid.wide {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
@media (max-height: 500px) {
  .stickers-panel {
    margin-top: 3px;
  }
  .stickers-tabs {
    padding: 3px 0;
  }
  .stickers-tab {
    line-height: 32px;
  }
  .stickers-scroll {
    height: 86px;
  }
  .stickers-grid .sticker-choice {
    padding: 3px 2px;
    gap: 2px;
  }
  .stickers-grid .sticker-thumb {
    height: 52px;
  }
}
/* #ifdef H5 */
@media (min-width: 1260px) and (min-height: 640px) {
  .choosing .stickers-grid {
    grid-template-columns: repeat(9, minmax(0, 1fr));
  }
  .choosing .stickers-grid.wide {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .choosing .stickers-scroll {
    height: 216px;
  }
  .choosing.wide-pack .stickers-scroll {
    height: 264px;
  }
}
.stickers-panel uni-button:focus-visible {
  outline: 2px solid #6ea78b;
  outline-offset: -2px;
}
@media (hover: hover) {
  .sticker-choice:not([disabled]):not(.selected):hover,
  .stickers-tab:not(.active):hover {
    background: #f1f7f3;
  }
  .sticker-choice:hover .sticker-thumb {
    transform: translateY(-2px);
  }
}
/* #endif */
</style>
