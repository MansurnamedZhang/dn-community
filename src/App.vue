<script setup lang="ts">
import { onHide, onShow } from '@dcloudio/uni-app'
import { refresh, now, phase, isShared, setForeground, state } from './lib/store'
// #ifdef MP-WEIXIN
import { onLaunch } from '@dcloudio/uni-app'
import { cleanupWeixinImages } from './lib/weixinImage'
import { restoreWechat } from './lib/identity'
import { cleanupPostVideos } from './lib/postPlayback'
onLaunch(() => {
  cleanupWeixinImages()
  cleanupPostVideos()
})
// #endif

let interval: ReturnType<typeof setInterval> | undefined
onShow(() => {
  setForeground(true)
  now.value = Date.now()
  // #ifdef MP-WEIXIN
  void refresh().then(() => restoreWechat())
  // #endif
  // #ifdef H5
  void refresh()
  // #endif
  clearInterval(interval)
  interval = setInterval(() => {
    now.value = Date.now()
    if (phase.value === 'ready' && (!isShared.value || !state.me.active)) void refresh(true)
  }, 30000)
})
onHide(() => {
  setForeground(false)
  clearInterval(interval)
})
</script>
<style>
page {
  background: #f4f7f4;
  color: #172923;
  font-size: 28rpx;
  line-height: 1.55;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
view,
text,
button,
input,
textarea,
scroll-view,
image {
  box-sizing: border-box;
}
button {
  padding: 0;
  margin: 0;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
  background: transparent;
}
button::after {
  border: none;
}
button[disabled] {
  opacity: 0.48;
}
button.primary[disabled],
button.secondary[disabled] {
  background: #e9efeb;
  color: #617469;
  opacity: 1;
}
input,
textarea {
  font-size: 28rpx;
  color: #182b24;
}
.page {
  max-width: 760px;
  margin: 0 auto;
  padding: 32rpx 32rpx calc(42rpx + env(safe-area-inset-bottom));
}
.panel {
  background: #fff;
  padding: 32rpx;
  border-radius: 24rpx;
  box-shadow: 0 2px 9px rgba(18, 60, 42, 0.035);
}
.row,
.between {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.between {
  justify-content: space-between;
}
.muted {
  color: #60736a;
}
.hint {
  color: #617169;
  font-size: 24rpx;
  line-height: 1.55;
}
.title {
  font-weight: 700;
  font-size: 40rpx;
  line-height: 1.35;
  color: #162b23;
}
.section-title {
  font-size: 32rpx;
  font-weight: 700;
  line-height: 1.4;
}
.primary,
.secondary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  padding: 0 32rpx;
  min-height: 88rpx;
  line-height: 1.4;
  border-radius: 44rpx;
  font-size: 29rpx;
  font-weight: 600;
}
.primary {
  background: #167450;
  color: #fff;
}
.secondary {
  background: #eef2ef;
  color: #254239;
}
.field {
  width: 100%;
  height: 90rpx;
  padding: 20rpx 24rpx;
  border-radius: 16rpx;
  font-size: 28rpx;
  background: #f4f6f4;
  line-height: 1.55;
}
.tag {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 6rpx 16rpx;
  line-height: 1.5;
  border-radius: 12rpx;
  font-size: 23rpx;
  font-weight: 500;
  background: #ecf5ef;
  color: #217153;
}
.empty {
  text-align: center;
  font-size: 27rpx;
  padding: 82rpx 24rpx;
  color: #708078;
}
.cut {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  min-width: 0;
}
.brand-img {
  width: 68rpx;
  height: 68rpx;
  border-radius: 19rpx;
}
.tap:active,
.primary:active,
.secondary:active {
  opacity: 0.72;
}
.bottom-space {
  height: calc(max(76px, 130rpx) + env(safe-area-inset-bottom));
}
/* Maintain readable type and touch targets when rpx shrinks on compact screens. */
@media screen and (max-width: 414px) {
  page,
  input,
  textarea,
  .field {
    font-size: max(14px, 28rpx);
  }
  .tag,
  .hint {
    font-size: max(12px, 24rpx);
  }
  .section-title {
    font-size: max(16px, 32rpx);
  }
  .title {
    font-size: max(19px, 40rpx);
  }
  .primary,
  .secondary {
    min-height: max(44px, 88rpx);
    font-size: max(14px, 29rpx);
  }
  .field {
    min-height: 44px;
  }
}
/* #ifdef H5 */
uni-button:focus-visible,
[tabindex='0']:focus-visible {
  outline: 3px solid #338361;
  outline-offset: 2px;
}
uni-button::after {
  pointer-events: none;
}
@media screen and (min-width: 960px) {
  body,
  uni-page,
  uni-page-body,
  uni-page-wrapper {
    --window-top: 0px !important;
    background-color: #f5f7f6;
    color: #192d26;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  uni-page-head {
    display: none;
  }
  .web-desk .panel,
  .page .panel {
    border: 1px solid #e5eae7;
    border-radius: 16px;
    box-shadow: 0 2px 5px rgba(23, 50, 39, 0.025);
  }
  .web-desk .primary,
  .page .primary {
    background: #126b50;
  }
  .web-desk .primary:hover,
  .page .primary:hover {
    background: #09583f;
  }
  .web-desk uni-button,
  .web-page-bar uni-button {
    transition:
      background-color 0.14s ease,
      color 0.14s ease,
      box-shadow 0.14s ease;
  }
  .web-desk .tap:hover {
    opacity: 1;
  }
}
body,
uni-page-body {
  background: #f6f7f4;
}
uni-button,
.tap,
[role='button'],
uni-picker {
  cursor: pointer;
}
uni-page-head .uni-page-head {
  border-bottom: 1px solid #e6ebe6;
}
uni-modal .uni-modal__bd {
  color: #526158;
}
@media screen and (min-width: 860px) {
  .page {
    padding-top: 30px;
  }
  .bottom-space {
    height: 36px;
  }
  .tap:hover {
    opacity: 0.86;
  }
  .panel {
    box-shadow: 0 1px 4px rgba(30, 58, 46, 0.035);
  }
  .primary:hover {
    background: #135e43;
  }
}
/* #endif */
</style>
