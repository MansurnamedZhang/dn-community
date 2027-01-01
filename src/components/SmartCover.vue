<template>
  <view class="cover-frame" aria-hidden="true">
    <image
      :class="[sources.placeholder ? 'cover-layer' : 'cover-mark', { 'cover-faded': ready }]"
      :src="sources.placeholder || '/static/art/mark.png'"
      :mode="sources.placeholder ? 'aspectFill' : 'aspectFit'"
      webp
    />
    <image
      v-if="display"
      :key="attempt"
      class="cover-layer cover-picture"
      :class="{ ready }"
      :src="display"
      :data-attempt="attempt"
      mode="aspectFill"
      webp
      @load="loaded"
      @error="failed"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { acquireImage, prioritizeImage } from '@/lib/imageCache'
import { imageSources } from '@/lib/imageSources'
import { coverSize, type CoverBox } from '@/lib/coverSizing'
import { usePhotoVisibility } from '@/lib/photoVisibility'

const props = defineProps<{
  src: string
  size?: 'thumb' | 'preview' | 'auto'
  eager?: boolean
  priority?: 'high' | 'normal' | 'low'
}>()
const emit = defineEmits<{ error: [url: string] }>()
const vm = getCurrentInstance()
const box = ref<CoverBox>()
let disconnect: (() => void) | undefined
onMounted(() => {
  if (props.size !== 'auto') return
  // #ifdef H5
  const el = vm?.proxy?.$el
  const measure = () => {
    const { width, height } = el.getBoundingClientRect()
    if ((width && height) || typeof ResizeObserver !== 'function')
      box.value = { width, height, dpr: window.devicePixelRatio }
  }
  if (typeof ResizeObserver === 'function') {
    if (props.priority === 'high') measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    disconnect = () => observer.disconnect()
  } else measure()
  // #endif
  // #ifdef MP-WEIXIN
  let generation = 0
  const measureWeixin = () => {
    const id = ++generation
    const dpr = uni.getWindowInfo?.()?.pixelRatio || 1
    if (vm?.proxy && uni.createSelectorQuery) {
      uni
        .createSelectorQuery()
        .in(vm.proxy)
        .select('.cover-frame')
        .boundingClientRect((rect) => {
          if (id !== generation) return
          const { width = 0, height = 0 } = (Array.isArray(rect) ? rect[0] : rect) || {}
          if ((width && height) || !box.value) box.value = { width, height, dpr }
        })
        .exec()
    } else box.value = { width: 0, height: 0, dpr }
  }
  measureWeixin()
  if (uni.onWindowResize && uni.offWindowResize) {
    uni.onWindowResize(measureWeixin)
    disconnect = () => {
      generation++
      uni.offWindowResize(measureWeixin)
    }
  }
  // #endif
})
const sources = computed(() => {
  if (props.size !== 'auto') return imageSources(props.src, props.size || 'thumb')
  const preview = imageSources(props.src, 'preview')
  // Packaged thumbnails are square crops. Keep the full illustration for wide banners.
  if (preview.original.startsWith('/static/art/')) return preview
  if (!box.value) return { ...preview, display: '' }
  return coverSize(box.value, preview.ratio) === 'thumb' ? imageSources(props.src, 'thumb') : preview
})
const { visible } = usePhotoVisibility('.cover-frame', !!props.eager)
const active = computed(() => props.eager || visible.value)
const display = ref('')
const ready = ref(false)
const attempt = ref(0)
let requested = ''
let release: ((broken?: boolean) => void) | undefined

function reset(broken = false) {
  attempt.value++
  release?.(broken)
  release = undefined
  display.value = ''
  ready.value = false
}

async function load(url: string) {
  requested = url
  if (!url.includes('/api/images/')) {
    display.value = url
    return
  }
  const id = attempt.value
  try {
    const file = await acquireImage(url, props.priority || (props.eager ? 'normal' : 'low'))
    if (attempt.value !== id) return file.release()
    release = file.release
    display.value = file.src
  } catch (error) {
    if (attempt.value !== id) return
    // Never retry a revoked or rejected URL through the native image loader.
    if ((error as { fallback?: boolean })?.fallback === false) emit('error', props.src)
    else display.value = url
  }
}

function current(event: Event) {
  const id = (event.currentTarget as HTMLElement | null)?.dataset?.attempt
  return display.value && !ready.value && (id == null || Number(id) === attempt.value)
}

function loaded(event: Event) {
  if (current(event)) ready.value = true
}

function failed(event: Event) {
  if (!current(event)) return
  const local = display.value !== requested
  reset(true)
  if (local) display.value = requested
  else if (sources.value.original && requested !== sources.value.original) void load(sources.value.original)
  else emit('error', props.src)
}

watch(
  [() => sources.value.display, () => sources.value.original, active],
  ([url, , show]) => {
    reset()
    if (show && url) void load(url)
  },
  { immediate: true },
)
watch(
  () => props.priority,
  (priority) => {
    if (priority === 'high' && active.value && !ready.value) prioritizeImage(requested)
  },
)
onBeforeUnmount(() => {
  disconnect?.()
  reset()
})
</script>

<style scoped>
.cover-frame {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: linear-gradient(125deg, #d5e9dc, #edf3dd 55%, #c6e1d4);
}
.cover-mark {
  position: absolute;
  top: 34%;
  left: 34%;
  width: 32%;
  height: 32%;
  opacity: 0.45;
}
.cover-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
}
.cover-faded {
  visibility: hidden;
  transition: visibility 0s 180ms;
}
.cover-picture {
  opacity: 0;
  transition: opacity 180ms ease-out;
}
.cover-picture.ready {
  opacity: 1;
}
</style>
