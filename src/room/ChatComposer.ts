// A native field keeps the DOM value and the text submitted on Enter in sync.
// The default H5 uni-textarea delays both model updates and clearing by 100 ms.
import { defineComponent, h, ref, watch, nextTick } from 'vue'

export default defineComponent({
  name: 'ChatComposer',
  props: { modelValue: { type: String, required: true } },
  emits: ['update:modelValue', 'lines'],
  setup(props, { emit, expose }) {
    const field = ref<HTMLTextAreaElement>()
    expose({ focus: () => field.value?.focus({ preventScroll: true }) })
    function measure() {
      const el = field.value
      if (!el) return
      el.style.height = '24px'
      const lines = Math.max(1, Math.min(4, Math.ceil(el.scrollHeight / 24)))
      el.style.height = lines * 24 + 'px'
      emit('lines', lines)
    }
    watch(
      () => props.modelValue,
      () => void nextTick(measure),
      { immediate: true },
    )
    return () =>
      h('textarea', {
        ref: field,
        value: props.modelValue,
        maxlength: 2000,
        placeholder: '输入消息…',
        'aria-label': '输入消息',
        rows: 1,
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value),
      })
  },
})
