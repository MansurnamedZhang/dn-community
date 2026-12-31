<template>
  <view class="gallery" :class="{ expanded: detail, poster: event }">
    <button
      v-for="(photo, index) in photos"
      :key="photo.attempt"
      class="photo"
      :class="{
        single,
        hero: single && detail,
        failed: photo.status === 'failed',
        ready: photo.status === 'ready',
      }"
      :style="single ? bounds(photo.ratio) : ''"
      role="button"
      tabindex="0"
      :aria-label="(retryable(photo) ? '重新加载' : '查看') + '第' + (index + 1) + '张图片'"
      @keydown="press"
      @tap.stop="open(photo)"
    >
      <view class="frame" :style="single ? 'padding-top:' + 100 / photo.ratio + '%' : ''">
        <image
          v-if="photo.src"
          class="picture"
          :data-attempt="photo.attempt"
          :src="photo.src"
          :mode="single ? 'aspectFit' : 'aspectFill'"
          webp
          @load="loaded(photo, $event)"
          @error="failed(photo, $event)"
        />
        <image v-if="photo.placeholder" class="placeholder" :src="photo.placeholder" mode="aspectFill" />
        <view v-if="opening === photo" class="message">正在加载原图…</view>
        <view
          v-else-if="photo.status !== 'ready' && (!photo.placeholder || retryable(photo))"
          class="message"
        >
          {{ retryable(photo) ? '点击重试' : '加载中…' }}
        </view>
      </view>
    </button>
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, shallowRef, watch } from 'vue'
import { invalidatePhoto, toast } from '@/lib/store'
import { imageSources } from '@/lib/imageSources'
import { acquireImage } from '@/lib/imageCache'
import { usePhotoVisibility } from '@/lib/photoVisibility'
// #ifdef MP-WEIXIN
import { usePhotoResizeNotice } from '@/lib/commentAnchor'
const notifyResize = usePhotoResizeNotice()
// #endif
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ urls: string[]; detail?: boolean; event?: boolean }>()
const { visible } = usePhotoVisibility('.gallery', !!props.detail)
type Lease = Awaited<ReturnType<typeof acquireImage>>
type Photo = {
  original: string
  display: string
  placeholder: string
  src: string
  ratio: number
  hasRatio: boolean
  attempt: number
  status: 'waiting' | 'loading' | 'slow' | 'ready' | 'failed'
  timeout?: ReturnType<typeof setTimeout>
  release?: Lease['release']
  full?: Lease
}
const photos = shallowRef<Photo[]>([])
const single = computed(() => photos.value.length === 1)
const opening = shallowRef<Photo>()
let serial = 0
let previewId = 0
let finishPreview: (() => void) | undefined
const retryable = (photo: Photo) => photo.status === 'failed' || photo.status === 'slow'

// Limit width using the original proportions. A tall photo then fits without cropping
// or reserving a wide, empty landscape frame on either side.
function bounds(ratio: number) {
  const max = props.detail ? (props.event ? 390 : 560) : 440
  return '--desktop-width:' + ratio * max + 'px;max-width:' + ratio * 420 + 'px'
}

async function loading(photo: Photo, priority: 'high' | 'normal' | 'low') {
  const fresh = photo.status === 'slow'
  clearTimeout(photo.timeout)
  photo.release?.(true)
  photo.release = undefined
  photo.src = ''
  const attempt = (photo.attempt = ++serial)
  photo.status = 'loading'
  photo.timeout = setTimeout(() => {
    // Offer a retry without discarding a slow transfer or decode.
    if (photo.attempt === attempt && active(photo)) photo.status = 'slow'
  }, 10000)
  if (!photo.display.includes('/api/images/')) {
    photo.src = photo.display
    return
  }
  try {
    const file = await acquireImage(photo.display, priority, fresh)
    if (attempt !== photo.attempt || !active(photo)) return file.release()
    photo.release = file.release
    photo.src = file.src
  } catch (error) {
    if (attempt !== photo.attempt || !active(photo)) return
    if ((error as { fallback?: boolean })?.fallback === false) return failed(photo)
    photo.src = photo.display
  }
}

