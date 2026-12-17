/**
 * Adhoc / makeup lessons: one-off session_date (does not repeat weekly).
 * Creating one adds a schedule slot + lesson/attendance so fees and revenue
 * are recorded immediately. Mixed levels use per-enrolment hourly rates.
 */

/** Mirrors DEFAULT_RATE_BY_LEVEL in classForm.js (kept local for Node tests). */
const RATE_BY_LEVEL = {
  'Primary 1': 22,
  'Primary 2': 22,
  'Primary 3': 25,
  'Primary 4': 25,
  'Primary 5': 28,
  'Primary 6': 28,
  'Sec 1': 30,
  'Sec 2': 32,
  'Sec 3': 35,
  'Sec 4': 40,
  'Sec 5': 40
}

export const CLASS_TYPE_REGULAR = 'regular'
export const CLASS_TYPE_ADHOC = 'adhoc'

/** Map student level labels (Pri N) onto class-form rate keys (Primary N). */
export function studentLevelToRateKey (level) {
  const raw = String(level || '').trim()
  if (!raw) return ''
  if (Object.prototype.hasOwnProperty.call(RATE_BY_LEVEL, raw)) {
    return raw
  }
  const pri = /^pri(?:mary)?\s*([1-6])\b/i.exec(raw)
  if (pri) return `Primary ${pri[1]}`
  const sec = /^sec(?:ondary)?\s*([1-5])\b/i.exec(raw)
  if (sec) return `Sec ${sec[1]}`
  return raw
}

export function getDefaultRateForStudentLevel (level) {
  const key = studentLevelToRateKey(level)
  return RATE_BY_LEVEL[key] ?? 0
}

export function isAdhocClass (cls) {
  if (!cls) return false
  const t = String(cls.class_type || cls.classType || '').toLowerCase()
  return t === CLASS_TYPE_ADHOC || t === 'makeup'
}

export function getClassSessionDate (cls) {
  return String(cls?.session_date || cls?.sessionDate || '').slice(0, 10)
}

/**
 * Default name: "Makeup lesson for A, B & C"
 */
export function buildAdhocClassName (studentNames = []) {
  const names = [...new Set(
    (studentNames || [])
      .map((n) => String(n || '').trim())
      .filter(Boolean)
  )]
  if (!names.length) return 'Makeup lesson'
  if (names.length === 1) {
    return `Makeup lesson for ${names[0]}`
  }
  if (names.length === 2) {
    return `Makeup lesson for ${names[0]} & ${names[1]}`
  }
  const head = names.slice(0, -1).join(', ')
  const last = names[names.length - 1]
  return `Makeup lesson for ${head} & ${last}`
}

export function getEnrolmentRatePerHour (enrolment, fallback = 0) {
  if (!enrolment) return Number(fallback) || 0
  const n = Number(
    enrolment.rate_per_hour ??
      enrolment.ratePerHour ??
      fallback
  )
  return Number.isFinite(n) && n >= 0 ? n : Number(fallback) || 0
}

/** Weekday long name from YYYY-MM-DD (local calendar interpretation via UTC noon). */
export function weekdayFromSessionDate (ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''))
  if (!m) return ''
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12, 0, 0))
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC'
  }).format(dt)
}
