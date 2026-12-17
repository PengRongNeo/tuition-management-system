import { WEEKDAY_ORDER } from './studentSchedule.js'
import { sanitizeWhatsappText } from './whatsapp.js'

const DAY_INDEX = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6
}

const NEXT_LESSON_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
})

/**
 * Extract the invite code from a WhatsApp group invite URL.
 * Ignores query strings and fragments (e.g. ?mode=wwt).
 */
export function extractWhatsappInviteCode(link) {
  const raw = String(link || '').trim()
  if (!raw) return ''

  const tryParse = (value) => {
    try {
      const url = new URL(value)
      const host = String(url.hostname || '').toLowerCase()
      if (host !== 'chat.whatsapp.com' && host !== 'www.chat.whatsapp.com') {
        return ''
      }
      const parts = String(url.pathname || '')
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean)
      if (!parts.length) return ''
      // Support /CODE and /invite/CODE
      const code = parts[parts.length - 1]
      return /^[A-Za-z0-9_-]+$/.test(code) ? code : ''
    } catch {
      return ''
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    return tryParse(raw)
  }
  const withScheme = tryParse(`https://${raw}`)
  if (withScheme) return withScheme

  const match = raw.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]+)/i)
  return match ? match[1] : ''
}

/** Canonical invite URL without query/hash (empty when invalid). */
export function normalizeWhatsappInviteLink(link) {
  const code = extractWhatsappInviteCode(link)
  return code ? `https://chat.whatsapp.com/${code}` : ''
}

export function getClassWhatsappInviteLink(cls) {
  return String(
    cls?.whatsapp_group_invite_link || cls?.whatsappGroupInviteLink || ''
  ).trim()
}

export function getClassWhatsappGroupName(cls) {
  const named = String(
    cls?.whatsapp_group_name || cls?.whatsappGroupName || ''
  ).trim()
  if (named) return named
  return String(cls?.name || '').trim() || 'WhatsApp group'
}

export function classHasWhatsappGroupInvite(cls) {
  return !!extractWhatsappInviteCode(getClassWhatsappInviteLink(cls))
}

export function formatClassTiming(cls) {
  if (!cls) return ''
  const day = String(cls.day_of_week || cls.dayOfWeek || '').trim()
  const start = String(cls.start_time || cls.startTime || '').trim()
  const end = String(cls.end_time || cls.endTime || '').trim()
  if (day && start && end) return `${day} ${start}-${end}`
  if (day && start) return `${day} ${start}`
  return day || [start, end].filter(Boolean).join('-') || ''
}

/**
 * Next calendar occurrence of the class weekday from `fromDate` (inclusive today).
 * Skips YMD strings in `skipYmds` (e.g. schedule breaks / missed dates).
 * @returns {Date|null}
 */
