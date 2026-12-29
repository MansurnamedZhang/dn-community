import { check, text } from './input.mjs'
import { meetingPoint } from '../src/lib/model.ts'

// Keep the legacy event, attendee and payment rows intact when upgrading a live database.
export const programSchema = `
  CREATE TABLE IF NOT EXISTS event_programs (
    entryId TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    data TEXT NOT NULL, formed INTEGER NOT NULL DEFAULT 0,
    notifiedDeadline INTEGER, nextAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS program_next ON event_programs(nextAt);
  CREATE TABLE IF NOT EXISTS event_requests (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES event_programs(entryId) ON DELETE CASCADE,
    memberId TEXT NOT NULL REFERENCES members(id), role TEXT, answers TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','waiting','offered','joined','rejected','expired')),
    createdAt INTEGER NOT NULL, expiresAt INTEGER, agreed INTEGER NOT NULL,
    waitIntent INTEGER NOT NULL DEFAULT 0,
    UNIQUE(entryId,memberId)
  );
  CREATE INDEX IF NOT EXISTS requests_by_member ON event_requests(memberId,status);
  CREATE TABLE IF NOT EXISTS event_reconfirmations (
    requestId TEXT PRIMARY KEY REFERENCES event_requests(id) ON DELETE CASCADE
  );
`

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const size = (v, n) => Number.isInteger(v) && v >= 1 && v <= n
const activeRequests = "status IN ('pending','waiting','offered')"
export function hasApplicants(sql, id) {
  return !!sql.get('SELECT 1 FROM event_requests WHERE entryId=? AND ' + activeRequests + ' LIMIT 1', id)
}

