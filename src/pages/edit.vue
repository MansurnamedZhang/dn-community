<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onUnload } from '@dcloudio/uni-app'
import { act, back, phase, state, toast } from '@/lib/store'
import { avatarGroups, avatarInfo, avatars } from '@/lib/avatars'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import ProfileCard from '@/components/ProfileCard.vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'

const desktop = useDesktop()
// #endif

const form = reactive({ name: '', bio: '', avatar: 1, offer: '', seek: '', tags: '' })
const saving = ref(false)
let unloaded = false
onUnload(() => {
  unloaded = true
})
const selection = computed(() => avatarInfo(form.avatar))
const group = ref(selection.value.group)
const choices = computed(() => avatars.filter((choice) => choice.group === group.value))
const unavailable = reactive<Record<number, boolean>>({})
const loaded = ref<number>()
let picked = false

function selectAvatar(id: number) {
  if (saving.value) return
  if (unavailable[id]) {
    delete unavailable[id]
    return
  }
  picked = true
  if (form.avatar !== id) loaded.value = undefined
  form.avatar = id
}

function loadFailed(id: number) {
  unavailable[id] = true
  if (loaded.value === id) loaded.value = undefined
}

function shuffle() {
  const others = choices.value.filter(
    (choice) => choice.avatar !== form.avatar && !unavailable[choice.avatar],
  )
  if (others.length) selectAvatar(others[Math.floor(Math.random() * others.length)].avatar)
  else toast('暂时没有其他可用头像，请点重试')
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
const tags = computed(() => [
  ...new Set(
    form.tags
      .split(/[,，、]/)
      .map((tag) => tag.trim())
      .filter(Boolean),
  ),
])
// #ifdef H5
const draft = computed(() => ({
  ...state.me,
  ...form,
  name: form.name.trim() || '你的昵称',
  tags: tags.value.slice(0, 6),
}))
// #endif

// 同一账号刷新社区数据时保留正在编辑的草稿。
watch(
  () => state.me.id,
  () => {
    const { name, bio, avatar, offer, seek, tags } = state.me
    Object.assign(form, { name, bio, avatar: avatarInfo(avatar).avatar, offer, seek, tags: tags.join('，') })
    picked = false
    group.value = selection.value.group
  },
  { immediate: true },
)

async function save() {
  if (saving.value) return
  if (!form.name.trim()) return toast('请填写昵称')
  if (picked && unavailable[form.avatar]) return toast('头像加载失败，请重试或选择其他头像')
  if (picked && loaded.value !== form.avatar) return toast('请等待头像预览加载完成')
  if (tags.value.length > 6) return toast('最多添加 6 个标签')
  if (tags.value.some((tag) => [...tag].length > 12)) return toast('每个标签最多 12 个字')
  saving.value = true
  try {
    const result = await act('profile', { ...form, tags: tags.value, keepAvatar: !picked })
    if (result && !unloaded) back()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <!-- #ifdef H5 -->
  <PageBar title="编辑资料" />
  <!-- #endif -->
  <view v-if="state.me.active" class="page editor">
    <view class="fields">
      <view class="panel" @keydown="press">
        <view class="between avatar-heading">
          <view class="row avatar-current" :data-avatar="selection.avatar" aria-live="polite">
            <button
              v-if="unavailable[selection.avatar]"
              class="avatar-retry current-retry"
              role="button"
              tabindex="0"
              :disabled="saving"
              @tap="selectAvatar(selection.avatar)"
            >
              重试
            </button>
            <Avatar
              v-else
              :key="selection.avatar"
              :user="selection"
              :size="116"
              :track-load="true"
              @loaded="loaded = $event"
              @unavailable="loadFailed"
            />
            <view>
              <view class="section-title">选择头像</view>
              <view class="avatar-name">{{ selection.name }}</view>
            </view>
          </view>
          <button class="row avatar-shuffle" role="button" tabindex="0" :disabled="saving" @tap="shuffle">
            <DnIcon name="shuffle" color="green" :size="30" />
            随机一个
          </button>
        </view>
        <view class="row avatar-groups" role="group" aria-label="头像分组">
          <button
            v-for="category in avatarGroups"
            :key="category.key"
            class="avatar-group"
            :class="{ active: group === category.key }"
            :data-group="category.key"
            :aria-pressed="group === category.key"
            :disabled="saving"
            role="button"
            tabindex="0"
            @tap="group = category.key"
          >
            {{ category.label }}
          </button>
        </view>
        <view class="avatars" role="group" aria-label="选择头像">
          <button
            v-for="choice in choices"
            :key="choice.avatar"
            class="row option"
            role="button"
            tabindex="0"
            :data-avatar="choice.avatar"
            :aria-label="unavailable[choice.avatar] ? '重新加载' + choice.name : choice.name"
            :aria-pressed="form.avatar === choice.avatar"
            :disabled="saving"
            @tap="selectAvatar(choice.avatar)"
          >
            <view class="row preview" :class="{ selected: form.avatar === choice.avatar }">
              <view v-if="unavailable[choice.avatar]" class="avatar-retry">重试</view>
              <Avatar v-else :user="choice" :size="94" @unavailable="loadFailed" />
              <view v-if="form.avatar === choice.avatar" class="row tick">
                <DnIcon name="check" color="white" :size="24" />
              </view>
            </view>
          </button>
        </view>
        <view class="label">
          昵称
          <text class="required">*</text>
        </view>
        <input v-model="form.name" class="field" :maxlength="24" placeholder="怎么称呼你？" />
        <view class="between label">
          自我介绍
          <!-- #ifdef H5 -->
          <text v-if="desktop" class="hint">{{ form.bio.length }}/160</text>
          <!-- #endif -->
        </view>
        <textarea v-model="form.bio" class="field intro" :maxlength="160" placeholder="和大家介绍一下自己" />
        <view class="between label">
          兴趣标签
          <text class="hint" :class="{ over: tags.length > 6 }">{{ tags.length }}/6</text>
        </view>
        <input v-model="form.tags" class="field" :maxlength="180" placeholder="如：骑行，独立开发，摄影" />
        <view class="hint tip">用逗号分隔，每个标签最多 12 个字</view>
      </view>
      <view class="panel support">
        <view class="section-title">社区互助</view>
        <view class="label offer">能提供</view>
        <textarea
          v-model="form.offer"
          class="field intro offer"
          :maxlength="160"
          placeholder="愿意和大家分享的技能或资源"
        />
        <view class="label seek">在寻找</view>
        <textarea
          v-model="form.seek"
          class="field intro seek"
          :maxlength="160"
          placeholder="希望找到的伙伴或得到的帮助"
        />
      </view>
      <view class="actions" @keydown="press">
        <!-- #ifdef H5 -->
        <button
          v-if="desktop"
          class="secondary"
          role="button"
          :tabindex="saving ? -1 : 0"
          :disabled="saving"
          @tap="!saving && back()"
        >
          取消
        </button>
        <!-- #endif -->
        <button
          class="primary save"
          role="button"
          :tabindex="saving ? -1 : 0"
          :loading="saving"
          :disabled="saving"
          @tap="save"
        >
          保存资料
        </button>
      </view>
    </view>
    <!-- #ifdef H5 -->
    <view v-if="desktop" class="card-preview">
      <view class="section-title">资料预览</view>
      <view v-if="unavailable[form.avatar]" class="panel hint">头像加载失败，请点击头像重试。</view>
      <ProfileCard v-else :user="draft" />
    </view>
    <!-- #endif -->
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">当前无法编辑资料，点此返回</view>
</template>

<style scoped>
.editor {
  padding-top: 24rpx;
  padding-bottom: calc(56rpx + env(safe-area-inset-bottom));
}
.avatar-current {
  gap: 20rpx;
}
.avatar-name {
  margin-top: 3rpx;
  font-size: 25rpx;
  color: #557368;
}
.avatar-retry {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #f1f3ef;
  color: #4b6656;
  font-size: 24rpx;
  width: 94rpx;
  height: 94rpx;
}
.current-retry {
  width: 116rpx;
  height: 116rpx;
}
.avatar-shuffle {
  gap: 9rpx;
  min-height: 68rpx;
  padding: 0 20rpx;
  background: #e8f5ed;
  color: #116547;
  border-radius: 40rpx;
  font-size: 26rpx;
  font-weight: 600;
}
.avatar-groups {
  margin: 28rpx 0 16rpx;
  padding: 6rpx;
  border-radius: 20rpx;
  background: #f2f5f2;
}
.avatar-group {
  flex: 1;
  padding: 14rpx 0;
  border-radius: 14rpx;
  color: #576c63;
  font-size: 25rpx;
  white-space: nowrap;
}
.avatar-group.active {
  color: #0e694a;
  font-weight: 650;
  background: #fff;
  box-shadow: 0 2rpx 8rpx #173a2517;
}
.avatars {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  margin: 0 -10rpx;
  row-gap: 4rpx;
}
.option {
  width: 100%;
  justify-content: center;
  padding: 8rpx 0;
  border-radius: 50%;
  overflow: visible;
}
.preview {
  position: relative;
  justify-content: center;
  width: 110rpx;
  height: 110rpx;
  border: 4rpx solid transparent;
  border-radius: 50%;
}
.selected {
  border-color: #167450;
}
.tick {
  position: absolute;
  right: -4rpx;
  bottom: -4rpx;
  justify-content: center;
  width: 34rpx;
  height: 34rpx;
  border: 3rpx solid #fff;
  background: #167450;
  border-radius: 50%;
}
.label {
  margin: 32rpx 0 14rpx;
  font-weight: 600;
  font-size: 28rpx;
}
.required {
  color: #b8483d;
}
.tip {
  margin-top: 12rpx;
}
.intro {
  height: 160rpx;
  width: 100%;
}
.support {
  margin-top: 24rpx;
}
.save {
  margin-top: 32rpx;
  min-height: 44px;
}
@media screen and (max-width: 374px) {
  .avatar-group,
  .avatar-shuffle {
    min-height: 38px;
    font-size: 12px;
  }
  .label,
  .field,
  .save {
    font-size: 14px;
  }
  .tip {
    font-size: 12px;
    color: #586e62;
  }
}
/* #ifdef H5 */
.actions .secondary:focus-visible,
.actions .save:focus-visible {
  outline: 3px solid #126b50;
  outline-offset: 3px;
}
.avatar-shuffle:focus-visible,
.avatar-group:focus-visible,
.option:focus-visible {
  outline: 2px solid #419171;
  outline-offset: 1px;
}
@media screen and (min-width: 960px) {
  .editor {
    width: min(1120px, 100% - 64px);
    max-width: none;
    padding: 28px 0 64px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(280px, 31%);
    align-items: start;
    gap: 24px;
  }
  .fields .panel {
    padding: 24px;
  }
  .avatar-current {
    gap: 14px;
  }
  .current-retry,
  .avatar-current :deep(.picture) {
    width: 64px !important;
    height: 64px !important;
  }
  .avatar-name {
    margin-top: 2px;
    font-size: 14px;
  }
  .avatar-shuffle {
    min-height: 36px;
    padding: 0 15px;
    font-size: 14px;
  }
  .avatar-groups {
    width: fit-content;
    gap: 4px;
    padding: 4px;
    margin: 18px 0 12px;
  }
  .avatar-group {
    flex: auto;
    padding: 6px 16px;
    font-size: 14px;
  }
  .avatar-group:hover,
  .avatar-shuffle:hover {
    color: #0c5d41;
    background: #deefe4;
  }
  .avatars {
    grid-template-columns: repeat(10, minmax(0, 1fr));
    margin: 14px 0 0;
  }
  .option {
    padding: 0;
    cursor: pointer;
  }
  .preview {
    width: clamp(49px, 5vw, 66px);
    height: clamp(49px, 5vw, 66px);
    border-width: 2px;
  }
  .option:hover .preview:not(.selected) {
    border-color: #bfdccd;
  }
  .preview .avatar-retry,
  .preview :deep(.picture) {
    width: clamp(41px, 5vw - 8px, 58px) !important;
    height: clamp(41px, 5vw - 8px, 58px) !important;
  }
  .tick {
    right: -3px;
    bottom: -3px;
    width: 18px;
    height: 18px;
  }
  .label {
    margin: 18px 0 8px;
    font-size: 14px;
  }
  .label .hint {
    font-size: 12px;
    font-weight: 400;
  }
  .label .over {
    color: #b8483d;
  }
  .intro {
    height: 80px;
  }
  .field:focus-within {
    box-shadow: 0 0 0 2px #c4dfd0;
  }
  .tip {
    margin-top: 7px;
  }
  .support {
    margin-top: 18px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 18px;
  }
  .support .section-title {
    grid-column: 1 / -1;
  }
  .support .label {
    grid-row: 2;
    margin-top: 14px;
  }
  .support .offer {
    grid-column: 1;
  }
  .support .seek {
    grid-column: 2;
  }
  .support .intro {
    height: 96px;
    grid-row: 3;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 20px;
  }
  .save {
    margin: 0;
    min-width: 124px;
  }
  .card-preview {
    position: sticky;
    top: 100px;
  }
  .card-preview > .section-title {
    margin-bottom: 14px;
  }
}
/* #endif */
</style>
