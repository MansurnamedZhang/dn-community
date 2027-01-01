import test from 'node:test'
import assert from 'node:assert/strict'
import { androidSettings } from '../scripts/android-settings.mjs'

const config = {
  DN_WEB_ORIGIN: 'https://main.example.invalid',
  DN_WEB_ALIAS_ORIGIN: 'https://web.example.invalid',
  DN_IMAGE_CDN_ORIGIN: 'https://media.example.invalid',
  DN_ANDROID_APPLICATION_ID: 'org.example.camp',
}

test('Android builds use an inert default and select the configured HTTPS entry', () => {
  assert.equal(androidSettings({}).origin, 'https://main.example.invalid')
  const origin = 'https://preview.example.invalid'
  assert.equal(androidSettings({ DN_WEB_ORIGIN: origin }).origin, origin)
  assert.deepEqual(androidSettings(config), {
    applicationId: config.DN_ANDROID_APPLICATION_ID,
    origin: config.DN_WEB_ALIAS_ORIGIN,
    alias: config.DN_WEB_ALIAS_ORIGIN,
    images: config.DN_IMAGE_CDN_ORIGIN,
  })
})

test('A loopback build does not carry the deployed origins', () => {
  assert.deepEqual(androidSettings(config, 63932), {
    origin: 'http://127.0.0.1:63932',
    alias: '',
    images: 'https://images.example.invalid',
    applicationId: config.DN_ANDROID_APPLICATION_ID,
  })
  for (const port of [0, 80, 1024.5, NaN, 65536]) assert.throws(() => androidSettings(config, port))
})

test('Invalid Android origins, conflicting hosts and malformed package names fail before building', () => {
  for (const name of ['DN_WEB_ORIGIN', 'DN_WEB_ALIAS_ORIGIN', 'DN_IMAGE_CDN_ORIGIN']) {
    for (const url of [
      'http://web.example.invalid',
      'https://test.example.invalid/a',
      'https://a@b.example.invalid',
      'https://example.invalid:443',
    ])
      assert.throws(() => androidSettings({ ...config, [name]: url }))
  }
  assert.throws(() => androidSettings({ ...config, DN_WEB_ALIAS_ORIGIN: config.DN_WEB_ORIGIN }))
  assert.throws(() => androidSettings({ ...config, DN_WEB_ORIGIN: config.DN_IMAGE_CDN_ORIGIN }))
  assert.throws(() => androidSettings({ DN_ANDROID_APPLICATION_ID: 'org/example/camp' }))
})
