<template>
  <view class="gallery" :class="{ expanded: detail, poster: event }">
    <button
      v-for="(photo, index) in photos"
      :key="photo.attempt"
      class="photo"
      :class="{ single, hero: single && detail, failed: photo.status === 'failed' }"
      :style="single ? bounds(photo.ratio) : ''"
      role="button"
      tabindex="0"
      :aria-label="(retryable(photo) ? '重新加载' : '查看') + '第' + (index + 1) + '张图片'"
      @keydown="press"
      @tap.stop="open(photo)"
    >
      <view class="frame" :style="single ? 'padding-top:' + 100 / photo.ratio + '%' : ''">
        <image
          v-if="photo.status !== 'failed' && photo.status !== 'fetching'"
          class="picture"
          :data-attempt="photo.attempt"
          :src="photo.src"
          :mode="single ? 'aspectFit' : 'aspectFill'"
          webp
          @load="loaded(photo, $event)"
          @error="failed(photo, $event)"
        />
        <view v-if="photo.status !== 'ready'" class="message">
          {{ retryable(photo) ? '点击重试' : '加载中…' }}
        </view>
      </view>
    </button>
  </view>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, shallowRef, watch } from 'vue'
import { img, toast } from '@/lib/store'
// #ifdef MP-WEIXIN
import { apiBase } from '@/lib/store'
import { fetchWeixinImage } from '@/lib/weixinImage'
// #endif
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ urls: string[]; detail?: boolean; event?: boolean }>()
type Photo = {
  source: string
  src: string
  ratio: number
  attempt: number
  status: 'loading' | 'slow' | 'fetching' | 'ready' | 'failed'
  timeout?: ReturnType<typeof setTimeout>
  release?: () => void
}
const photos = shallowRef<Photo[]>([])
const single = computed(() => photos.value.length === 1)
let serial = 0
const retryable = (photo: Photo) => photo.status === 'failed' || photo.status === 'slow'

// Limit width using the original proportions. A tall photo then fits without cropping
// or reserving a wide, empty landscape frame on either side.
function bounds(ratio: number) {
  const max = props.detail ? (props.event ? 390 : 560) : 440
  return '--desktop-width:' + ratio * max + 'px;max-width:' + ratio * 420 + 'px'
}

// #ifdef MP-WEIXIN
function canFetch(photo: Photo) {
  return !photo.release && apiBase.startsWith('https://') && photo.source.startsWith(apiBase + '/api/images/')
}
// #endif

function loading(photo: Photo) {
  photo.attempt = ++serial
  photo.status = 'loading'
  photo.timeout = setTimeout(() => {
    // #ifdef MP-WEIXIN
    if (canFetch(photo)) return void failed(photo)
    // #endif
    // Slow native requests may still complete. Only restart if the user taps retry.
    photo.status = 'slow'
  }, 10000)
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
  photo.ratio = width / height
  photo.status = 'ready'
}

async function failed(photo: Photo, event?: Event) {
  if (!active(photo, event)) return
  clearTimeout(photo.timeout)
  // #ifdef MP-WEIXIN
  // WeChat's native image loader can fail independently of the working request domain.
  // Keep the signed query intact and preview the same local bytes that were displayed.
  if (canFetch(photo)) {
    photo.status = 'fetching'
    try {
      const file = await fetchWeixinImage(photo.source, apiBase)
      if (!photos.value.includes(photo) || photo.status !== 'fetching') return file.release()
      photo.release = file.release
      photo.src = file.path
      loading(photo)
      return
    } catch {
      if (photo.status !== 'fetching') return
    }
  }
  // #endif
  photo.status = 'failed'
  photo.release?.()
  photo.release = undefined
}

function open(photo: Photo) {
  if (retryable(photo)) {
    photo.release?.()
    photo.release = undefined
    photo.src = photo.source
    loading(photo)
    return
  }
  if (photo.status !== 'ready') return
  const urls = photos.value.filter((item) => item.status === 'ready').map((item) => item.src)
  uni.previewImage({ urls, current: photo.src, fail: () => toast('暂时无法预览，请稍后重试') })
}

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

function dispose() {
  for (const photo of photos.value) {
    clearTimeout(photo.timeout)
    photo.release?.()
  }
  photos.value = []
}

watch(
  () => props.urls,
  (urls) => {
    const sources = urls.map(img)
    // Real-time changes also refresh unchanged entries. Don't reload or discard their local files.
    if (sources.length === photos.value.length && sources.every((url, i) => url === photos.value[i].source))
      return
    dispose()
    photos.value = sources.map((source) => {
      const photo = reactive<Photo>({ source, src: source, status: 'loading', ratio: 2.2, attempt: 0 })
      loading(photo)
      return photo
    })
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
.message {
  display: block;
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
}
.message {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f2f5f3;
  font-size: 24rpx;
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
