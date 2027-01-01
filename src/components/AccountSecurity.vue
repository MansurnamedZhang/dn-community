<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue'
import DnIcon from '@/components/Icon.vue'
import RecoveryReceipt from '@/components/RecoveryReceipt.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { eventTime, state } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'
import { accountInfo, changePassword, revokeDevice, rotateBackup, setupAccount } from '@/lib/webAccount'

type AccountInfo = Awaited<ReturnType<typeof accountInfo>>
type Screen = 'closed' | 'setup' | 'overview' | 'password' | 'backup' | 'receipt' | 'revoke'

const emit = defineEmits<{ deviceCodesChanged: [] }>()
const dialog = ref<HTMLDialogElement>()
const credentials = ref<HTMLFormElement>()
const screen = ref<Screen>('closed')
const info = ref<AccountInfo>()
const target = ref<AccountInfo['devices'][number]>()
const busy = ref(false)
const error = ref('')
const revealed = ref(false)
const receipt = ref('')
const owner = state.me.id
let disposed = false
onUnmounted(() => {
  disposed = true
  receipt.value = ''
})

const backupAction = computed(() => (info.value?.hasBackup ? '更换备用码' : '领取备用码'))
const title = computed(
  () =>
    ({
      closed: '',
      setup: '设置登录账号',
      overview: '账号与安全',
      password: '修改密码',
      backup: backupAction.value,
      receipt: '保存你的备用码',
      revoke: target.value ? '退出这台设备？' : '退出其他所有设备？',
    })[screen.value],
)

function show(next: Screen) {
  error.value = ''
  revealed.value = false
  screen.value = next
  nextTick(() => {
    if (!dialog.value || screen.value !== next) return
    dialog.value.scrollTop = 0
    dialog.value.querySelector<HTMLElement>('.security-title')?.focus()
  })
}

function open() {
  if (!dialog.value || dialog.value.open) return
  if (typeof dialog.value.showModal === 'function') dialog.value.showModal()
  else dialog.value.setAttribute('open', '')
  if (state.me.webLoginSet) load()
  else show('setup')
}

function close() {
  if (busy.value || receipt.value) return
  if (dialog.value?.close) dialog.value.close()
  else dialog.value?.removeAttribute('open')
  info.value = undefined
  target.value = undefined
  show('closed')
}

async function run(action: () => Promise<void>) {
  if (busy.value || disposed || owner !== state.me.id) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
}

function load() {
  receipt.value = ''
  info.value = undefined
  show('overview')
  return run(async () => {
    info.value = await accountInfo()
  })
}

function submit() {
  if (!credentials.value || busy.value) return
  const values = new FormData(credentials.value)
  const username = String(values.get('username') || '').trim()
  const current = String(values.get('currentPassword') || '')
  const password = String(values.get('password') || '')
  const mode = screen.value
  if (mode === 'setup' && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{3,31}$/.test(username)) {
    error.value = '登录名需为 4–32 位，且以英文字母或数字开头。'
    return
  }
  if (mode !== 'setup' && !current) {
    error.value = '请输入当前密码。'
    return
  }
  if (mode !== 'backup') {
    const length = Array.from(password).length
    if (length < 12 || length > 128) {
      error.value = '密码长度应为 12–128 个字符。'
      return
    }
    if (password !== values.get('confirmPassword')) {
      error.value = '两次输入的密码不一致，请重新确认。'
      return
    }
  }
  return run(async () => {
    const code =
      mode === 'setup'
        ? await setupAccount(username, password)
        : mode === 'password'
          ? await changePassword(current, password)
          : await rotateBackup(current)
    if (disposed || owner !== state.me.id) return
    if (mode === 'password') emit('deviceCodesChanged')
    receipt.value = code
    show('receipt')
  })
}

function askRevoke(device?: AccountInfo['devices'][number]) {
  target.value = device
  show('revoke')
}

function revoke() {
  return run(async () => {
    const id = target.value?.id ?? 'others'
    await revokeDevice(id)
    emit('deviceCodesChanged')
    if (info.value)
      info.value.devices = info.value.devices.filter(
        (item) => item.current || (id !== 'others' && id !== item.id),
      )
    target.value = undefined
    show('overview')
  })
}
</script>