export function getNextLessonDate(dayOfWeek, fromDate = new Date(), skipYmds = null) {
  const dayName = String(dayOfWeek || '').trim()
  const target = DAY_INDEX[dayName]
  if (target == null || Number.isNaN(target)) return null
  const base = fromDate instanceof Date ? new Date(fromDate) : new Date(fromDate)
  if (Number.isNaN(base.getTime())) return null
  base.setHours(0, 0, 0, 0)
  const delta = (target - base.getDay() + 7) % 7
  base.setDate(base.getDate() + delta)
  const pad = (n) => String(n).padStart(2, '0')
  for (let i = 0; i < 60; i++) {
    const ymd = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`
    if (!skipYmds || !skipYmds.has(ymd)) return base
    base.setDate(base.getDate() + 7)
  }
  return null
}

export function formatNextLessonDate(dayOfWeek, fromDate = new Date()) {
  const d = getNextLessonDate(dayOfWeek, fromDate)
  return d ? NEXT_LESSON_FORMATTER.format(d) : ''
}

function uniqueJoin(values) {
  const seen = new Set()
  const out = []
  for (const v of values || []) {
    const s = String(v || '').trim()
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  return out.join(', ')
}

function earliestNextLessonDate(classes, fromDate = new Date()) {
  let best = null
  for (const cls of classes || []) {
    const d = getNextLessonDate(cls?.day_of_week || cls?.dayOfWeek, fromDate)
    if (!d) continue
    if (!best || d.getTime() < best.getTime()) best = d
  }
  return best
}

/**
 * Build placeholder context for one class or a merged multi-class group.
 */
export function buildGroupPlaceholderContext(classesOrClass, fromDate = new Date()) {
  const list = Array.isArray(classesOrClass)
    ? classesOrClass.filter(Boolean)
    : classesOrClass
      ? [classesOrClass]
      : []
  const primary = list[0] || {}
  const groupName =
    uniqueJoin(list.map((c) => getClassWhatsappGroupName(c))) ||
    getClassWhatsappGroupName(primary)

  const nextDate = earliestNextLessonDate(list, fromDate)

  return {
    groupName,
    class_name: uniqueJoin(list.map((c) => c.name)) || primary.name || '',
    level: uniqueJoin(list.map((c) => c.level)) || '',
    subject: uniqueJoin(list.map((c) => c.subject)) || '',
    class_timing: uniqueJoin(list.map((c) => formatClassTiming(c))) || '',
    teacher_name:
      uniqueJoin(
        list.map((c) => c.teacherName || c.teacher_name || c.mainTeacherName)
      ) || '',
    next_lesson_date: nextDate ? NEXT_LESSON_FORMATTER.format(nextDate) : ''
  }
}

export function personalizeGroupMessage(template, classesOrClass, fromDate = new Date()) {
  const ctx = buildGroupPlaceholderContext(classesOrClass, fromDate)
  let text = String(template || '')
  text = text
    .replaceAll('{class_name}', ctx.class_name || 'the class')
    .replaceAll('{level}', ctx.level || 'N/A')
    .replaceAll('{subject}', ctx.subject || 'N/A')
    .replaceAll('{class_timing}', ctx.class_timing || 'N/A')
    .replaceAll('{next_lesson_date}', ctx.next_lesson_date || 'N/A')
    .replaceAll('{teacher_name}', ctx.teacher_name || 'N/A')
    .replaceAll('{group_name}', ctx.groupName || 'WhatsApp group')

  return sanitizeWhatsappText(text.replace(/\n{3,}/g, '\n\n').trim())
}

/**
 * Deduplicate selected classes by invite code (query params ignored).
 * Classes without a valid invite stay as separate targets keyed by class id.
 */
export function buildGroupWhatsappTargets(classes, template, fromDate = new Date()) {
  const byKey = new Map()

  for (const cls of classes || []) {
    if (!cls?.id) continue
    const rawLink = getClassWhatsappInviteLink(cls)
    const inviteCode = extractWhatsappInviteCode(rawLink)
    const inviteLink = inviteCode
      ? `https://chat.whatsapp.com/${inviteCode}`
      : ''
    const key = inviteCode ? `invite:${inviteCode}` : `class:${cls.id}`

    let entry = byKey.get(key)
    if (!entry) {
      entry = {
        key,
        inviteCode,
        inviteLink,
        classes: [],
        classIds: []
      }
      byKey.set(key, entry)
    }
    entry.classes.push(cls)
    entry.classIds.push(cls.id)
  }

  const messageTemplate = String(template || '').trim()

  return [...byKey.values()]
    .map((entry) => {
      const ctx = buildGroupPlaceholderContext(entry.classes, fromDate)
      return {
        key: entry.key,
        inviteCode: entry.inviteCode,
        inviteLink: entry.inviteLink,
        hasInvite: !!entry.inviteCode,
        groupName: ctx.groupName,
        classIds: entry.classIds,
        classes: entry.classes,
        classNames: uniqueJoin(entry.classes.map((c) => c.name)),
        message: personalizeGroupMessage(messageTemplate, entry.classes, fromDate),
        context: ctx
      }
    })
    .sort((a, b) =>
      String(a.groupName || '').localeCompare(String(b.groupName || ''))
    )
}

