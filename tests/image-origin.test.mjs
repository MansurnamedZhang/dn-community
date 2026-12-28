import assert from 'node:assert/strict'
import test from 'node:test'
import { imageOrigin, imageOriginForBuild } from '../src/lib/imageOrigin.ts'

test('shared builds default to an isolated example and accept one HTTPS image origin', () => {
  assert.equal(imageOrigin, 'https://images.example.invalid')
  assert.equal(imageOriginForBuild(), imageOrigin)
  const custom = 'https://cdn-2.images.example.test'
  assert.equal(imageOriginForBuild(custom), custom)
})

test('image build settings cannot add a path, credentials or another CSP origin', () => {
  for (const value of [
    '',
    null,
    'http://media.example.test',
    'https://*.example.test',
    'https://media.example.test/',
    'https://media.example.test:443',
    'https://user@media.example.test',
    'https://media.example.test?x=1',
    'https://media.example.test#anything',
    'https://127.0.0.1',
    'https://media.example.test https://other.example.test',
    'https://media.example.test; connect-src *',
    'https://media.example.test\n',
  ])
    assert.throws(() => imageOriginForBuild(value), /DN_IMAGE_CDN_ORIGIN/)
})