<template>
  <view class="panel security-card" :class="{ invitation: !state.me.webLoginSet }">
    <button v-if="state.me.webLoginSet" v-bind="keyboardButton" class="row account-security-open" @tap="open">
      <DnIcon name="shield-check" color="green" :size="38" aria-hidden="true" />
      账号与安全
      <WebIcon name="chevron-right" color="#78837d" :size="18" />
    </button>
    <template v-else>
      <view class="row card-title">
        <DnIcon name="shield-check" color="green" :size="38" aria-hidden="true" />
        账号与安全
      </view>
      <view class="card-copy">设置登录名和密码，换设备也能登录。忘记密码时可用备用码找回账号。</view>
      <button v-bind="keyboardButton" class="primary account-setup" @tap="open">设置登录账号</button>
    </template>
    <dialog
      ref="dialog"
      class="account-security-dialog"
      aria-labelledby="security-heading"
      @cancel.prevent="close"
    >
      <view class="between security-heading">
        <h2 id="security-heading" class="security-title" tabindex="-1">{{ title }}</h2>
        <button
          v-if="!receipt"
          v-bind="keyboardButton"
          class="row account-security-close"
          :disabled="busy"
          aria-label="关闭"
          @tap="close"
        >
          <WebIcon name="x" />
        </button>
      </view>
      <RecoveryReceipt v-if="screen === 'receipt'" :code="receipt" @done="load" />
      <template v-else-if="screen === 'overview'">
        <view v-if="busy" role="status">正在读取账号信息…</view>
        <template v-else-if="info">
          <view class="security-info">
            <view class="caption">登录名</view>
            <view class="username">{{ info.username }}</view>
          </view>
          <button v-bind="keyboardButton" class="between account-password" @tap="show('password')">
            修改密码
            <WebIcon name="chevron-right" :size="18" />
          </button>
          <button v-bind="keyboardButton" class="between account-backup" @tap="show('backup')">
            {{ backupAction }}
            <WebIcon name="chevron-right" :size="18" />
          </button>
          <view v-if="!info.hasBackup" class="notice">
            暂无可用备用码。请领取一份，以便忘记密码时恢复账号。
          </view>
          <view class="row devices-title">
            <WebIcon name="monitor-smartphone" :size="18" />
            登录设备
          </view>
          <view v-for="device in info.devices" :key="device.id" class="between device-row">
            <view>
              {{ device.label }}
              <view class="caption">{{ eventTime(device.expires) }} 到期</view>
            </view>
            <text v-if="device.current" class="tag">当前设备</text>
            <button v-else v-bind="keyboardButton" class="device-revoke" @tap="askRevoke(device)">
              退出
            </button>
          </view>
          <button
            v-if="info.devices.some((device) => !device.current)"
            v-bind="keyboardButton"
            class="secondary devices-revoke-others"
            @tap="askRevoke()"
          >
            退出其他所有设备
          </button>
        </template>
        <template v-else>
          <view role="alert" class="security-error">{{ error }}</view>
          <button v-bind="keyboardButton" class="secondary" @tap="load">重试</button>
        </template>
      </template>
      <template v-else-if="screen === 'revoke'">
        <view>
          {{
            target ? '「' + target.label + '」' : '其他设备'
          }}需要重新登录。当前设备将保持登录，未使用的设备登录码和扫码授权会失效。
        </view>
        <view v-if="!target || target.identityOnly" class="notice">
          如有微信登录绑定，将一并解除，避免原设备自动登录。请确认已保存网页登录方式。
        </view>
        <view v-if="error" role="alert" class="security-error">{{ error }}</view>
        <view class="row security-actions">
          <button v-bind="keyboardButton" class="secondary" :disabled="busy" @tap="show('overview')">
            取消
          </button>
          <button
            v-bind="keyboardButton"
            class="primary device-revoke-confirm"
            :disabled="busy"
            @tap="revoke"
          >
            {{ busy ? '正在退出…' : '确认退出' }}
          </button>
        </view>
      </template>
      <!-- Native H5 fields let browsers identify username, current-password and new-password. -->
      <component
        :is="'form'"
        v-else-if="screen !== 'closed'"
        ref="credentials"
        method="post"
        @submit.prevent="submit"
        @input="error = ''"
      >
        <template v-if="screen === 'setup'">
          <div class="field-label">登录名</div>
          <component
            :is="'input'"
            class="credential"
            name="username"
            type="text"
            aria-label="登录名"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            :readonly="busy"
            placeholder="例如 camp_2026"
          />
          <view class="caption">
            4–32 位，不区分大小写，以英文字母或数字开头，可用下划线、点和短横线。登录名仅本人可见。
          </view>
        </template>
        <template v-else>
          <component
            :is="'input'"
            type="hidden"
            name="username"
            :value="info?.username"
            autocomplete="username"
          />
          <view v-if="screen === 'password'" class="notice">
            修改密码后，其他设备会退出登录，原微信绑定和 Agent 授权将撤销，旧备用码也会失效。
          </view>
          <view v-else class="notice">
            {{
              info?.hasBackup ? '更换后旧备用码立即失效。' : '输入当前密码，领取一份新备用码。'
            }}新码仅展示一次。
          </view>
          <div class="field-label">当前密码</div>
          <component
            :is="'input'"
            class="credential"
            name="currentPassword"
            :type="revealed ? 'text' : 'password'"
            autocomplete="current-password"
            aria-label="当前密码"
            autocapitalize="none"
            spellcheck="false"
            :readonly="busy"
          />
        </template>
        <template v-if="screen !== 'backup'">
          <div class="field-label">{{ screen === 'setup' ? '登录密码' : '新密码' }}</div>
          <component
            :is="'input'"
            class="credential"
            name="password"
            :type="revealed ? 'text' : 'password'"
            autocomplete="new-password"
            :aria-label="screen === 'setup' ? '登录密码' : '新密码'"
            placeholder="12–128 个字符"
            autocapitalize="none"
            spellcheck="false"
            :readonly="busy"
          />
          <div class="field-label">确认密码</div>
          <component
            :is="'input'"
            class="credential"
            name="confirmPassword"
            :type="revealed ? 'text' : 'password'"
            autocomplete="new-password"
            aria-label="确认密码"
            placeholder="再输入一次"
            autocapitalize="none"
            spellcheck="false"
            :readonly="busy"
          />
        </template>
        <button
          v-bind="keyboardButton"
          class="password-toggle"
          :aria-pressed="revealed"
          @tap="revealed = !revealed"
        >
          {{ revealed ? '隐藏密码' : '显示密码' }}
        </button>
        <view v-if="error" role="alert" class="security-error">{{ error }}</view>
        <view class="row security-actions">
          <button
            v-if="screen !== 'setup'"
            v-bind="keyboardButton"
            class="secondary"
            :disabled="busy"
            @tap="show('overview')"
          >
            返回
          </button>
          <component :is="'button'" type="submit" class="primary account-security-submit" :disabled="busy">
            {{ busy ? '正在保存…' : screen === 'setup' ? '确认设置' : title }}
          </component>
        </view>
      </component>
    </dialog>
  </view>
