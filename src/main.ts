import { createSSRApp } from 'vue'
import App from './App.vue'

// #ifdef H5
async function registerWorker() {
  // Leave activation to the browser so an update never reloads an open editor.
  try {
    await navigator.serviceWorker?.register('/sw.js')
  } catch {
    // Some embedded browsers expose serviceWorker but disable registration.
  }
}
if (import.meta.env.PROD && typeof window !== 'undefined' && window.isSecureContext) void registerWorker()
// #endif

export function createApp() {
  return { app: createSSRApp(App) }
}
