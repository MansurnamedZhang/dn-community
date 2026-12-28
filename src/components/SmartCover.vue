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
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { acquireImage, prioritizeImage } from '@/lib/imageCache'
import { imageSources } from '@/lib/imageSources'
import { usePhotoVisibility } from '@/lib/photoVisibility'

const props = defineProps<{
  src: string
  size?: 'thumb' | 'preview'
  eager?: boolean
  priority?: 'high' | 'normal' | 'low'
}>()
const emit = defineEmits<{ error: [url: string] }>()
const sources = computed(() => imageSources(props.src, props.size || 'thumb'))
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
onBeforeUnmount(() => reset())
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
