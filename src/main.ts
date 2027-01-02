import { createSSRApp } from 'vue'
import App from './App.vue'

// #ifdef H5
import PageLoadError from './components/web/PageLoadError.vue'
import { h, render } from 'vue'
import WebUpdateNotice from './components/web/WebUpdateNotice.vue'
import { startWebUpdates } from './lib/webUpdate'
import { initWebInstall } from './lib/webInstall'
import { initWebSurface, supportsWebUpdates } from './lib/webSurface'
import { startLaunch } from './lib/launch'

if (typeof document !== 'undefined') startLaunch()
// Capture the one-shot prompt before the async gate or home page mounts.
const apk = typeof window !== 'undefined' && initWebSurface()
if (!apk && import.meta.env.VITE_DN_MODE === 'shared' && typeof window !== 'undefined') initWebInstall()

async function registerWorker() {
  // Leave activation to the browser so an update never reloads an open editor.
  try {
    await navigator.serviceWorker?.register('/sw.js')
  } catch {
    // Some embedded browsers expose serviceWorker but disable registration.
  }
}
if (import.meta.env.PROD && typeof window !== 'undefined') {
  if (!apk && window.isSecureContext) void registerWorker()
  if (import.meta.env.VITE_DN_MODE === 'shared' && supportsWebUpdates()) {
    // The page stack can start at a deep link. Keep one prompt outside the
    // router so back navigation and cached pages never duplicate it.
    const host = document.createElement('div')
    document.body.appendChild(host)
    render(h(WebUpdateNotice), host)
    startWebUpdates()
  }
}
// #endif

export function createApp() {
  const app = createSSRApp(App)
  // #ifdef H5
  // Register in the entry bundle, before uni-app installs the default async page fallback.
  if (import.meta.env.PROD && import.meta.env.VITE_DN_MODE === 'shared') {
    app.component('AsyncError', PageLoadError)
  }
  // #endif
  return { app }
}
