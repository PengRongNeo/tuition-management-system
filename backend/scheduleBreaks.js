/**
 * Global schedule breaks (date ranges + discrete dates) and class reschedules.
 * Breaks remove a calendar day from expected class sessions and reminder sends.
 */

export const SCHEDULE_SETTINGS_COLLECTION = 'scheduleSettings'
export const SCHEDULE_SETTINGS_DOC = 'global'

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
]

export function isValidYmd (ymd) {
  if (!YMD_RE.test(String(ymd || ''))) return false
  const [y, m, d] = String(ymd).split('-').map((n) => parseInt(n, 10))
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

export function compareYmd (a, b) {
  return String(a).localeCompare(String(b))
}

export function addDaysYmd (ymd, days) {
  const [y, m, d] = String(ymd).split('-').map((n) => parseInt(n, 10))
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function weekdayLongFromYmd (ymd) {
  const [y, m, d] = String(ymd).split('-').map((n) => parseInt(n, 10))
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return DAY_NAMES[dt.getUTCDay()]
}

function newId (prefix = 'brk') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/** Expand one break entry into inclusive YMD strings. */
export function expandBreakToYmds (breakItem) {
  const out = new Set()
  if (!breakItem) return out
  const dates = Array.isArray(breakItem.dates) ? breakItem.dates : []
  for (const raw of dates) {
    const ymd = String(raw || '').slice(0, 10)
    if (isValidYmd(ymd)) out.add(ymd)
  }
  const start = String(breakItem.startDate || breakItem.start || '').slice(0, 10)
  const end = String(breakItem.endDate || breakItem.end || '').slice(0, 10)
  if (isValidYmd(start) && isValidYmd(end) && compareYmd(start, end) <= 0) {
    let cur = start
    while (compareYmd(cur, end) <= 0) {
      out.add(cur)
      cur = addDaysYmd(cur, 1)
      if (out.size > 800) break
    }
  }
  return out
}

export function collectBreakYmds (breaks) {
  const out = new Set()
  for (const b of breaks || []) {
    for (const ymd of expandBreakToYmds(b)) out.add(ymd)
  }
  return out
}

export function isYmdInBreaks (ymd, breaks) {
  const key = String(ymd || '').slice(0, 10)
  if (!isValidYmd(key)) return false
  return collectBreakYmds(breaks).has(key)
}

export function normalizeBreakEntry (raw = {}) {
  const label = String(raw.label || '').trim()
  const mode =
    String(raw.mode || '').toLowerCase() === 'dates' ? 'dates' : 'range'
  const startDate = String(raw.startDate || raw.start || '').slice(0, 10)
  const endDate = String(raw.endDate || raw.end || '').slice(0, 10)
  const dates = [
    ...new Set(
      (Array.isArray(raw.dates) ? raw.dates : [])
        .map((d) => String(d || '').slice(0, 10))
        .filter(isValidYmd)
    )
  ].sort()

  if (mode === 'range') {
    if (!isValidYmd(startDate) || !isValidYmd(endDate)) {
      return { error: 'Break range requires valid start and end dates.' }
    }
    if (compareYmd(startDate, endDate) > 0) {
      return { error: 'Break start date must be on or before end date.' }
    }
    return {
      id: String(raw.id || '').trim() || newId('brk'),
      label: label || `Break ${startDate} → ${endDate}`,
      mode: 'range',
      startDate,
      endDate,
      dates: []
    }
  }

  if (!dates.length) {
    return { error: 'Select at least one break date.' }
  }
  return {
    id: String(raw.id || '').trim() || newId('brk'),
    label: label || (dates.length === 1 ? `Break ${dates[0]}` : `Break (${dates.length} dates)`),
    mode: 'dates',
    startDate: '',
    endDate: '',
    dates
  }
}

export function normalizeRescheduleEntry (raw = {}) {
  const classId = String(raw.classId || raw.class_id || '').trim()
  const originalDate = String(
    raw.originalDate || raw.original_date || ''
  ).slice(0, 10)
  const newDate = String(raw.newDate || raw.new_date || '').slice(0, 10)
  const startTime = String(raw.startTime || raw.start_time || '').trim()
  const endTime = String(raw.endTime || raw.end_time || '').trim()
  const remark = String(raw.remark || raw.remarks || '').trim()
  if (!classId) return { error: 'classId is required' }
  if (!isValidYmd(originalDate)) return { error: 'originalDate is required' }
  if (!isValidYmd(newDate)) return { error: 'Reschedule date is required' }
  if (!startTime || !endTime) {
    return { error: 'Reschedule start and end time are required' }
  }
  return {
    id: String(raw.id || '').trim() || newId('rsch'),
    classId,
    originalDate,
    newDate,
    startTime,
    endTime,
    remark,
    createdAt: raw.createdAt || null
  }
}

export async function loadScheduleSettings (db) {
  const empty = { breaks: [], reschedules: [] }
  try {
    const snap = await db
      .collection(SCHEDULE_SETTINGS_COLLECTION)
      .doc(SCHEDULE_SETTINGS_DOC)
      .get()
    if (!snap.exists) return empty
    const data = snap.data() || {}
    const breaks = []
    for (const raw of Array.isArray(data.breaks) ? data.breaks : []) {
      const n = normalizeBreakEntry(raw)
      if (!n.error) breaks.push(n)
    }
    const reschedules = []
    for (const raw of Array.isArray(data.reschedules) ? data.reschedules : []) {
      const n = normalizeRescheduleEntry(raw)
      if (!n.error) reschedules.push(n)
    }
    return { breaks, reschedules }
  } catch (e) {
    console.error('[schedule breaks] load failed:', e?.message || e)
    return empty
  }
}

/**
 * Class weekly sessions that fall on break dates in [fromYmd, toYmd].
 */
export function listAffectedSessions (classes, breaks, fromYmd, toYmd) {
  const breakSet = collectBreakYmds(breaks)
  if (!breakSet.size) return []
  const from = isValidYmd(fromYmd) ? fromYmd : addDaysYmd(new Date().toISOString().slice(0, 10), 0)
  const to = isValidYmd(toYmd) ? toYmd : addDaysYmd(from, 90)
  const out = []
  for (const cls of classes || []) {
    if (!cls || cls.active === false) continue
    const classId = cls.id || cls.classId
    if (!classId) continue
    const day = String(cls.day_of_week || cls.dayOfWeek || '').trim()
    if (!day) continue
    const startTime = String(cls.start_time || cls.startTime || '').trim()
    const endTime = String(cls.end_time || cls.endTime || '').trim()
    let cur = from
    while (compareYmd(cur, to) <= 0) {
      if (breakSet.has(cur) && weekdayLongFromYmd(cur) === day) {
        out.push({
          classId,
          className: cls.name || '',
          originalDate: cur,
          dayOfWeek: day,
          startTime,
          endTime
        })
      }
      cur = addDaysYmd(cur, 1)
    }
  }
  out.sort((a, b) => {
    const d = compareYmd(a.originalDate, b.originalDate)
    if (d !== 0) return d
    return String(a.className).localeCompare(String(b.className))
  })
  return out
}

export function findRescheduleForOriginal (reschedules, classId, originalDate) {
  const cid = String(classId || '')
  const od = String(originalDate || '').slice(0, 10)
  return (reschedules || []).find(
    (r) => r.classId === cid && r.originalDate === od
  ) || null
}

export function reschedulesOnDate (reschedules, ymd) {
  const key = String(ymd || '').slice(0, 10)
  return (reschedules || []).filter((r) => r.newDate === key)
}
