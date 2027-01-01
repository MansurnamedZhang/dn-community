<script setup lang="ts">
import { back, now, phase, state } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
import { useAccess, actions, dateTime, label, presets } from './useAccess'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import { keyboardButton } from '@/lib/webLayout'
// #endif
let origin = import.meta.env.VITE_DN_WEB_ORIGIN || ''
// #ifdef H5
origin = window.location.origin
// #endif
const api = origin + '/api/agent/v1'
const mcp = origin + '/api/agent/mcp'
const endpoints = [
  { title: '远程 MCP', value: mcp },
  { title: 'HTTP API', value: api },
  { title: 'OpenAPI', value: api + '/openapi.json' },
]
const config = `[mcp_servers.dn_community]
url = "${mcp}"
bearer_token_env_var = "DN_COMMUNITY_TOKEN"`
function keydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
const {
  allowed,
  screen,
  keys,
  history,
  editing,
  issuedName,
  issuedPaused,
  copied,
  manualAvailable,
  manualCopy,
  loaded,
  pending,
  error,
  unconfirmed,
  selectedPreset,
  target,
  scopeOptions,
  previewOnly,
  scopes,
  name,
  nameLength,
  days,
  hasWrite,
  rotating,
  expanded,
  valid,
  changeScreen,
  start,
  select,
  request,
  save,
  copy,
} = useAccess()
</script>
<template>
  <!-- #ifdef H5 -->
  <PageBar title="Agent 授权" />
  <!-- #endif -->
  <view v-if="allowed" class="agent-access" @keydown="keydown">
    <view v-if="screen === 'form'" class="form-heading row">
      <button role="button" tabindex="0" class="back-list" :disabled="!!pending" @tap="changeScreen('list')">
        取消
      </button>
      <view class="heading">{{ !editing ? '新建授权' : rotating ? '换发令牌' : '调整权限' }}</view>
    </view>
    <view v-else-if="screen !== 'issued'" class="agent-tabs">
      <button
        role="button"
        tabindex="0"
        class="agent-list"
        :class="{ chosen: screen === 'list' }"
        @tap="changeScreen('list')"
      >
        我的授权
      </button>
      <button
        role="button"
        tabindex="0"
        class="agent-history"
        :class="{ chosen: screen === 'history' }"
        @tap="changeScreen('history')"
      >
        使用记录
      </button>
      <button
        role="button"
        tabindex="0"
        class="agent-guide"
        :class="{ chosen: screen === 'guide' }"
        @tap="changeScreen('guide')"
      >
        接入指南
      </button>
      <button role="button" tabindex="0" class="agent-refresh" :disabled="!!pending" @tap="request('list')">
        {{ pending === 'list' ? '刷新中' : '刷新' }}
      </button>
    </view>
    <view v-if="error && screen !== 'form'" class="error" role="alert">{{ error }}</view>
    <view v-if="screen === 'list'">
      <view class="overview">
        <view class="row lead">
          <view class="seal"><DnIcon name="shield-check" :size="49" color="green" /></view>
          <view>
            <view class="heading">连接你的 Agent</view>
            <view class="sub">当前身份 · {{ state.me.name }}</view>
          </view>
        </view>
        <view class="intro">为每个工具单独授权。Agent 只能以你的身份执行所选操作，随时可以暂停。</view>
        <button
          role="button"
          tabindex="0"
          class="agent-new"
          :disabled="!loaded || !!pending || !!unconfirmed || keys.length >= 10"
          @tap="start()"
        >
          ＋ 新建授权
        </button>
      </view>
      <view class="section between">
        <text>已授权的工具</text>
        <text class="small">{{ loaded ? keys.length + ' / 10' : '正在核对' }}</text>
      </view>
      <view v-if="loaded && !keys.length" class="sheet placeholder">
        <view class="caption">还没有连接工具</view>
        <view class="sub">首次尝试可以选择只读助手，先让它查找近期活动。</view>
      </view>
      <view v-if="keys.length >= 10" class="notice">
        已达 10 个授权。换发令牌不占新名额，也可以先撤销不用的授权。
      </view>
      <view class="key-grid">
        <view v-for="key in keys" :key="key.id" class="sheet agent-key">
          <view class="between headline">
            <view class="caption">{{ key.name }}</view>
            <text class="badge" :class="{ paused: key.paused || key.expiresAt <= now }">
              {{
                key.expiresAt <= now
                  ? '已过期'
                  : key.paused
                    ? '已暂停'
                    : key.previewOnly
                      ? '仅预览'
                      : '已启用'
              }}
            </text>
          </view>
          <view v-if="key.id === unconfirmed" class="error">上次未确认复制令牌，请换发或撤销此授权。</view>
          <view class="granted-scopes">
            <text v-for="s in key.scopes" :key="s">{{ label(s) }}</text>
          </view>
          <view class="details">
            <view>有效至 {{ dateTime(key.expiresAt) }}</view>
            <view>最近使用 {{ key.lastUsedAt ? dateTime(key.lastUsedAt) : '暂无记录' }}</view>
          </view>
          <view class="tools" v-if="key.expiresAt > now">
            <button
              role="button"
              tabindex="0"
              class="agent-edit"
              :disabled="!!pending || !loaded"
              @tap="start(key)"
            >
              调整权限
            </button>
            <button
              role="button"
              tabindex="0"
              class="agent-rotate"
              :disabled="!!pending || !loaded || (!!unconfirmed && unconfirmed !== key.id)"
              @tap="start(key, true)"
            >
              换发令牌
            </button>
            <button
              v-if="key.paused"
              role="button"
              tabindex="0"
              class="agent-resume"
              :disabled="!!pending || !loaded"
              @tap="request('resume', key)"
            >
              恢复
            </button>
            <button
              v-else
              role="button"
              tabindex="0"
              class="agent-pause"
              :disabled="!!pending || !loaded"
              @tap="request('pause', key)"
            >
              暂停
            </button>
            <button
              role="button"
              tabindex="0"
              class="agent-revoke"
              :disabled="!!pending || !loaded"
              @tap="request('revoke', key)"
            >
              撤销
            </button>
          </view>
        </view>
      </view>
      <view v-if="keys.length" class="footnote">令牌仅在签发时可复制。换发后，旧令牌立即失效。</view>
    </view>

    <view v-else-if="screen === 'form'" class="form-grid">
      <view class="sheet settings">
        <view class="between">
          <view class="caption">工具名称</view>
          <text class="small" :class="{ over: nameLength > 32 }">{{ nameLength }} / 32</text>
        </view>
        <input
          class="agent-name"
          v-model="name"
          :disabled="!!pending"
          maxlength="80"
          placeholder="例如 Codex · 活动助手"
          aria-label="工具名称"
        />
        <view class="caption">快捷选择</view>
        <view class="options">
          <button
            v-for="(preset, i) in presets"
            :key="preset.title"
            role="button"
            tabindex="0"
            :disabled="!!pending"
            class="preset"
            :class="{ active: selectedPreset === i }"
            :aria-pressed="selectedPreset === i"
            @tap="scopes = [...preset.scopes]"
          >
            {{ preset.title }}
          </button>
        </view>
        <view class="between">
          <view class="caption">允许的操作</view>
          <text class="small">已选 {{ scopes.length }} 项</text>
        </view>
        <view class="scope-grid">
          <button
            v-for="p in scopeOptions"
            :key="p.id"
            role="button"
            tabindex="0"
            class="agent-scope"
            :class="{ active: p.checked }"
            :data-scope="p.id"
            :aria-pressed="p.checked"
            :disabled="!!pending || p.disabled"
            @tap="select(p.id)"
          >
            <view class="mark">{{ p.checked ? '✓' : '' }}</view>
            <view>
              <view class="scope-title">{{ p.title }}</view>
              <view class="scope-hint">{{ p.hint }}</view>
            </view>
          </button>
        </view>
        <view id="agent-image-hint" class="sub">
          {{
            target
              ? '可为' +
                target +
                '配图，' +
                (scopes.includes('images:upload') ? '每次最多 3 张。' : '需另选「上传图片」。')
              : '先选择发起活动或发布帖子，才能上传图片。'
          }}
        </view>
        <view v-if="scopes.includes('posts:edit')" class="notice">
          编辑需同时允许查看帖子。可改本人话题和动态的标题、正文和分类，保留原图和视频。
        </view>
      </view>
      <view class="sheet summary">
        <view class="row identity">
          <DnIcon name="shield-check" color="green" :size="39" />
          <view class="caption">授权给 {{ name.trim() || '新工具' }}</view>
        </view>
        <view class="sub">以「{{ state.me.name }}」的身份使用</view>
        <view v-if="!editing || rotating" class="setting">
          <view class="caption">有效期</view>
          <view class="options">
            <button
              v-for="n in [7, 30, 90]"
              :key="n"
              role="button"
              tabindex="0"
              class="agent-days"
              :data-days="n"
              :disabled="!!pending"
              :class="{ active: days === n }"
              :aria-pressed="days === n"
              @tap="days = n"
            >
              {{ n }} 天
            </button>
          </view>
        </view>
        <view v-else class="setting sub">到期时间不变 · {{ dateTime(editing.expiresAt) }}</view>
        <view class="setting">
          <view class="caption">执行方式</view>
          <view v-if="hasWrite" class="options">
            <button
              role="button"
              tabindex="0"
              class="agent-preview"
              :disabled="!!pending"
              :aria-pressed="previewOnly"
              :class="{ active: previewOnly }"
              @tap="previewOnly = true"
            >
              仅预览
            </button>
            <button
              role="button"
              tabindex="0"
              class="agent-live"
              :disabled="!!pending"
              :aria-pressed="!previewOnly"
              :class="{ active: !previewOnly }"
              @tap="previewOnly = false"
            >
              允许执行
            </button>
          </view>
          <view class="sub">
            {{
              !hasWrite
                ? '仅查询，不会更改社区内容。'
                : previewOnly
                  ? '可读取已授权内容，写操作必须使用 dryRun 预览。'
                  : '工具可以直接执行已勾选的操作，无需逐次确认。'
            }}
          </view>
        </view>
        <view v-if="rotating" class="notice">
          {{ expanded ? '新增权限或解除预览限制需要换发令牌。' : '' }}旧令牌将立即失效，请更新工具配置。{{
            editing?.paused ? '换发后仍保持暂停。' : ''
          }}
        </view>
        <view v-else-if="editing" class="notice neutral">保存后立即生效，原令牌可继续使用。</view>
        <view v-else class="sub guidance">令牌仅在签发后可复制，请妥善保存。</view>
        <view v-if="error" class="error" role="alert">{{ error }}</view>
        <button role="button" tabindex="0" class="solid agent-create" :disabled="!valid" @tap="save">
          {{ pending ? '处理中…' : !editing ? '生成令牌' : rotating ? '确认换发' : '保存调整' }}
        </button>
      </view>
    </view>
    <view v-else-if="screen === 'issued'" class="sheet agent-issued">
      <view class="seal"><DnIcon name="circle-check" color="green" :size="60" /></view>
      <view class="heading">令牌已生成</view>
      <view class="sub">{{ issuedName }} · {{ issuedPaused ? '已暂停，恢复后可用' : days + ' 天有效' }}</view>
      <view class="agent-token">••••　••••　••••　••••</view>
      <view class="sub">只在这里提供复制。离开页面或切到后台后无法找回，丢失时可换发。</view>
      <view class="sub">请粘贴到工具的密钥设置中，勿发送到聊天或提交至代码库。</view>
      <button role="button" tabindex="0" class="solid agent-copy" @tap="copy()">
        {{ copied ? '已复制 · 再复制一次' : '复制令牌' }}
      </button>
      <!-- #ifdef H5 -->
      <button v-if="manualAvailable" role="button" tabindex="0" class="agent-manual" @tap="manualCopy">
        手动复制（会显示令牌）
      </button>
      <!-- #endif -->
      <button role="button" tabindex="0" class="agent-hide" @tap="changeScreen('list')">完成并关闭</button>
    </view>
    <view v-else-if="screen === 'history'" class="sheet activity-log">
      <view class="caption">最近 30 天</view>
      <view class="sub">最近 50 条授权变更与实际写入，按北京时间显示。不记录查询、预览和正文。</view>
      <view v-if="loaded && !history.length" class="placeholder sub">暂无记录</view>
      <view v-for="(item, index) in history" :key="index" class="log-item">
        <view>
          <view class="log-action">{{ actions[item.action] || item.action }}</view>
          <view class="sub">{{ item.name }}</view>
        </view>
        <text class="small">{{ dateTime(item.at) }}</text>
      </view>
    </view>
    <view v-else-if="screen === 'guide'" class="instructions guide-grid">
      <view class="sheet">
        <view class="caption">选择连接方式</view>
        <view class="sub">
          支持远程 MCP 和 HTTP API。在工具的授权设置里使用 Bearer 令牌。先调用 agent_info 或 GET /me
          核对身份和权限。
        </view>
        <view v-for="e in endpoints" :key="e.title" class="agent-endpoint">
          <view class="between">
            <text>{{ e.title }}</text>
            <button role="button" tabindex="0" @tap="copy(e.value)">复制地址</button>
          </view>
          <text selectable class="address">{{ e.value }}</text>
        </view>
        <view class="caption setting">连接 Codex</view>
        <view class="sub">
          在运行环境中设置 DN_COMMUNITY_TOKEN，再将下列配置加入 ~/.codex/config.toml 后重启 Codex。
        </view>
        <text selectable class="config">{{ config }}</text>
        <button role="button" tabindex="0" class="copy-config" @tap="copy(config)">
          复制配置（不含令牌）
        </button>
      </view>
      <view class="sheet">
        <view class="caption">先预览，再执行</view>
        <view class="sub">
          写操作先传 dryRun: true 预览。仅预览令牌不能提交修改。换发新令牌后，请同步更新工具里的密钥。
        </view>
        <view class="caption setting">如何修改本人帖子</view>
        <view class="sub">
          单独勾选「编辑本人帖子」。调用 get_post 核对 mine 为真，再将 version 和改动字段交给
          edit_post。发生版本冲突时，先取回最新内容并核对。
        </view>
        <text selectable class="config">POST /posts/{entryId}/edit</text>
        <view class="image-guide">
          <view class="caption setting">如何发布带图内容</view>
          <view class="sub">
            同时勾选上传图片和对应的发布权限。通过 create_event 或 create_post 在 images 中按顺序传入最多 3 张
            JPEG、PNG 或 WebP 图片，每张小于 1.5 MiB。请在本地编码。
          </view>
          <text selectable class="config">data:image/png;base64,...</text>
        </view>
      </view>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">
    请使用在册成员账号登录共享社区，点此返回
  </view>
