<script setup lang="ts">
import { computed, ref } from 'vue'
import DnIcon from '@/components/Icon.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { initWebInstall } from '@/lib/webInstall'
import { keyboardButton, useDesktop } from '@/lib/webLayout'

defineProps<{ hint?: boolean }>()

const { state: web, dismiss, install } = initWebInstall()
const wide = useDesktop()
const desktop = computed(() => wide.value && !web.apple && !web.android)
const added = computed(() => web.standalone || web.installed)
const expanded = ref(false)
const feedback = ref('')

function toggle() {
  expanded.value = !expanded.value
  feedback.value = ''
}

async function copyLink() {
  try {
    await uni.setClipboardData({ data: web.site, showToast: false })
    feedback.value = '已复制社区链接'
  } catch {
    feedback.value = '请长按下方链接手动复制'
  }
}
</script>

<template>
  <view
    v-if="!web.apk && (!hint || (!wide && !added && !web.dismissed))"
    class="install-guide"
    :class="{ 'install-hint': hint }"
  >
    <view v-if="!added" class="row guide-head">
      <button v-bind="keyboardButton" class="row guide-toggle" :aria-expanded="expanded" @tap="toggle">
        <WebIcon v-if="desktop" name="laptop" :size="20" />
        <DnIcon v-else name="house" color="green" :size="32" aria-hidden="true" />
        {{ desktop ? '添加到桌面' : '添加到手机桌面' }}
        <DnIcon name="chevron-down" color="muted" :size="28" :class="{ up: expanded }" aria-hidden="true" />
      </button>
      <button
        v-if="hint"
        v-bind="keyboardButton"
        class="row guide-close"
        aria-label="关闭添加到桌面提示"
        @tap="dismiss"
      >
        <WebIcon name="x" :size="18" />
      </button>
    </view>
    <view v-if="added || expanded" :class="{ 'panel steps': !added, 'guide-added': added }">
      <view v-if="added" role="status" class="row added-label">
        <WebIcon name="check" :size="17" />
        {{ web.standalone ? '已从桌面打开' : '已安装，可从桌面打开' }}
      </view>
      <template v-else>
        <button
          v-if="web.available || web.busy"
          v-bind="keyboardButton"
          class="row install-native"
          :disabled="web.busy"
          @tap="install"
        >
          <WebIcon name="download" :size="18" />
          {{ web.busy ? '等待确认…' : '安装 DN营里见' }}
        </button>
        <view role="status" aria-live="polite">{{ web.message }}</view>
        <view v-if="web.wechat" class="wechat">
          点微信右上角「…」→「在浏览器打开」，或复制下方链接到浏览器。
        </view>
        <view v-if="desktop" class="step">
          <text class="platform">电脑浏览器</text>
          在 Chrome 或 Edge 中点地址栏的安装图标，按提示安装。没有安装图标时可加入书签。
        </view>
        <view v-else-if="web.apple" class="step">
          <text class="platform">iPhone / iPad</text>
          在 Safari 中点「分享」→「添加到主屏幕」→「添加」。
        </view>
        <view v-else-if="web.android" class="step">
          <text class="platform">{{ web.oppoBrowser ? 'OPPO 浏览器' : '安卓手机' }}</text>
          <template v-if="web.oppoBrowser">
            打开浏览器底部菜单，查看是否有「添加到桌面」或「添加到主屏幕」。
          </template>
          <template v-else-if="web.chromeBrowser">
            在 Chrome 中点右上角「⋮」→「添加到主屏幕」或「安装应用」，按提示确认。
          </template>
          <template v-else>
            打开浏览器底部或顶部的菜单，查找「添加到桌面」「添加到主屏幕」或「安装应用」。
          </template>
          <view class="guide-fallback">
            找不到入口？可先收藏网页，或复制下方链接，换一个支持添加到桌面的浏览器打开。
          </view>
        </view>
        <view v-else class="step">
          在浏览器菜单里选「添加到主屏幕」或「安装应用」。用 iPhone 时请在 Safari 中点「分享」。
        </view>
      </template>
      <view v-if="!desktop" class="guide-login">
        从桌面打开后若需登录，可用登录名和密码。也可在已登录的网页点「我的 → 登录其他设备」生成 6
        位码，在新设备输入后回到原设备确认。
      </view>
      <button v-bind="keyboardButton" class="row copy-link" @tap="copyLink">
        <DnIcon name="copy" color="green" :size="30" aria-hidden="true" />
        复制社区链接
      </button>
      <view role="status" aria-live="polite">{{ feedback }}</view>
      <text v-if="!added || feedback" class="site" selectable>{{ web.site }}</text>
    </view>
  </view>
