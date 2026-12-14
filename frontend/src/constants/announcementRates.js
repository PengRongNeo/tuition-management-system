/**
 * 2027 group-tuition announcement rates for parent WhatsApp messages.
 *
 * Values match the Sec bands in `DEFAULT_RATE_BY_LEVEL` (classForm.js).
 * Kept as a dedicated announcement config so WhatsApp copy can resolve rates
 * without writing to student fees, payments, historical bills, or class pricing.
 */
export const ANNOUNCEMENT_HOURLY_RATES_2027 = Object.freeze({
  'Sec 1': 30,
  'Sec 2': 32,
  'Sec 3': 35,
  'Sec 4': 40
})

/**
 * Normalize a student/class level label to a canonical key when possible.
 * Does not promote or increment levels — uses the recorded 2027 level as-is.
 */
export function normalizeAnnouncementLevel(level) {
  const raw = String(level || '').trim()
  if (!raw) return ''

  if (Object.prototype.hasOwnProperty.call(ANNOUNCEMENT_HOURLY_RATES_2027, raw)) {
    return raw
  }

  const compact = raw.replace(/\s+/g, ' ')
  const secMatch = /^sec(?:ondary)?\s*([1-4])\b/i.exec(compact)
  if (secMatch) return `Sec ${secMatch[1]}`

  const lower = compact.toLowerCase()
  for (const key of Object.keys(ANNOUNCEMENT_HOURLY_RATES_2027)) {
    if (key.toLowerCase() === lower) return key
  }
  return raw
}

/**
 * @returns {number|null} Hourly rate or null when level is missing/unsupported.
 */
export function getAnnouncementHourlyRate(level) {
  const key = normalizeAnnouncementLevel(level)
  if (!key) return null
  if (!Object.prototype.hasOwnProperty.call(ANNOUNCEMENT_HOURLY_RATES_2027, key)) {
    return null
  }
  const rate = Number(ANNOUNCEMENT_HOURLY_RATES_2027[key])
  return Number.isFinite(rate) ? rate : null
}

export function formatAnnouncementHourlyRate(level) {
  const rate = getAnnouncementHourlyRate(level)
  if (rate == null) return 'N/A'
  return `$${rate}`
}

export function getStudentLevelLabel(student) {
  const raw = String(student?.level || '').trim()
  if (!raw) return 'N/A'
  const normalized = normalizeAnnouncementLevel(raw)
  return normalized || raw
}

export function isAnnouncementLevelSupported(level) {
  return getAnnouncementHourlyRate(level) != null
}

/**
 * Compare enrolled class rates to the announcement rate for the student's level.
 * Returns differing class summaries for manual review (read-only; no writes).
 */
export function findNonStandardFeeArrangements(student) {
  const expected = getAnnouncementHourlyRate(student?.level)
  if (expected == null) return []

  const enrolled = Array.isArray(student?.enrolledClasses)
    ? student.enrolledClasses
    : []
  const diffs = []
  for (const enr of enrolled) {
    if (enr?.active === false) continue
    const rate = Number(
      enr.ratePerHour ??
        enr.rate_per_hour ??
        enr.ratePerLesson ??
        enr.rate_per_lesson
    )
    if (!Number.isFinite(rate)) continue
    if (Math.abs(rate - expected) > 0.001) {
      diffs.push({
        classId: enr.classId || enr.class_id || '',
        className: enr.className || enr.class_name || 'Class',
        ratePerHour: rate,
        expectedRate: expected
      })
    }
  }
  return diffs
}
