<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onUnload } from '@dcloudio/uni-app'
import { act, back, phase, state, toast } from '@/lib/store'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'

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
  <view v-if="state.me.active" class="page editor">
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
      <view class="label">自我介绍</view>
      <textarea v-model="form.bio" class="field intro" :maxlength="160" placeholder="和大家介绍一下自己" />
      <view class="between label">
        兴趣标签
        <text class="hint">{{ tags.length }}/6</text>
      </view>
      <input v-model="form.tags" class="field" :maxlength="180" placeholder="如：骑行，独立开发，摄影" />
      <view class="hint tip">用逗号分隔，每个标签最多 12 个字</view>
    </view>
    <view class="panel support">
      <view class="section-title">社区互助</view>
      <view class="label">能提供</view>
      <textarea
        v-model="form.offer"
        class="field intro"
        :maxlength="160"
        placeholder="愿意和大家分享的技能或资源"
      />
      <view class="label">在寻找</view>
      <textarea
        v-model="form.seek"
        class="field intro"
        :maxlength="160"
        placeholder="希望找到的伙伴或得到的帮助"
      />
    </view>
    <button class="primary save" :loading="saving" :disabled="saving" @tap="save">保存资料</button>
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
</style>
