import type { EventProgram } from './model'

export type EventDraft = {
  title: string
  body: string
  location: string
  hostName?: string
  category: string
  capacity: string
  fee: string
  paid: boolean
  startsAt: number
  deadline: number
  program: EventProgram
  version?: number
}
export type PersonalTemplate = { name: string; content: EventDraft }

// Keep only editable fields. Never store file data, temporary paths, signed image
// URLs, payment instructions, participant records or invitation lists.
export function reusable(draft: EventDraft, template = false): EventDraft {
  const { invitees, ...rules } = draft.program.rules
  if (template) delete rules.opensAt
  return { ...draft, program: { ...draft.program, rules: { ...rules, invitees: [] } } }
}

export function readLocal<T>(key: string, empty: T): T {
  if (!key) return empty
  try {
    const saved = uni.getStorageSync(key)
    if (!saved) return empty
    const value = JSON.parse(saved)
    const valid = (draft: EventDraft) =>
      typeof draft?.title === 'string' &&
      typeof draft.body === 'string' &&
      Number.isFinite(draft.startsAt) &&
      Number.isFinite(draft.deadline) &&
      Number.isFinite(draft.program?.endsAt) &&
      Array.isArray(draft.program.blocks) &&
      Array.isArray(draft.program.rules?.roles) &&
      Array.isArray(draft.program.rules.questions)
    if (
      Array.isArray(empty)
        ? Array.isArray(value) && value.every((item) => typeof item?.name === 'string' && valid(item.content))
        : valid(value)
    )
      return value
  } catch {
    // Storage may be unavailable, cleared, or contain data from an older build.
  }
  return empty
}

export function saveLocal(key: string, data?: EventDraft | PersonalTemplate[]) {
  if (!key) return false
  try {
    if (data === undefined) uni.removeStorageSync(key)
    else uni.setStorageSync(key, JSON.stringify(data))
    return true
  } catch {
    return false
  }
}