function active(photo: Photo, event?: Event) {
  // A late event from the network image must not delete or replace a newer local file.
  const attempt = (event?.currentTarget as HTMLElement | null)?.dataset?.attempt
  return (
    (attempt == null || Number(attempt) === photo.attempt) &&
    photos.value.includes(photo) &&
    (photo.status === 'loading' || photo.status === 'slow')
  )
}

function loaded(photo: Photo, event: Event) {
  if (!active(photo, event)) return
  const { width, height } = (event as CustomEvent<{ width: number; height: number }>).detail
  if (!(width > 0 && height > 0)) return failed(photo)
  clearTimeout(photo.timeout)
  if (!photo.hasRatio && photo.ratio !== width / height) {
    photo.ratio = width / height
    // #ifdef MP-WEIXIN
    if (props.detail && single.value) notifyResize?.()
    // #endif
  }
  photo.status = 'ready'
}

function failed(photo: Photo, event?: Event) {
  if (!active(photo, event)) return
  clearTimeout(photo.timeout)
  photo.status = 'failed'
  // #ifdef MP-WEIXIN
  // The retry row is shorter than the placeholder and can shift replies up.
  if (props.detail && single.value) notifyResize?.()
  // #endif
  photo.src = ''
  photo.release?.(true)
  photo.release = undefined
}

function cancelPreview() {
  previewId++
  finishPreview?.()
  finishPreview = undefined
  opening.value = undefined
}

async function original(photo: Photo, id: number) {
  if (photo.full || photo.original === photo.display || !photo.original.includes('/api/images/')) return
  try {
    const file = await acquireImage(photo.original, photo === opening.value ? 'high' : 'normal')
    if (id !== previewId || photo.full) return file.release()
    photo.full = file
  } catch (error) {
    if ((error as { fallback?: boolean })?.fallback !== false) return
    // Scrolling away cancels the viewer, not a denial for the same signed URL.
    // Never tear down a replacement gallery that no longer contains this image.
    if (photos.value.some((item) => item.original === photo.original)) dispose()
    invalidatePhoto(photo.original)
  }
}

async function open(photo: Photo) {
  if (!visible.value || !photos.value.includes(photo)) return
  if (retryable(photo)) return loading(photo, 'high')
  if (photo.status !== 'ready' || opening.value) return
  const id = ++previewId
  opening.value = photo
  const group = photos.value.filter((item) => item.status === 'ready')
  // The platform viewer needs the entire swipe list up front. Bound the wait for slow siblings.
  let timer: ReturnType<typeof setTimeout> | undefined
  const selected = original(photo, id)
  const others = Promise.all(group.filter((item) => item !== photo).map((item) => original(item, id)))
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 5000)
  })
  await Promise.race([
    Promise.all([selected, Promise.race([others, deadline])]),
    new Promise<void>((resolve) => {
      finishPreview = resolve
    }),
  ])
  clearTimeout(timer)
  if (id !== previewId) return
  finishPreview = undefined
  opening.value = undefined
  const current = group.indexOf(photo)
  const show = (urls: string[], fallback: boolean) =>
    uni.previewImage({
      urls,
      current: urls[current],
      fail: () => {
        if (id !== previewId) return
        if (fallback) {
          toast('原图暂时无法显示，点开图片可重试')
          show(
            group.map((item) => item.src),
            false,
          )
        } else toast('暂时无法预览，请稍后重试')
      },
    })
  const urls = group.map((item) =>
    item.original.includes('/api/images/') ? item.full?.src || item.src : item.original,
  )
  if (photo.original !== photo.display && urls[current] === photo.src) toast('原图加载失败，点开图片可重试')
  show(
    urls,
    group.some((item, index) => urls[index] !== item.src),
  )
}

