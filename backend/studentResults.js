/**
 * Yearly student academic results (% scores).
 * Schemes mirror frontend/src/constants/studentResults.js
 */

export const STUDENT_RESULTS_COLLECTION = 'studentResults'

export const RESULT_SCHEME_STANDARD = 'standard'
export const RESULT_SCHEME_SEC45 = 'sec45'

const STANDARD_KEYS = ['wa1', 'wa2', 'wa3', 'eoy']
const SEC45_KEYS = ['wa1', 'wa2', 'prelim', 'sec']

export function isSec45Level (level) {
  const s = String(level || '').trim().toLowerCase()
  return s === 'sec 4' || s === 'sec 5' || s === 'sec4' || s === 'sec5'
}

export function resolveResultScheme (level) {
  return isSec45Level(level) ? RESULT_SCHEME_SEC45 : RESULT_SCHEME_STANDARD
}

export function scoreKeysForScheme (scheme) {
  return scheme === RESULT_SCHEME_SEC45 ? SEC45_KEYS : STANDARD_KEYS
}

export function parsePercentScore (raw) {
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(/%/g, ''))
  if (!Number.isFinite(n) || n < 0 || n > 100) return null
  return Math.round(n * 10) / 10
}

export function normalizeScores (scheme, scores = {}) {
  const out = {}
  for (const key of scoreKeysForScheme(scheme)) {
    out[key] = parsePercentScore(scores?.[key])
  }
  return out
}

export function resultDocId (studentId, year, subject) {
  const sid = String(studentId || '').replace(/\//g, '_')
  const y = String(year || '')
  const sub = String(subject || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'subject'
  return `${sid}_${y}_${sub}`
}

export function normalizeResultPayload (body = {}) {
  const studentId = String(body.studentId || body.student_id || '').trim()
  const year = Number(body.year)
  const subject = String(body.subject || '').trim()
  const level = String(body.level || body.level_at_year || body.levelAtYear || '').trim()
  if (!studentId) return { error: 'studentId is required' }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { error: 'year must be a valid calendar year' }
  }
  if (!subject) return { error: 'subject is required' }

  const scheme =
    body.scheme === RESULT_SCHEME_SEC45 || body.scheme === RESULT_SCHEME_STANDARD
      ? body.scheme
      : resolveResultScheme(level)
  const scores = normalizeScores(scheme, body.scores || {})
  const classId = String(body.classId || body.class_id || '').trim()

  return {
    studentId,
    year,
    subject,
    level,
    scheme,
    scores,
    classId,
    id: resultDocId(studentId, year, subject)
  }
}