</template>

<style scoped>
.install-guide {
  margin-top: 24rpx;
  font-size: clamp(14px, 26rpx, 16px);
  color: #456052;
}
.install-hint {
  width: 100%;
  margin-top: 0;
  background: #e8f3eb;
  border-radius: 14px;
}
.guide-toggle {
  flex: 1;
  color: #126b50;
  font-weight: 600;
}
.install-hint .guide-toggle {
  justify-content: flex-start;
  padding-left: 14px;
}
.guide-close {
  width: 44px;
  color: #456052;
}
.install-guide button,
.added-label {
  justify-content: center;
  gap: 12rpx;
  min-height: 44px;
}
.install-guide button:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.up {
  transform: rotate(180deg);
}
.steps {
  margin: 10rpx auto 0;
  max-width: 480px;
  line-height: 1.7;
}
.install-hint .steps {
  margin-top: 0;
  border: 1px solid #e8f3eb;
  padding: 14px;
}
.install-native {
  width: 100%;
  margin-bottom: 12px;
  border-radius: 12px;
  background: #167450;
  color: white;
  font-weight: 600;
}
.guide-login {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid #e5eae7;
}
.guide-added {
  max-width: 480px;
  margin: 0 auto;
}
.added-label {
  font-weight: 600;
  color: #126b50;
}
.guide-added .guide-login {
  margin: 0;
}
.wechat {
  background: #ecf5ef;
  padding: 18rpx 22rpx;
  border-radius: 16rpx;
}
.wechat + .step,
[role='status']:not(:empty) + .step {
  margin-top: 18rpx;
}
.platform {
  display: block;
  color: #172923;
  font-weight: 600;
}
.guide-fallback {
  margin-top: 8px;
}
.copy-link {
  color: #167450;
}
.steps .copy-link {
  margin: 24rpx 0 10rpx;
  background: #ecf5ef;
  border-radius: 44rpx;
  font-weight: 600;
}
.site {
  display: block;
  overflow-wrap: anywhere;
  -webkit-user-select: all;
  user-select: all;
}
.site,
[role='status'] {
  text-align: center;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .install-guide {
    font-size: 13px;
  }
  .guide-toggle {
    gap: 10px;
    font-size: 14px;
    color: #126b50;
  }
  .account-install {
    padding: 8px 22px;
    background: #fff;
    border: 1px solid #e5eae7;
    box-shadow: 0 2px 5px rgb(32 58 45 / 3%);
    border-radius: 16px;
  }
  .account-install .guide-toggle {
    width: 100%;
    justify-content: flex-start;
    font-weight: 600;
    font-size: 15px;
  }
  .account-install .guide-toggle :deep(.glyph) {
    margin-left: auto;
  }
  .account-install .steps {
    border: 0;
    border-top: 1px solid #e5eae7;
    border-radius: 0;
    box-shadow: none;
    padding: 16px 0;
    max-width: none;
  }
  .platform {
    margin-bottom: 4px;
    font-size: 14px;
  }
  .steps .copy-link {
    border-radius: 10px;
    min-height: 38px;
  }
  .copy-link:hover {
    background: #e1f1e8;
  }
}
/* #endif */
</style>
