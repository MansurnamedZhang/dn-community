import { inject, provide, reactive, toRefs, watch, type InjectionKey, type Ref } from 'vue'
import { phase, state } from '@/lib/store'

function listingDefaults(mine: boolean) {
  return {
    mine,
    category: '全部',
    query: '',
    limit: 24,
  }
}

function defaults() {
  return {
    memberQuery: '',
    tag: '',
    mode: 0,
    memberLimit: 24,
    historyIndex: 0,
    securityOpen: false,
    deviceCodeVersion: 0,
  }
}

function createView() {
  return reactive({ ...defaults(), showcase: listingDefaults(false), myShowcase: listingDefaults(true) })
}

const key: InjectionKey<ReturnType<typeof createView>> = Symbol('deskView')

// The index page survives layout changes. Only keep controls for this visit,
// never credentials, account data, or recovery codes.
export function provideDeskViewState(page: Ref<string>) {
  const view = createView()
  provide(key, view)
  // Match the narrow layout's two independently keyed KeepAlive listings.
  watch(page, () => Object.assign(view, defaults()))
  watch([phase, () => state.me.id, () => state.me.active], () => {
    Object.assign(view, defaults())
    Object.assign(view.showcase, listingDefaults(false))
    Object.assign(view.myShowcase, listingDefaults(true))
  })
}

export function useDeskViewState() {
  return toRefs(inject(key, createView, true))
}

export function useListingViewState(initialMine = false) {
  const view = inject(key, createView, true)
  return toRefs(initialMine ? view.myShowcase : view.showcase)
}
