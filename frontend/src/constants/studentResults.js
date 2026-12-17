/**
 * Yearly academic results: % scores per assessment.
 * Sec 4/5 use WA1 / WA2 / Prelim / SEC; others use WA1 / WA2 / WA3 / EOY.
 *
 * Grade bands follow the common school %→O-level conversion
 * (A1 ≥75, A2 ≥70, …) used for distinction reporting.
 */

export const RESULT_SCHEME_STANDARD = 'standard'
export const RESULT_SCHEME_SEC45 = 'sec45'

export const STANDARD_ASSESSMENTS = [
  { key: 'wa1', label: 'WA1' },
  { key: 'wa2', label: 'WA2' },
  { key: 'wa3', label: 'WA3' },
  { key: 'eoy', label: 'EOY' }
]

export const SEC45_ASSESSMENTS = [
  { key: 'wa1', label: 'WA1' },
  { key: 'wa2', label: 'WA2' },
  { key: 'prelim', label: 'Prelim' },
  { key: 'sec', label: 'SEC exam' }
]

/** Inclusive lower bounds for O-level-style grades (highest first). */
export const PERCENT_GRADE_BANDS = [
  { grade: 'A1', min: 75 },
  { grade: 'A2', min: 70 },
  { grade: 'B3', min: 65 },
  { grade: 'B4', min: 60 },
  { grade: 'C5', min: 55 },
  { grade: 'C6', min: 50 },
  { grade: 'D7', min: 45 },
  { grade: 'E8', min: 40 },
  { grade: 'F9', min: 0 }
]

export const DISTINCTION_GRADES = new Set(['A1', 'A2'])

export function isSec45Level (level) {
  const s = String(level || '').trim().toLowerCase()
  return s === 'sec 4' || s === 'sec 5' || s === 'sec4' || s === 'sec5'
}

export function resolveResultScheme (level) {
  return isSec45Level(level) ? RESULT_SCHEME_SEC45 : RESULT_SCHEME_STANDARD
}

export function assessmentsForScheme (scheme) {
  return scheme === RESULT_SCHEME_SEC45 ? SEC45_ASSESSMENTS : STANDARD_ASSESSMENTS
}

export function assessmentsForLevel (level) {
  return assessmentsForScheme(resolveResultScheme(level))
}

/** Parse user % input → number 0–100 or null (empty/invalid). */
export function parsePercentScore (raw) {
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(/%/g, ''))
  if (!Number.isFinite(n)) return null
  if (n < 0 || n > 100) return null
  return Math.round(n * 10) / 10
}

export function gradeFromPercent (percent) {
  const n = parsePercentScore(percent)
  if (n == null) return null
  for (const band of PERCENT_GRADE_BANDS) {
    if (n >= band.min) return band.grade
  }
  return 'F9'
}

export function isDistinctionGrade (grade) {
  return DISTINCTION_GRADES.has(String(grade || '').toUpperCase())
}

export function isDistinctionPercent (percent) {
  return isDistinctionGrade(gradeFromPercent(percent))
}

export function emptyScoresForScheme (scheme) {
  const out = {}
  for (const a of assessmentsForScheme(scheme)) out[a.key] = null
  return out
}

export function normalizeScores (scheme, scores = {}) {
  const out = emptyScoresForScheme(scheme)
  for (const a of assessmentsForScheme(scheme)) {
    out[a.key] = parsePercentScore(scores?.[a.key])
  }
  return out
}

/** Ordered filled scores for improvement (earliest → latest assessment). */
export function filledScoresInOrder (scheme, scores = {}) {
  const list = []
  for (const a of assessmentsForScheme(scheme)) {
    const n = parsePercentScore(scores?.[a.key])
    if (n != null) list.push({ key: a.key, label: a.label, percent: n })
  }
  return list
}

/**
 * Improvement = latest filled − earliest filled (pp).
 * null when fewer than 2 scores.
 */
export function computeImprovement (scheme, scores = {}) {
  const filled = filledScoresInOrder(scheme, scores)
  if (filled.length < 2) return null
  const first = filled[0].percent
  const last = filled[filled.length - 1].percent
  return Math.round((last - first) * 10) / 10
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

export function summarizeResults (rows = []) {
  let scored = 0
  let distinctions = 0
  let improved = 0
  let declined = 0
  let unchanged = 0
  let withTrend = 0

  for (const row of rows) {
    const scheme = row.scheme || resolveResultScheme(row.level)
    const scores = row.scores || {}
    const filled = filledScoresInOrder(scheme, scores)
    for (const f of filled) {
      scored++
      if (isDistinctionPercent(f.percent)) distinctions++
    }
    const delta = computeImprovement(scheme, scores)
    if (delta == null) continue
    withTrend++
    if (delta > 0) improved++
    else if (delta < 0) declined++
    else unchanged++
  }

  return {
    rowCount: rows.length,
    scoredCount: scored,
    distinctionCount: distinctions,
    distinctionRate: scored > 0 ? distinctions / scored : 0,
    withTrend,
    improved,
    declined,
    unchanged,
    improvedRate: withTrend > 0 ? improved / withTrend : 0
  }
}