</template>

<style scoped>
.security-card {
  margin-top: 15px;
  padding: 6px 16px;
  color: #1c352c;
  font-size: 15px;
}
.security-card.invitation {
  background: #eef8f1;
  border: 1px solid #cde5d6;
  padding: 16px;
}
.card-title,
.account-security-open,
.devices-title {
  gap: 9px;
  font-weight: 650;
}
.account-security-open {
  width: 100%;
  min-height: 44px;
}
.account-security-open .web-icon {
  margin-left: auto;
}
.card-copy {
  font-size: 13px;
  margin: 8px 0 14px;
  color: #486658;
  line-height: 1.65;
}
.security-card .primary,
.security-card .secondary {
  font-size: 15px;
  min-height: 44px;
  padding: 8px 14px;
  width: 100%;
}
.account-security-dialog {
  position: fixed;
  inset: 0;
  border: 0;
  border-radius: 22px;
  box-sizing: border-box;
  padding: 16px 22px 24px;
  width: min(440px, calc(100vw - 28px));
  max-height: calc(100vh - 36px);
  max-height: calc(100dvh - 36px);
  margin: auto;
  background: white;
  box-shadow: 0 12px 58px #0b331e24;
  color: #1c352c;
  font-size: 14px;
  line-height: 1.6;
  overflow: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  z-index: 1000;
}
.account-security-dialog:not([open]) {
  display: none;
}
.account-security-dialog::backdrop {
  background: rgba(12, 36, 28, 0.45);
}
.security-heading {
  margin-bottom: 14px;
}
.security-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  outline: none;
}
.account-security-close {
  width: 44px;
  height: 44px;
  margin-right: -10px;
  justify-content: center;
  color: #526a5e;
}
.security-info,
.notice {
  background: #eef7f1;
  border-radius: 12px;
  padding: 12px 14px;
  margin-bottom: 8px;
}
.notice {
  background: #fff6e7;
  color: #815019;
  font-size: 13px;
}
.username {
  font-size: 17px;
  font-weight: 600;
}
.caption {
  font-size: 13px;
  color: #596f63;
  margin-top: 3px;
}
.account-password,
.account-backup,
.device-row {
  min-height: 50px;
  gap: 10px;
  width: 100%;
}
.account-password,
.account-backup,
.password-toggle {
  font-weight: 600;
  color: #126b50;
}
.account-password {
  border-radius: 0;
  border-bottom: 1px solid #e6eee8;
}
.device-row + .device-row {
  border-top: 1px solid #e6eee8;
}
.devices-title {
  margin: 18px 0 4px;
  font-size: 16px;
}
.device-row {
  padding: 8px 0;
}
.device-row .tag {
  font-size: 12px;
}
.device-revoke,
.password-toggle {
  min-height: 44px;
  min-width: 44px;
}
.device-revoke {
  flex: none;
  color: #a34331;
}
.devices-revoke-others {
  margin-top: 12px;
}
.field-label {
  font-weight: 600;
  margin: 12px 0 5px;
}
.credential {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 46px;
  padding: 0 12px;
  border: 1px solid #dce6df;
  border-radius: 10px;
  color: #172923;
  background: #f7faf8;
  font-size: 16px;
}
.credential:focus,
.account-security-submit:focus-visible {
  outline: 2px solid #338361;
  outline-offset: 1px;
}
.password-toggle {
  margin-left: auto;
  width: fit-content;
  font-size: 13px;
}
.security-error {
  margin: 0 0 12px;
  color: #a34331;
}
.security-actions {
  gap: 10px;
  margin-top: 10px;
}
.security-actions .secondary {
  flex: 1;
}
.account-security-submit {
  border: 0;
  flex: 2;
  font-family: inherit;
  cursor: pointer;
}
.account-security-submit:disabled {
  opacity: 0.6;
  cursor: wait;
}
</style>
