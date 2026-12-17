/**
 * Client-side schedule break helpers (mirrors backend/scheduleBreaks.js).
 */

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

/** Filter Date objects (or YMD strings) that fall on a break. */
export function filterDatesOutsideBreaks (dates, breaks) {
  const breakSet = collectBreakYmds(breaks)
  if (!breakSet.size) return dates || []
  return (dates || []).filter((d) => {
    if (d instanceof Date) {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return !breakSet.has(`${y}-${m}-${day}`)
    }
    return !breakSet.has(String(d || '').slice(0, 10))
  })
}

export function listAffectedSessions (classes, breaks, fromYmd, toYmd) {
  const breakSet = collectBreakYmds(breaks)
  if (!breakSet.size) return []
  const from = isValidYmd(fromYmd)
    ? fromYmd
    : new Date().toISOString().slice(0, 10)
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
  return (
    (reschedules || []).find(
      (r) =>
        String(r.classId || r.class_id || '') === cid &&
        String(r.originalDate || r.original_date || '').slice(0, 10) === od
    ) || null
  )
}

export function reschedulesOnDate (reschedules, ymd) {
  const key = String(ymd || '').slice(0, 10)
  return (reschedules || []).filter(
    (r) => String(r.newDate || r.new_date || '').slice(0, 10) === key
  )
}

export function formatBreakSummary (breakItem) {
  if (!breakItem) return ''
  if (breakItem.mode === 'dates' || (breakItem.dates || []).length) {
    const dates = [...(breakItem.dates || [])].sort()
    if (dates.length <= 3) return dates.join(', ')
    return `${dates.slice(0, 3).join(', ')} (+${dates.length - 3} more)`
  }
  return `${breakItem.startDate} → ${breakItem.endDate}`
}
