<script setup lang="ts">
import { defineComponent, h, ref } from 'vue'
import { keyboardButton } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'

const props = defineProps<{
  mobile?: boolean
  recovering: boolean
  busy: boolean
  authenticate: (identifier: string, password: string) => Promise<void>
}>()
const emit = defineEmits<{ forgot: [] }>()
const reveal = ref(false)
const error = ref('')

// uni-app replaces template form controls. Preserve native password-manager
// autofill and read the current DOM values even if no input event fired.
const NativeInput = defineComponent({ render: () => h('input') })
const NativeSubmit = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('button', { type: 'submit' }, slots.default?.()),
})
const NativeForm = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('form', { method: 'post', onSubmit: submit, onInput: () => (error.value = '') }, slots.default?.()),
})

async function submit(event: SubmitEvent) {
  event.preventDefault()
  if (props.busy) return
  const fields = new FormData(event.currentTarget as HTMLFormElement)
  const password = String(fields.get('password') ?? '')
  const username = String(fields.get('username') ?? '').trim()
  const code = String(fields.get('recoveryCode') ?? '').replace(/[\s-]/g, '')
  if (props.recovering) {
    if (!/^[a-f0-9]{32}$/i.test(code)) {
      error.value = '请输入完整的备用恢复码，共 8 组，每组 4 位数字或字母 A–F。'
      return
    }
  } else if (!/^[a-z0-9][a-z0-9_.-]{3,31}$/i.test(username)) {
    error.value = '登录名为 4–32 位，以英文字母或数字开头，可包含下划线、点和短横线。'
    return
  }
  const length = Array.from(password).length
  if (length < 12 || length > 128) {
    error.value = '密码长度应为 12–128 个字符。'
    return
  }
  if (props.recovering && password !== fields.get('confirmation')) {
    error.value = '两次输入的新密码不一致。'
    return
  }
  error.value = ''
  try {
    await props.authenticate(props.recovering ? code : username, password)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '暂时无法登录，请稍后再试。'
  }
}
</script>

<template>
  <NativeForm
    class="web-login"
    :class="{ 'mobile-form': mobile }"
    :aria-label="recovering ? '重置密码' : '账号密码登录'"
    :aria-busy="busy"
  >
    <template v-if="recovering">
      <view class="recovery-title">重置密码</view>
      <view class="recovery-warning">
        恢复后保留原登录名，其他设备会退出。旧密码、备用码、微信绑定和 Agent 授权将失效。
        没有备用码时请联系社区负责人核实身份。
      </view>
      <view class="field-name">备用恢复码</view>
      <NativeInput
        class="web-field web-recovery-code"
        name="recoveryCode"
        type="text"
        aria-label="备用恢复码"
        placeholder="8 组，每组 4 位"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        :disabled="busy"
      />
    </template>
    <template v-else>
      <view class="field-name">登录名</view>
      <NativeInput
        class="web-field web-username"
        name="username"
        type="text"
        aria-label="登录名"
        placeholder="请输入登录名"
        autocomplete="username"
        autocapitalize="off"
        spellcheck="false"
        :disabled="busy"
      />
    </template>
    <view class="between field-name">
      {{ recovering ? '新密码' : '密码' }}
      <button
        v-if="!recovering"
        v-bind="keyboardButton"
        class="web-forgot"
        :disabled="busy"
        @tap="emit('forgot')"
      >
        {{ mobile ? '忘记密码' : '忘记密码？' }}
      </button>
    </view>
    <view class="password-row">
      <NativeInput
        class="web-field"
        :class="recovering ? 'web-new-password' : 'web-password'"
        name="password"
        :type="reveal ? 'text' : 'password'"
        :aria-label="recovering ? '新密码' : '密码'"
        :placeholder="recovering ? '12–128 个字符' : '请输入密码'"
        :autocomplete="recovering ? 'new-password' : 'current-password'"
        autocapitalize="off"
        spellcheck="false"
        :disabled="busy"
      />
      <button
        class="web-password-toggle"
        v-bind="keyboardButton"
        :aria-label="reveal ? '隐藏密码' : '显示密码'"
        :aria-pressed="reveal"
        :disabled="busy"
        @tap="reveal = !reveal"
      >
        <WebIcon v-if="mobile" :name="reveal ? 'eye-off' : 'eye'" :size="23" />
        <template v-else>{{ reveal ? '隐藏' : '显示' }}</template>
      </button>
    </view>
    <template v-if="recovering">
      <view class="field-name">确认新密码</view>
      <NativeInput
        class="web-field web-confirm-password"
        name="confirmation"
        :type="reveal ? 'text' : 'password'"
        aria-label="确认新密码"
        placeholder="再次输入新密码"
        autocomplete="new-password"
        autocapitalize="off"
        spellcheck="false"
        :disabled="busy"
      />
    </template>
    <view v-if="error" class="gate-error" role="alert">{{ error }}</view>
    <NativeSubmit
      class="primary gate-submit"
      :class="recovering ? 'web-recover-submit' : 'web-login-submit'"
      :disabled="busy"
    >
      {{ busy ? '正在核对身份…' : recovering ? '确认重置并登录' : '登录' }}
    </NativeSubmit>
  </NativeForm>
