<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onUnload } from '@dcloudio/uni-app'
import { act, back, phase, state, toast } from '@/lib/store'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import ProfileCard from '@/components/ProfileCard.vue'
import { useDesktop } from '@/lib/webLayout'

const desktop = useDesktop()
// #endif

const form = reactive({ name: '', bio: '', avatar: 1, offer: '', seek: '', tags: '' })
const saving = ref(false)
let unloaded = false
onUnload(() => {
  unloaded = true
})
const avatars = computed(() => Array.from({ length: 10 }, (_, i) => ({ ...state.me, avatar: i + 1 })))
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
    Object.assign(form, { name, bio, avatar, offer, seek, tags: tags.join('，') })
  },
  { immediate: true },
)

async function save() {
  if (saving.value) return
  if (!form.name.trim()) return toast('请填写昵称')
  if (tags.value.length > 6) return toast('最多添加 6 个标签')
  if (tags.value.some((tag) => [...tag].length > 12)) return toast('每个标签最多 12 个字')
  saving.value = true
  try {
    const result = await act('profile', { ...form, tags: tags.value })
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
      <view class="panel">
        <view class="section-title">选择头像</view>
        <view class="row avatars">
          <view
            v-for="choice in avatars"
            :key="choice.avatar"
            class="row option"
            @tap="form.avatar = choice.avatar"
          >
            <view class="row preview" :class="{ selected: form.avatar === choice.avatar }">
              <Avatar :user="choice" :size="88" />
              <view v-if="form.avatar === choice.avatar" class="row tick">
                <DnIcon name="check" color="white" :size="24" />
              </view>
            </view>
          </view>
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
      <view class="actions">
        <!-- #ifdef H5 -->
        <button
          v-if="desktop"
          class="secondary"
          role="button"
          :tabindex="saving ? -1 : 0"
          :disabled="saving"
          @tap="back()"
          @keydown.enter.prevent="!saving && back()"
          @keydown.space.prevent="!saving && back()"
        >
          取消
        </button>
        <!-- #endif -->
        <button class="primary save" :loading="saving" :disabled="saving" @tap="save">保存资料</button>
      </view>
    </view>
    <!-- #ifdef H5 -->
    <view v-if="desktop" class="card-preview">
      <view class="section-title">资料预览</view>
      <ProfileCard :user="draft" />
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
.avatars {
  flex-wrap: wrap;
  margin: 14rpx -10rpx 0;
}
.option {
  width: 20%;
  justify-content: center;
  padding: 8rpx 0;
}
.preview {
  position: relative;
  justify-content: center;
  width: 100rpx;
  height: 100rpx;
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
}
/* #ifdef H5 */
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
  .avatars {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    margin: 14px 0 0;
  }
  .option {
    width: auto;
    padding: 0;
    cursor: pointer;
  }
  .preview {
    width: 50px;
    height: 50px;
    border-width: 2px;
  }
  .option:hover .preview:not(.selected) {
    border-color: #bfdccd;
  }
  .preview :deep(.picture) {
    width: 40px !important;
    height: 40px !important;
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
