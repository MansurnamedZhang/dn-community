import { createSSRApp } from 'vue'
import App from './App.vue'

// #ifdef H5
import PageLoadError from './components/web/PageLoadError.vue'
import { initWebInstall } from './lib/webInstall'
import { initWebSurface } from './lib/webSurface'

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
if (!apk && import.meta.env.PROD && typeof window !== 'undefined' && window.isSecureContext)
  void registerWorker()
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