</template>

<style scoped>
.web-login {
  margin: 0;
  color: #17392d;
  font-size: 14px;
  line-height: 1.6;
}
.field-name {
  font-weight: 600;
  margin: 14px 0 6px;
}
.web-field {
  display: block;
  width: 100%;
  min-width: 0;
  height: 48px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 1px solid #c9d8cf;
  border-radius: 10px;
  background: #f9fbfa;
  font: inherit;
  font-size: 16px;
  color: #182b24;
}
.web-field:focus {
  outline: none;
  background: white;
  border-color: #167450;
  box-shadow: 0 0 0 3px #16745018;
}
.password-row {
  position: relative;
}
.password-row .web-field {
  padding-right: 64px;
}
.web-password-toggle,
.web-forgot {
  min-height: 44px;
  font-size: 14px;
  color: #126b50;
  font-weight: 600;
}
.web-forgot {
  margin: -10px 0;
  line-height: 44px;
}
.web-password-toggle {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 56px;
  line-height: 44px;
}
.gate-submit {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-radius: 11px;
  margin-top: 18px;
  min-height: 48px;
  background: #126b50;
  font-family: inherit;
  font-size: 16px;
  cursor: pointer;
}
.gate-submit:hover {
  background: #0d563f;
}
.gate-submit:disabled {
  cursor: wait;
  background: #e9efeb;
  color: #50685c;
}
.gate-submit:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.recovery-title {
  margin-top: 14px;
  font-size: 18px;
  font-weight: 650;
}
.recovery-warning {
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fff5e3;
  color: #784614;
}
.gate-error {
  color: #952f24;
  margin-top: 10px;
}
.mobile-form .field-name {
  color: #172d23;
  font-size: 16px;
  line-height: 24px;
  margin: 18px 0 7px;
}
.mobile-form .field-name:first-child {
  margin-top: 0;
}
.mobile-form .web-field {
  border-radius: 11px;
  padding-left: 15px;
  font-size: 17px;
}
.mobile-form .web-field::placeholder {
  color: #69766f;
}
.mobile-form .web-forgot {
  font-size: 15px;
}
.mobile-form .web-password-toggle {
  display: flex;
  width: 46px;
  align-items: center;
  justify-content: center;
  color: #465d52;
}
.mobile-form .gate-submit {
  margin-top: clamp(22px, 7vw, 28px);
  min-height: var(--gate-action-height, 48px);
  border-radius: 12px;
  font-size: 17px;
}
.mobile-form .recovery-title {
  margin-top: 0;
  font-size: 25px;
}
</style>