function normalizeBlock(b, images, members) {
  check(object(b), '请检查活动模块')
  const { type } = b
  const block = { type }
  if (b.title) block.title = text(b.title, '模块标题', 80)
  if (b.text) block.text = text(b.text, '模块文字', 1000)
  if (type === 'place' && b.point !== undefined && b.point !== '') {
    const raw = text(b.point, '集合点坐标', 40)
    check(meetingPoint(raw), '集合点坐标应为经度、纬度')
    block.point = raw
  }
  switch (type) {
    case 'heading':
      check(block.title, '请填写小标题')
      break
    case 'image':
      check(Number.isInteger(b.image) && b.image >= 0 && b.image < images.length, '请选择已上传的配图')
      block.image = b.image
      break
    case 'guest':
      check(members.has(b.memberId), '请从社区成员中选择嘉宾')
      block.memberId = b.memberId
      break
    case 'agenda':
    case 'faq':
      check(Array.isArray(b.items) && size(b.items.length, 12), '流程或常见问题可填写 1–12 项')
      block.items = b.items.map((item) => {
        check(object(item), '请检查模块条目')
        return { label: text(item.label, '时间或问题', 80), text: text(item.text, '安排或答案', 300) }
      })
      break
    case 'link': {
      const url = text(b.url, '资料地址', 500)
      check(
        block.title && /^https:\/\/[^\s/\\?#@]+(?:[/?#][^\s\\]*)?$/i.test(url),
        '请填写资料标题和有效的 HTTPS 地址',
      )
      let target
      try {
        target = new URL(url)
      } catch {}
      check(
        target?.protocol === 'https:' && target.hostname && !target.username && !target.password,
        '资料地址无效',
      )
      block.url = url
      break
    }
    default:
      check(
        ['text', 'list', 'checklist', 'quote', 'tips', 'cost', 'place'].includes(type) && block.text,
        '请检查模块类型并填写内容',
      )
  }
  return block
}

function question(q) {
  check(
    object(q) && ['text', 'single', 'multiple'].includes(q.type) && typeof q.required === 'boolean',
    '请检查报名问题类型',
  )
  const item = { type: q.type, label: text(q.label, '问题', 80), required: q.required }
  if (q.type !== 'text') {
    check(Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 8, '选择题需有 2–8 个选项')
    item.options = q.options.map((v) => text(v, '选项', 40))
    check(new Set(item.options).size === item.options.length, '选项不能重复')
  }
  return item
}

function normalizeProgram(sql, event, value, old) {
  check(object(value) && object(value.rules), '请填写活动安排和报名设置')
  const { endsAt, blocks, rules: r } = value
  check(
    Number.isSafeInteger(endsAt) &&
      endsAt > event.startsAt &&
      endsAt <= 8.64e15 - 28800000 &&
      endsAt - event.startsAt <= 31 * 86400000,
    '结束时间须晚于开始时间，活动最长 31 天',
  )
  check(Array.isArray(blocks) && blocks.length <= 20, '最多添加 20 个活动模块')
  check(['direct', 'review', 'invite'].includes(r.mode), '请检查报名方式')
  check(
    ['members', 'participants'].includes(r.roster) && typeof r.waitlist === 'boolean',
    '请检查候补及名单设置',
  )
  check(size(r.minimum, event.capacity), '成团人数应在 1 到报名上限之间')
  check(Array.isArray(r.roles) && r.roles.length <= 8, '最多设置 8 种参与身份')
  const roles = r.roles.map((role) => {
    check(object(role) && size(role.capacity, event.capacity), '请检查各身份名额')
    return { name: text(role.name, '参与身份', 20), capacity: role.capacity }
  })
  check(new Set(roles.map((x) => x.name)).size === roles.length, '参与身份不能重名')
  check(
    !roles.length || roles.reduce((n, x) => n + x.capacity, 0) === event.capacity,
    '各身份名额总和需等于报名上限',
  )
  check(Array.isArray(r.questions) && r.questions.length <= 8, '报名表最多 8 题')
  const rules = {
    mode: r.mode,
    minimum: r.minimum,
    waitlist: r.waitlist,
    roster: r.roster,
    roles,
    questions: r.questions.map(question),
  }
  if (r.opensAt !== undefined) {
    check(
      Number.isSafeInteger(r.opensAt) && r.opensAt > 0 && r.opensAt < event.deadline,
      '报名开放时间应早于截止时间',
    )
    rules.opensAt = r.opensAt
  }
  const members = new Set()
  if (r.mode === 'invite' || blocks.some((b) => b?.type === 'guest')) {
    for (const { id } of sql.all('SELECT id FROM members WHERE active=1')) members.add(id)
  }
  if (r.mode === 'invite') {
    check(Array.isArray(r.invitees) && size(r.invitees.length, 500), '请选择 1–500 位受邀成员')
    const prior = new Set(old?.rules.invitees)
    check(
      r.invitees.every((id) => id !== event.authorId && (members.has(id) || prior.has(id))),
      '请选择其他在册成员',
    )
    rules.invitees = [...new Set(r.invitees)]
  }
  // An existing speaker leaving the community shouldn't prevent an unrelated edit.
  for (const b of old?.blocks || []) if (b.type === 'guest') members.add(b.memberId)
  const content = blocks.map((b) => normalizeBlock(b, event.images, members))
  check(JSON.stringify(content).length <= 20000, '活动模块内容过长，请精简后重试')
  return { template: text(value.template, '模板名称', 20), endsAt, blocks: content, rules }
}

export function readProgram(sql, id) {
  const row = sql.get('SELECT data FROM event_programs WHERE entryId=?', id)
  return row ? JSON.parse(row.data) : null
}

// Enrollment answers and occupied seats must remain meaningful across edits.
function compatibleEdit(sql, event, old, rules, now) {
  const rows = sql.all(
    "SELECT status,memberId,role,expiresAt FROM event_requests WHERE entryId=? AND status NOT IN ('expired','rejected')",
    event.id,
  )
  const joined = sql.get('SELECT COUNT(*) AS n FROM attendees WHERE entryId=?', event.id).n
  if (!rows.length && !joined) return
  const before = old?.rules ?? { mode: 'direct', roles: [], questions: [] }
  const names = (r) => r.roles.map((x) => x.name)
  check(
    before.mode === rules.mode &&
      JSON.stringify(names(before)) === JSON.stringify(names(rules)) &&
      JSON.stringify(before.questions) === JSON.stringify(rules.questions),
    '已有报名或申请，不能更改报名方式、身份名称或问卷',
    409,
  )
  check(!rules.opensAt || rules.opensAt <= now, '已有报名或申请，不能推迟开放时间', 409)
  const queue = rows.filter((r) => r.status === 'waiting' || r.status === 'offered')
  if (!rules.waitlist)
    check(
      !sql.get(
        "SELECT 1 FROM event_requests WHERE entryId=? AND status='pending' AND waitIntent=1",
        event.id,
      ),
      '有待审核的候补申请，不能关闭候补',
      409,
    )
  check(rules.waitlist || !queue.length, '请先处理现有候补', 409)
  check(
    joined + queue.filter((r) => r.status === 'offered').length <= event.capacity,
    '请给已获邀请的候补保留名额',
    409,
  )
  for (const role of rules.roles) {
    const used = rows.filter((r) => r.role === role.name && ['offered', 'joined'].includes(r.status)).length
    check(role.capacity >= used, '身份名额不能少于已报名和待确认人数', 409)
  }
  if (rules.mode === 'invite')
    check(
      rows.every((r) => r.memberId === event.authorId || rules.invitees.includes(r.memberId)),
      '不能移除已报名或排队中的受邀成员',
      409,
    )
}

// Keep the request and its original FIFO key. An elapsed offer must still expire
// under its old terms when the edit beats the alarm.
function requireReconfirmation(sql, id, now) {
  sql.run(
    "UPDATE event_requests SET status='waiting',expiresAt=NULL WHERE entryId=? AND status='offered' AND expiresAt>?",
    id,
    now,
  )
  sql.run(
    `INSERT OR IGNORE INTO event_reconfirmations(requestId)
     SELECT id FROM event_requests WHERE entryId=? AND status IN ('pending','waiting')`,
    id,
  )
}

// Call only after authenticating the author and checking the event version.
export function saveProgram(sql, event, input, now, previous) {
  const old = readProgram(sql, event.id)
  let value = input.program
  if (value === undefined) {
    check(!['createEvent', 'editEventProgram'].includes(input.type), '请填写活动设置')
    if (!old) return false
    value = { ...old, endsAt: old.endsAt + (event.startsAt - previous.startsAt) }
    if (input.images !== undefined && old.blocks.some((b) => b.type === 'image')) {
      // Older editors know only the flat photo list. Keep inline media tied to its
      // original file, even when the first image is replaced or moved.
      const previousImages = JSON.parse(previous.images)
      value.blocks = old.blocks.map((block) => {
        if (block.type !== 'image') return block
        const image = event.images.indexOf(previousImages[block.image])
        check(image !== -1, '该图片已用于活动正文，请在新版编辑器中调整图文模块', 409)
        return { ...block, image }
      })
    }
  }
  check(event.kind === 'event', '只有活动支持这些设置')
  const program = normalizeProgram(sql, event, value, old)
  const places = (p) => JSON.stringify(p.blocks.filter((b) => b.type === 'place'))
  const endChanged = old && old.endsAt !== program.endsAt
  const placeChanged = old && places(old) !== places(program)
  if (previous) {
    if (
      old &&
      (previous.startsAt !== event.startsAt ||
        previous.location !== event.location ||
        endChanged ||
        placeChanged)
    )
      requireReconfirmation(sql, event.id, now)
    compatibleEdit(sql, event, old, program.rules, now)
  }
  const data = JSON.stringify(program)
  if (old && JSON.stringify(old) === data) return false
  sql.run(
    'INSERT INTO event_programs(entryId,data) VALUES(?,?) ON CONFLICT(entryId) DO UPDATE SET data=excluded.data',
    event.id,
    data,
  )
  return { newEnd: endChanged ? program.endsAt : null, placeChanged }
}