function start() {
  if (!visible.value) return
  for (const [index, photo] of photos.value.entries()) {
    if (photo.status === 'waiting')
      void loading(photo, props.detail ? 'high' : index === 0 ? 'normal' : 'low')
  }
}

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

function releasePhotos() {
  cancelPreview()
  for (const photo of photos.value) {
    clearTimeout(photo.timeout)
    photo.timeout = undefined
    photo.attempt = ++serial
    photo.status = 'waiting'
    photo.src = ''
    photo.release?.()
    photo.release = undefined
    photo.full?.release()
    photo.full = undefined
  }
}

function dispose() {
  releasePhotos()
  photos.value = []
}

watch(visible, (show) => (show ? start() : releasePhotos()))
watch(
  () =>
    props.urls.map((url) => imageSources(url, props.detail || props.urls.length === 1 ? 'preview' : 'thumb')),
  (sources) => {
    // Real-time changes also refresh unchanged entries. Don't reload or discard their local files.
    if (
      sources.length === photos.value.length &&
      sources.every(
        (source, i) =>
          source.original === photos.value[i].original && source.display === photos.value[i].display,
      )
    )
      return
    dispose()
    photos.value = sources.map((source) =>
      reactive<Photo>({
        ...source,
        src: '',
        status: 'waiting',
        ratio: source.ratio || 2.2,
        hasRatio: !!source.ratio,
        attempt: ++serial,
      }),
    )
    start()
  },
  { immediate: true },
)
onBeforeUnmount(dispose)
</script>

<style scoped>
.gallery {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-top: 24rpx;
}
.photo {
  display: block;
  flex: 0 1 32%;
  min-width: 0;
  padding: 0;
  margin: 0;
  overflow: hidden;
  border-radius: 14rpx;
  background: #f2f5f3;
  color: #567263;
  cursor: zoom-in;
}
.photo.single {
  flex: none;
  width: 100%;
}
.frame {
  position: relative;
  width: 100%;
  height: 180rpx;
}
.expanded .frame {
  height: 206rpx;
}
.single .frame {
  height: 0;
  box-sizing: content-box;
}
.picture,
.placeholder,
.message {
  display: block;
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
}
.picture,
.placeholder {
  transition: opacity 220ms ease-out;
}
.picture,
.ready .placeholder {
  opacity: 0;
}
.ready .picture {
  opacity: 1;
}
.message {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
}
.ready .message,
.placeholder + .message {
  color: white;
  background: rgba(17, 40, 31, 0.48);
}
.failed {
  cursor: pointer;
  color: #126b50;
}
.failed .frame {
  height: 112rpx;
  padding-top: 0 !important;
}
/* #ifdef H5 */
@media (prefers-reduced-motion: reduce) {
  .picture,
  .placeholder {
    transition: none;
  }
}
.photo:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 3px;
}
@media screen and (min-width: 960px) {
  .gallery {
    gap: 9px;
    margin-top: 13px;
  }
  .photo {
    border-radius: 10px;
    flex-basis: 30%;
  }
  .photo.single {
    width: min(100%, 500px);
    max-width: var(--desktop-width) !important;
  }
  .frame {
    height: 128px;
  }
  .expanded {
    gap: 12px;
    margin-top: 20px;
  }
  .expanded .photo {
    border-radius: 12px;
  }
  .expanded .single {
    width: 100%;
  }
  .expanded .photo:not(.single) .frame {
    height: clamp(150px, 15vw, 218px);
  }
  .poster {
    order: -2;
    margin: -30px -32px 26px;
    gap: 4px;
    justify-content: center;
  }
  .poster .photo {
    border-radius: 0;
  }
  .message {
    font-size: 13px;
  }
  .failed .frame {
    height: 68px;
  }
}
/* #endif */
</style>