</template>
<style scoped>
.agent-access {
  max-width: 1000px;
  margin: 0 auto;
  padding: 16px 15px calc(40px + env(safe-area-inset-bottom));
  color: #162f27;
  font-size: 14px;
  line-height: 1.54;
  overflow-wrap: anywhere;
}
.agent-access button {
  border-radius: 10px;
  font-weight: 600;
  color: #146b50;
  font-size: 14px;
  min-width: 0;
  min-height: 40px;
  line-height: 1.4;
  display: flex;
  align-items: center;
  justify-content: center;
}
.agent-access button[disabled] {
  opacity: 0.49;
}
.agent-access button:focus-visible {
  outline: 2px solid #327a62;
  outline-offset: 2px;
}
.agent-tabs,
.form-heading {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 0 1px 16px;
  border-bottom: 1px solid #dce7e0;
}
.agent-tabs button {
  position: relative;
  color: #607268;
  font-size: 15px;
  font-weight: 500;
  min-height: 46px;
  white-space: nowrap;
}
.agent-tabs .chosen {
  color: #106c4e;
  font-weight: 700;
}
.chosen:before {
  content: '';
  position: absolute;
  height: 3px;
  bottom: 0;
  background: #157652;
  left: 15%;
  right: 15%;
  border-radius: 4px;
}
.agent-tabs .agent-refresh {
  font-size: 13px;
  margin-left: auto;
  color: #177255;
}
.agent-access .heading {
  font-size: 21px;
  line-height: 1.35;
  font-weight: 700;
  letter-spacing: -0.3px;
}
.sheet,
.overview {
  border-radius: 18px;
  border: 1px solid #e2eae4;
  padding: 19px 17px;
  min-width: 0;
  background: white;
  box-shadow: 0 2px 5px rgba(27, 62, 45, 0.024);
}
.overview {
  position: relative;
  overflow: hidden;
  background: #104739;
  color: white;
  padding: 21px;
  border: 0;
}
.overview::before,
.overview::after {
  content: '';
  position: absolute;
  pointer-events: none;
  width: 300px;
  height: 300px;
  right: -170px;
  top: -140px;
  border: 1px solid rgba(206, 250, 200, 0.14);
  border-radius: 50%;
}
.overview::after {
  right: -140px;
  top: -110px;
}
.lead,
.identity {
  gap: 12px;
}
.seal {
  background: #ddf5c9;
  padding: 11px;
  border-radius: 16px;
  display: inline-flex;
}
.agent-access .sub,
.footnote,
.small,
.details {
  font-size: 13px;
  color: #62776f;
  line-height: 1.65;
}
.agent-access .sub {
  margin-top: 5px;
}
.overview .sub,
.intro {
  color: #cbe6da;
}
.intro {
  margin-top: 15px;
  font-size: 14px;
}
.overview .agent-new {
  position: relative;
  margin-top: 19px;
  min-height: 44px;
  background: #d5f299;
  color: #103f33;
  font-size: 15px;
}
.section {
  margin: 24px 3px 12px;
  font-size: 17px;
  font-weight: 650;
}
.small {
  white-space: nowrap;
  font-weight: 400;
}
.caption {
  font-size: 16px;
  font-weight: 650;
  line-height: 1.5;
  min-width: 0;
}
.placeholder {
  text-align: center;
  padding: 36px 22px;
}
.granted-scopes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 16px 0;
}
.granted-scopes text,
.badge {
  color: #436057;
  background: #f2f6f4;
  padding: 3px 9px;
  font-size: 12px;
  border-radius: 6px;
}
.badge {
  color: #116944;
  background: #e4f6eb;
  flex: none;
  font-weight: 600;
  border-radius: 24px;
}
.paused {
  color: #8e5920;
  background: #fbf0d9;
}
.details {
  line-height: 1.8;
}
.headline {
  gap: 12px;
}
.footnote {
  text-align: center;
  padding: 18px 0;
}
.tools {
  display: grid;
  grid-template-columns: 1.4fr 1.4fr 0.9fr 0.9fr;
  gap: 5px;
  margin-top: 16px;
  padding-top: 11px;
  border-top: 1px solid #edf1ef;
}
.tools button {
  font-size: 13px;
  min-height: 38px;
}
.tools .agent-edit,
.copy-config {
  background: #ebf5ef;
}
.tools .agent-revoke,
.over {
  color: #b14234;
}
.key-grid,
.form-grid,
.guide-grid {
  display: grid;
  gap: 14px;
  grid-template-columns: minmax(0, 1fr);
}
.form-heading {
  flex-direction: row-reverse;
  justify-content: space-between;
  padding: 0 3px 9px;
}
.agent-name {
  width: 100%;
  margin: 10px 0 22px;
  font-size: 15px;
  min-height: 46px;
  border: 1px solid #d8e3dc;
  border-radius: 11px;
  background: #fbfcfb;
  padding: 0 13px;
}
.agent-name:focus-within {
  border-color: #16835f;
}
.options {
  display: flex;
  gap: 7px;
  margin: 10px 0 23px;
}
.options button {
  flex: 1;
  background: #f6f8f6;
  color: #496256;
  border: 1px solid transparent;
  font-size: 13px;
}
.scope-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin: 12px 0 9px;
}
.scope-grid .agent-scope {
  position: relative;
  text-align: left;
  justify-content: flex-start;
  padding: 11px 8px;
  gap: 8px;
  border: 1px solid #e0e7e3;
  color: #243c33;
  align-items: flex-start;
  min-height: 68px;
}
.mark {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex: none;
  margin-top: 2px;
  border-radius: 5px;
  border: 1px solid #b4c6bd;
  color: white;
  background: white;
  font-size: 12px;
}
.scope-grid .active,
.options .active {
  color: #0b674b;
  background: #eff9f3;
  border-color: #1b845f;
}
.active .mark {
  background: #167650;
  border-color: #167650;
}
.scope-hint {
  font-size: 11px;
  margin-top: 4px;
  font-weight: 400;
  color: #63776c;
}
.identity .caption {
  font-size: 17px;
}
.setting {
  margin-top: 21px;
}
.setting .options {
  margin-bottom: 10px;
}
.guidance {
  padding-top: 15px;
}
.agent-access .solid {
  margin-top: 20px;
  font-size: 15px;
  min-height: 47px;
  background: #106e50;
  color: #fff;
}
.agent-issued {
  max-width: 490px;
  margin: 22px auto;
  text-align: center;
  padding: 32px 23px 19px;
}
.agent-issued .seal {
  background: #e8f6ef;
  margin-bottom: 16px;
}
.agent-hide {
  margin-top: 8px;
}
.agent-token {
  color: #176c4c;
  background: #edf8f2;
  border-radius: 10px;
  line-height: 54px;
  margin: 22px 0 14px;
  font-weight: 700;
}
.error,
.notice {
  padding: 12px 14px;
  color: #844816;
  background: #fff5e6;
  border-radius: 11px;
  margin: 14px 0;
  font-size: 13px;
}
.error {
  background: #fef1ef;
  color: #a6362b;
}
.neutral {
  background: #eef7f2;
  color: #30654e;
}
.log-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid #edf1ee;
}
.log-action {
  font-size: 15px;
  font-weight: 600;
}
.agent-endpoint {
  margin-top: 15px;
  font-weight: 600;
}
.agent-endpoint button {
  font-size: 13px;
}
.address,
.config {
  display: block;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  font-weight: 400;
  padding: 12px;
  border-radius: 9px;
  white-space: pre-wrap;
  word-break: break-all;
  background: #f2f6f4;
  color: #284b3d;
}
.config,
.copy-config {
  margin-top: 12px;
}
@media (max-width: 370px) {
  .agent-access {
    padding-left: 10px;
    padding-right: 10px;
  }
  .agent-tabs {
    gap: 11px;
  }
  .agent-tabs button {
    font-size: 13px;
  }
  .sheet {
    padding: 16px 12px;
  }
  .scope-grid .agent-scope {
    gap: 6px;
    font-size: 13px;
  }
  .options button,
  .tools button {
    font-size: 12px;
  }
}
@media (min-width: 720px) {
  .agent-access {
    padding: 28px 27px 64px;
  }
  .sheet {
    padding: 26px;
  }
  .agent-tabs {
    gap: 30px;
    margin-bottom: 22px;
  }
  .agent-tabs button {
    font-size: 16px;
  }
  .agent-access .heading {
    font-size: 24px;
  }
  .overview {
    padding: 30px 210px 30px 32px;
  }
  .overview .agent-new {
    position: absolute;
    top: 50%;
    right: 32px;
    transform: translateY(-50%);
    width: 144px;
    margin: 0;
  }
  .overview .intro {
    margin: 10px 0 0 59px;
  }
  .form-grid {
    grid-template-columns: minmax(0, 1.66fr) minmax(246px, 1fr);
    align-items: start;
    gap: 20px;
  }
  .summary {
    position: sticky;
    top: 96px;
  }
  .key-grid,
  .guide-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px;
  }
  .agent-key {
    display: flex;
    flex-direction: column;
  }
  .agent-key:only-child {
    grid-column: 1/-1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(290px, auto);
    align-items: center;
    column-gap: 28px;
  }
  .agent-key:only-child .headline,
  .agent-key:only-child .granted-scopes {
    grid-column: 1;
    justify-content: flex-start;
  }
  .agent-key:only-child .granted-scopes {
    margin: 10px 0 0;
  }
  .agent-key:only-child .details {
    grid-column: 2;
    grid-row: 1/3;
    text-align: right;
    margin: 0;
  }
  .agent-key:only-child .tools,
  .agent-key:only-child .error {
    grid-column: 1/-1;
  }
  .agent-key:only-child .tools {
    grid-template-columns: 110px 110px 80px 70px;
    justify-content: end;
  }
  .agent-key:only-child .error {
    grid-row: 3;
  }
  .agent-key .details {
    margin-top: auto;
  }
  .scope-grid .agent-scope {
    padding: 14px 12px;
    font-size: 15px;
    gap: 10px;
  }
  .scope-hint {
    font-size: 12px;
  }
  .options button,
  .tools button {
    font-size: 14px;
  }
  .scope-grid {
    gap: 10px;
  }
  .agent-access .sub {
    font-size: 14px;
  }
  .agent-access button:not([disabled]):hover {
    filter: brightness(0.96);
    box-shadow: inset 0 0 0 40px rgba(33, 104, 71, 0.04);
  }
}
</style>
