<script setup lang="ts">
import { computed, ref } from 'vue'
import { badgeLimit, badgePresets, badgeProblem, badgeTones } from '@/lib/memberBadges'
import type { BadgeTone, Member } from '@/lib/model'
import MemberName from '@/components/MemberName.vue'

const props = defineProps<{ user: Member; busy: boolean }>()
const emit = defineEmits<{
  (event: 'cancel'): void
  (event: 'save', badge: NonNullable<Member['badge']> | null): void
}>()

const colors: Record<BadgeTone, string> = { blue: '蓝', amber: '橙', violet: '紫', rose: '莓红' }
const label = ref(props.user.badge?.label ?? '')
const tone = ref<BadgeTone>(props.user.badge?.tone ?? badgeTones[0])
const length = computed(() => [...label.value.trim()].length)
const problem = computed(() => badgeProblem(label.value))
const badge = computed(() => ({ label: label.value.trim(), tone: tone.value }))
const preview = computed(() => ({ ...props.user, badge: problem.value ? undefined : badge.value }))
const unchanged = computed(
  () => props.user.badge?.label === badge.value.label && props.user.badge.tone === tone.value,
)

function choosePreset(preset: NonNullable<Member['badge']>) {
  label.value = preset.label
  tone.value = preset.tone
}

function save() {
  if (!props.busy && !problem.value && !unchanged.value) emit('save', badge.value)
}
</script>

<template>
  <view class="badge-editor">
    <view class="between">
      <text class="badge-title">马甲名称</text>
      <text class="badge-hint">{{ length }}/{{ badgeLimit }}</text>
    </view>
    <input
      v-model="label"
      class="field badge-input"
      aria-label="马甲名称"
      placeholder="输入名称，或选用下方预设"
      :maxlength="24"
      :disabled="busy"
      confirm-type="done"
      @confirm="save"
    />
    <view v-if="label && problem" class="badge-error">{{ problem }}</view>
    <view class="row badge-options badge-presets">
      <button
        v-for="preset in badgePresets"
        :key="preset.label"
        class="badge-control badge-preset"
        :class="{ picked: preset.label === badge.label && preset.tone === tone }"
        :aria-pressed="preset.label === badge.label && preset.tone === tone"
        :disabled="busy"
        @tap="choosePreset(preset)"
      >
        {{ preset.label }}
      </button>
    </view>
    <view class="row badge-options">
      <text class="badge-title">配色</text>
      <button
        v-for="color in badgeTones"
        :key="color"
        class="badge-control badge-tone"
        :class="[color, { chosen: color === tone }]"
        :aria-pressed="color === tone"
        :disabled="busy"
        @tap="tone = color"
      >
        {{ colors[color] }}
      </button>
    </view>
    <view class="row badge-preview">
      <text class="badge-hint">预览</text>
      <view class="badge-name"><MemberName :user="preview" wrap /></view>
    </view>
    <view class="badge-hint">马甲仅用于展示，不授予管理权限。</view>
    <view class="row badge-buttons">
      <button v-if="user.badge" class="badge-control badge-remove" :disabled="busy" @tap="emit('save', null)">
        撤销马甲
      </button>
      <button class="secondary badge-control badge-cancel" :disabled="busy" @tap="emit('cancel')">
        取消
      </button>
      <button class="primary badge-control badge-save" :disabled="busy || !!problem || unchanged" @tap="save">
        保存
      </button>
    </view>
  </view>
</template>

<style scoped>
.badge-editor {
  margin-top: 12px;
  padding: 14px;
  border-radius: 12px;
  background: #f5f8f6;
  font-size: 14px;
}
.badge-title,
.badge-name {
  font-weight: 600;
}
.badge-hint,
.badge-error {
  color: #62736a;
  font-size: 12px;
  line-height: 1.6;
}
.badge-editor .badge-input {
  margin-top: 6px;
  background: white;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #dbe5de;
  border-radius: 9px;
  font-size: 14px;
}
.badge-editor .badge-input:focus-within {
  border-color: #167450;
}
.badge-error {
  color: #ab3c32;
  margin-top: 4px;
}
.badge-options,
.badge-buttons {
  margin-top: 10px;
  gap: 8px;
  flex-wrap: wrap;
}
.badge-editor .badge-control {
  margin: 0;
  font-size: 13px;
  padding: 0 10px;
  min-height: 34px;
  line-height: 32px;
  border-radius: 9px;
}
.badge-preset {
  background: white;
  color: #365e4b;
  border: 1px solid #dbe5de;
}
.badge-preset.picked {
  color: #126b50;
  border-color: #167450;
  background: #e2f2e9;
}
@media screen and (max-width: 420px) {
  .badge-presets .badge-preset {
    flex: 1 1 calc(50% - 4px);
  }
}
.badge-editor .badge-tone {
  border: 1px solid transparent;
  min-width: 40px;
  padding: 0 7px;
}
.badge-tone.blue {
  background: #e9f3ff;
  color: #255b94;
}
.badge-tone.amber {
  background: #fff2da;
  color: #905016;
}
.badge-tone.violet {
  background: #f2edff;
  color: #6b46a0;
}
.badge-tone.rose {
  background: #fcebf1;
  color: #a63c63;
}
.badge-editor .chosen {
  border-color: currentColor;
  font-weight: 700;
}
.badge-preview {
  margin: 12px 0 5px;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid #dbe5de;
}
.badge-name {
  min-width: 0;
  flex: 1;
}
.badge-buttons {
  justify-content: flex-end;
}
.badge-editor .badge-remove {
  padding: 0;
  margin-right: auto;
  color: #ab3c32;
  background: transparent;
}
</style>
