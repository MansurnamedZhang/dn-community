import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../server/database.mjs'
import { applyAgentAction, authenticated, login } from '../server/community.mjs'
import { seedData } from '../server/seed.mjs'
import { badgeLabel, badgePresets } from '../src/lib/memberBadges.ts'

const sample = { label: '读书会召集人', tone: 'violet' }
const set = (badge, version = 0, memberId = 'member') => ({ type: 'setBadge', memberId, badge, version })
const find = (state, id = 'member') => state.members.find((user) => user.id === id)

function fixture(t, path = ':memory:') {
  let db = openDatabase(path, seedData)
  t.after(() => db.close())
  function session(demo) {
    const auth = 'Bearer ' + login(db, { demo }).token
    return (input) => db.transaction(!!input, () => authenticated(db, auth, input)).state
  }
  return {
    admin: session('admin'),
    member: session('member'),
    other: session('other'),
    get db() {
      return db
    },
    reopen() {
      db.close()
      db = openDatabase(path, () => assert.fail('existing membership should survive migration'))
    },
  }
}

test('管理员固定身份，其他成员默认无马甲，普通成员、Agent 和个人资料不能授予身份', (t) => {
  const { db, admin, member, other } = fixture(t)
  assert.equal(badgeLabel(admin().me), '管理员')
  assert.equal(badgeLabel(find(other(), 'admin')), '管理员')
  assert.equal(badgeLabel(member().me), '')
  for (const send of [member, other]) assert.throws(() => send(set(sample)), { status: 403 })
  assert.throws(() => applyAgentAction(db, admin().me, set(sample)), { status: 403 })
  assert.throws(() => admin(set(sample, 0, 'admin')), { status: 403 })
  assert.throws(() => admin(set(sample, 0, 'missing')), { status: 404 })
  const updated = member({ ...member().me, type: 'profile', role: 'admin', badge: sample, badgeVersion: 8 })
  assert.equal(updated.me.role, 'member')
  assert.equal(updated.me.badge, undefined)
  assert.equal(find(admin()).badgeVersion, undefined)
})

test('设置、修改和撤销按版本检查，资料更新不覆盖马甲，马甲不会授予管理权限', (t) => {
  const { admin, member, other } = fixture(t)
  const first = admin(set({ ...sample, label: '  ' + sample.label + ' ' }))
  assert.deepEqual(find(first).badge, sample)
  assert.equal(find(first).badgeVersion, 1)
  assert.deepEqual(member().me.badge, sample)
  assert.equal(member().me.badgeVersion, undefined)
  assert.equal(find(other()).badgeVersion, undefined)
  assert.equal(badgeLabel(find(other())), sample.label)
  const result = member({ ...member().me, type: 'profile', name: '新昵称', badge: null })
  assert.deepEqual(result.me.badge, sample)
  assert.equal(result.me.role, 'member')
  assert.throws(() => member({ type: 'announcement', text: '测试' }), { status: 403 })
  assert.throws(() => member(set(null, 1)), { status: 403 })
  assert.equal(find(admin(set(sample, 1))).badgeVersion, 1)
  assert.throws(() => admin(set(null)), { status: 409 })
  assert.deepEqual(find(admin(set(badgePresets[0], 1))).badge, badgePresets[0])
  assert.equal(find(admin(set(null, 2))).badgeVersion, 3)
  assert.equal(member().me.badge, undefined)
  assert.equal(find(other()).badge, undefined)
  for (const version of [0, 1, 2, '3', null])
    assert.throws(() => admin(set(sample, version)), { status: 409 })
  assert.deepEqual(find(admin(set(sample, 3))).badge, sample)
})

test('拒绝保留称呼、隐藏字符、过长名称、未知色值和缺失参数', (t) => {
  const { admin } = fixture(t)
  const labels = [
    '',
    ' ',
    '管理员',
    '社区管理员',
    '管 理 员',
    'ＡＤＭＩＮ',
    '管\ufe0f理员',
    '志\u{e0100}愿者',
    '管+理+员',
    '超管',
    '志\u200b愿者',
    '一\n二',
    '一二三四五六七',
    4,
  ]
  for (const value of [
    ...labels.map((label) => ({ ...sample, label })),
    { ...sample, tone: 'admin' },
    { ...sample, tone: 'blue red' },
    { label: '主理人' },
    undefined,
    [],
    false,
  ])
    assert.throws(() => admin(set(value)), { status: 400 })
  assert.equal(find(admin()).badge, undefined)
  for (const [index, preset] of badgePresets.entries()) {
    assert.deepEqual(find(admin(set(preset, index))).badge, preset)
  }
})

test('停用后马甲失效，恢复成员资格后需要重新设置', (t) => {
  const { admin, member, other } = fixture(t)
  admin(set(sample))
  const toggle = (active) => admin({ type: 'membership', memberId: 'member', active })
  toggle(false)
  assert.equal(badgeLabel(find(other())), '')
  assert.equal(member().me.badge, undefined)
  assert.throws(() => admin(set(sample, 2)), { status: 409 })
  const back = find(toggle(true))
  assert.equal(back.badge, undefined)
  assert.equal(back.badgeVersion, 2)
  assert.throws(() => admin(set(sample, 1)), { status: 409 })
  admin(set(sample, 2))
  assert.deepEqual(member().me.badge, sample)
})

test('无马甲和已撤销成员的旧草稿在停用后失效，恢复成员资格不会放行旧版本', (t) => {
  const { admin } = fixture(t)
  for (const version of [0, 3]) {
    admin({ type: 'membership', memberId: 'member', active: false })
    const restored = admin({ type: 'membership', memberId: 'member', active: true })
    assert.equal(find(restored).badgeVersion, version + 1)
    assert.throws(() => admin(set(sample, version)), { status: 409 })
    admin(set(sample, version + 1))
    admin(set(null, version + 2))
  }
})

test('已有数据库可补建马甲表，重启保留原成员、话题和新身份', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dn-badge-test-'))
  const f = fixture(t, join(dir, 'badges.sqlite'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const initial = f.admin()
  f.db.run('DROP TABLE member_badges')
  f.reopen()
  assert.deepEqual(f.admin().members, initial.members)
  f.admin(set(sample))
  f.reopen()
  assert.equal(f.admin().entries.length, initial.entries.length)
  assert.deepEqual(f.member().me.badge, sample)
  assert.equal(find(f.admin()).badgeVersion, 1)
})