function stripNonBmpForUrl(message) {
  return String(message || '').replace(/[\u{10000}-\u{10FFFF}]/gu, '')
}

export async function copyWhatsappText(message) {
  const text = sanitizeWhatsappText(message)
  if (!text) return false
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch (_) {
      return false
    }
  }
  return false
}

/**
 * Open WhatsApp share composer with optional prefilled text (no chat target).
 * Emoji → clipboard + bare wa.me/? (same pattern as private chats).
 */
export async function openWhatsappShareText(message) {
  const text = sanitizeWhatsappText(message)
  const hasEmoji = /[\u{10000}-\u{10FFFF}]/u.test(text)

  if (!hasEmoji) {
    if (typeof window !== 'undefined') {
      window.open(
        `https://wa.me/?text=${encodeURIComponent(text)}`,
        '_blank',
        'noopener'
      )
    }
    return { copied: false, prefilled: true }
  }

  let copied = false
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch (_) {
      copied = false
    }
  }

  if (typeof window !== 'undefined') {
    if (copied) {
      window.open('https://wa.me/', '_blank', 'noopener')
    } else {
      const safe = stripNonBmpForUrl(text)
      window.open(
        `https://wa.me/?text=${encodeURIComponent(safe)}`,
        '_blank',
        'noopener'
      )
    }
  }

  return { copied, prefilled: false }
}

/**
 * Open the group invite link only. Does not mark messages as sent.
 */
export function openWhatsappGroupInvite(link) {
  const normalized = normalizeWhatsappInviteLink(link) || String(link || '').trim()
  if (!normalized) return false
  if (typeof window !== 'undefined') {
    window.open(normalized, '_blank', 'noopener')
  }
  return true
}

export function groupMessagesAreIdentical(targets) {
  const list = (targets || []).filter((t) => t && String(t.message || '').trim())
  if (list.length < 2) return false
  const first = list[0].message
  return list.every((t) => t.message === first)
}

/** Sort helpers for filters — reuse weekday order when comparing schedules. */
export function compareClassesForMessaging(a, b) {
  const dayA = WEEKDAY_ORDER[a?.day_of_week || a?.dayOfWeek] ?? 999
  const dayB = WEEKDAY_ORDER[b?.day_of_week || b?.dayOfWeek] ?? 999
  if (dayA !== dayB) return dayA - dayB
  return String(a?.name || '').localeCompare(String(b?.name || ''))
}

export const DEFAULT_GROUP_MESSAGE =
  'Hi everyone,\n\n' +
  'This is a message for *{class_name}* ({level} {subject}).\n\n' +
  'Class timing: {class_timing}\n' +
  'Next lesson: {next_lesson_date}\n\n' +
  'Thank you!'

export const GROUP_MESSAGE_TEMPLATES = [
  {
    id: 'blank',
    label: 'Blank / custom',
    body: DEFAULT_GROUP_MESSAGE
  },
  {
    id: 'general-reminder',
    label: 'General class reminder',
    body:
      'Hi everyone,\n\n' +
      'Reminder for *{class_name}* ({level} {subject}):\n' +
      'Next lesson is on *{next_lesson_date}* ({class_timing}).\n\n' +
      'See you in class!\n' +
      '{teacher_name}'
  },
  {
    id: 'cancellation',
    label: 'Lesson cancellation',
    body:
      'Hi everyone,\n\n' +
      'Please note that the upcoming *{class_name}* lesson on *{next_lesson_date}* ({class_timing}) has been cancelled.\n\n' +
      'Thank you for your understanding.\n' +
      '{teacher_name}'
  }
]

export const GROUP_MESSAGE_PLACEHOLDERS = [
  { token: '{class_name}', label: 'Class name' },
  { token: '{level}', label: 'Class level' },
  { token: '{subject}', label: 'Subject' },
  { token: '{class_timing}', label: 'Day and time' },
  { token: '{next_lesson_date}', label: 'Next lesson date' },
  { token: '{teacher_name}', label: 'Teacher name' }
]
