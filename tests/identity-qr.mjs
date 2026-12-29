// Render the compiled WeChat component twice with its own bundled QR encoder.
// Only the canvas and lifecycle hooks are emulated. Decode the painted pixels.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { compileFunction, createContext } from 'node:vm'
import jsQR from 'jsqr'

const read = (name) => readFileSync(new URL('../.qa/mp-shared/' + name, import.meta.url), 'utf8')
const markup = read('components/AccessQr.wxml')
assert.match(markup, /<canvas\b(?=[^>]*\baccess-qr-canvas\b)(?=[^>]*\btype="2d")[^>]*>/)
const context = createContext({
  global: {},
  wx: { getSystemInfoSync: () => ({ platform: 'devtools' }) },
  App() {},
  Page() {},
  Component() {},
  getApp() {},
  getCurrentPages: () => [],
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
})
const load = (name) =>
  compileFunction(read(name), ['exports', 'require'], { filename: name, parsingContext: context })
const vendor = {}
load('common/vendor.js')(vendor)
const owner = {}
const canvas = {
  getContext(type) {
    assert.equal(type, '2d')
    assert.ok(this.width > 0 && this.width === this.height)
    const width = this.width
    const data = (this.data = new Uint8ClampedArray(width * width * 4))
    return {
      fillRect(x, y, w, h) {
        const value = this.fillStyle === '#fff' ? 255 : 0
        for (let row = y; row < y + h; row++) {
          let pos = (row * width + x) * 4
          for (let col = x; col < x + w; col++) {
            data[pos++] = value
            data[pos++] = value
            data[pos++] = value
            data[pos++] = 255
          }
        }
      },
    }
  },
}
let component, mount, change, receive
const uni = {
  createSelectorQuery() {
    return {
      in(scope) {
        assert.equal(scope, owner)
        return this
      },
      select(className) {
        assert.equal(className, '.access-qr-canvas')
        return this
      },
      node(fn) {
        receive = fn
        return this
      },
      exec() {
        receive({ node: canvas })
      },
    }
  },
}
Object.assign(vendor, {
  defineComponent: (v) => v,
  index: uni,
  getCurrentInstance: () => ({ proxy: owner }),
  onMounted: (fn) => {
    mount = fn
  },
  watch: (_, fn) => {
    change = fn
  },
})
context.wx = {
  createComponent(value) {
    component = value
  },
}
load('components/AccessQr.js')({}, (name) => {
  assert.equal(name, '../common/vendor.js')
  return vendor
})
const url = () => 'https://community.example.invalid/#/pages/access?join=' + randomBytes(16).toString('hex')
const props = { value: url() }
component.setup(props)
for (const update of [mount, change]) {
  props.value = url()
  update()
  const result = jsQR(canvas.data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
  assert.ok(result && result.data === props.value, 'compiled QR failed to refresh or decode')
}
props.value = ''
change()
assert.ok(canvas.data.every((value) => value === 255))
console.log('PASS compiled WeChat QR encoding, canvas update, pixel decoding and invalidation')
