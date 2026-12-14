/**
 * Parse a class schedule time to minutes from midnight.
 * Supports 24h "HH:MM" and "H:MM AM/PM". Returns null when unparsable.
 */
export function timeToMinutes(time) {
  if (time == null) return null
  if (typeof time === 'number' && Number.isFinite(time)) {
    // Allow minutes-from-midnight if ever passed directly.
    if (time >= 0 && time < 24 * 60) return Math.floor(time)
    return null
  }
  if (typeof time !== 'string') return null
  const trimmed = time.trim()
  if (!trimmed) return null

  const withPeriod = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(trimmed)
  if (withPeriod) {
    let hours = parseInt(withPeriod[1], 10)
    const minutes = parseInt(withPeriod[2], 10)
    const p = withPeriod[3].toUpperCase()
    if (p === 'PM' && hours !== 12) hours += 12
    if (p === 'AM' && hours === 12) hours = 0
    if (Number.isNaN(hours) || Number.isNaN(minutes)) return null
    return hours * 60 + minutes
  }
  const m24 = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed)
  if (m24) {
    const hours = parseInt(m24[1], 10)
    const minutes = parseInt(m24[2], 10)
    if (
      Number.isNaN(hours) ||
      Number.isNaN(minutes) ||
      hours > 23 ||
      minutes > 59
    ) {
      return null
    }
    return hours * 60 + minutes
  }
  return null
}

export const WEEKDAY_ORDER = {
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
  Sunday: 7
}

/**
 * Build a classId → class map from the Classes page dataset.
 * @param {Array<object>} classes
 */
export function buildClassByIdMap(classes) {
  const map = new Map()
  for (const cls of classes || []) {
    if (cls?.id) map.set(String(cls.id), cls)
  }
  return map
}

export function buildClassByNameMap(classes) {
  const map = new Map()
  for (const cls of classes || []) {
    const name = String(cls?.name || '').trim().toLowerCase()
    if (!name) continue
    // Prefer an active class when names collide.
    const existing = map.get(name)
    if (!existing || (existing.active === false && cls.active !== false)) {
      map.set(name, cls)
    }
  }
  return map
}

export function isClassActive(cls) {
  if (!cls) return false
  // Treat missing `active` as active for legacy docs; only false/0/'inactive' are inactive.
  if (cls.active === false || cls.active === 0 || cls.active === 'inactive') {
    return false
  }
  return true
}

/**
 * Format a stored class time into 12-hour Singapore-style text, e.g. "3:30pm".
 * Accepts 24h "HH:MM" or already-12h strings. Returns '' when unparsable.
 */
export function formatScheduleTime12h(timeStr) {
  if (timeStr == null || timeStr === '') return ''
  const raw = String(timeStr).trim()
  if (!raw) return ''

  const already12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(raw)
  if (already12) {
    let hours = Number(already12[1])
    const minutes = already12[2]
    const period = already12[3].toLowerCase()
    if (!Number.isFinite(hours) || hours < 1 || hours > 12) return ''
    return `${hours}:${minutes}${period}`
  }

  const mins = timeToMinutes(raw)
  if (mins == null) return ''
  let hours24 = Math.floor(mins / 60)
  const minutes = String(mins % 60).padStart(2, '0')
  const period = hours24 >= 12 ? 'pm' : 'am'
  hours24 = hours24 % 12
  if (hours24 === 0) hours24 = 12
  return `${hours24}:${minutes}${period}`
}

function normalizeDayLabel(day) {
  const raw = String(day || '').trim()
  if (!raw) return ''
  const found = Object.keys(WEEKDAY_ORDER).find(
    (d) => d.toLowerCase() === raw.toLowerCase()
  )
  return found || raw
}

function enrolmentClassId(entry) {
  return String(
    entry?.classId ||
      entry?.class_id ||
      entry?.classID ||
      ''
  ).trim()
}

/**
 * Resolve the class record for an enrolment.
 * Prefer classId lookup, then exact class name, using the Classes page data.
 * Also accepts schedule fields already embedded on the enrolment object.
 */
export function resolveEnrolmentClass(entry, classById, classByName) {
  const classId = enrolmentClassId(entry)
  let cls = null
  if (classId && classById instanceof Map) {
    cls = classById.get(classId) || null
  }
  if (!cls) {
    const name = String(entry?.className || entry?.class_name || '')
      .trim()
      .toLowerCase()
    if (name && classByName instanceof Map) {
      cls = classByName.get(name) || null
    }
  }

  // Enrolment payloads from /api/students may already include schedule fields.
  const embedded = {
    id: classId || cls?.id || '',
    name: entry?.className || entry?.class_name || cls?.name || '',
    subject: entry?.subject || cls?.subject || '',
    day_of_week:
      entry?.day_of_week ||
      entry?.dayOfWeek ||
      cls?.day_of_week ||
      cls?.dayOfWeek ||
      '',
    start_time:
      entry?.start_time ||
      entry?.startTime ||
      cls?.start_time ||
      cls?.startTime ||
      '',
    end_time:
      entry?.end_time ||
      entry?.endTime ||
      cls?.end_time ||
      cls?.endTime ||
      '',
    active:
      entry?.active !== undefined
        ? entry.active
        : cls?.active !== undefined
          ? cls.active
          : true
  }

  // If we have neither a class doc nor useful embedded fields, treat as unresolved.
  if (!cls && !embedded.name && !embedded.subject && !classId) return null
  return { ...cls, ...embedded, id: embedded.id || cls?.id || classId }
}

/**
 * Resolve active schedule rows for one student from enrolledClasses + class map.
 * Incomplete schedules are returned with `incomplete: true` so callers can warn.
 */
export function getStudentScheduleEntries(student, classById) {
  const enrolled = Array.isArray(student?.enrolledClasses)
    ? student.enrolledClasses
    : []

  let idMap
  let nameMap
  if (classById instanceof Map) {
    idMap = classById
    nameMap = buildClassByNameMap([...classById.values()])
  } else if (Array.isArray(classById)) {
    idMap = buildClassByIdMap(classById)
    nameMap = buildClassByNameMap(classById)
  } else if (classById && typeof classById === 'object') {
    const list = Object.values(classById)
    idMap = buildClassByIdMap(list)
    nameMap = buildClassByNameMap(list)
  } else {
    idMap = new Map()
    nameMap = new Map()
  }

  const seen = new Set()
  const entries = []

  for (const enr of enrolled) {
    const cls = resolveEnrolmentClass(enr, idMap, nameMap)
    if (!cls) continue
    if (!isClassActive(cls)) continue

    const subject = String(cls.subject || '').trim()
    const className = String(cls.name || enr.className || '').trim()
    const label = subject || className
    if (!label) continue

    const classId = String(cls.id || enrolmentClassId(enr) || className)
    const day = normalizeDayLabel(cls.day_of_week || cls.dayOfWeek)
    const startRaw = cls.start_time || cls.startTime || ''
    const endRaw = cls.end_time || cls.endTime || ''
    const startLabel = formatScheduleTime12h(startRaw)
    const endLabel = formatScheduleTime12h(endRaw)
    const incomplete = !day || !startLabel || !endLabel

    const dedupeKey = [
      classId,
      day.toLowerCase(),
      startLabel,
      endLabel,
      label.toLowerCase()
    ].join('|')
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)

    entries.push({
      classId,
      subject: label,
      className,
      day,
      startTime: startLabel,
      endTime: endLabel,
      startMinutes: timeToMinutes(startRaw) ?? 9999,
      dayOrder: WEEKDAY_ORDER[day] ?? 999,
      incomplete
    })
  }

  entries.sort((a, b) => {
    if (a.dayOrder !== b.dayOrder) return a.dayOrder - b.dayOrder
    if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes
    return a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' })
  })

  return entries
}

export function formatScheduleEntries(entries) {
  const complete = (entries || []).filter((e) => !e.incomplete)
  return complete
    .map((e) => `*${e.subject}* – ${e.day}, ${e.startTime} – ${e.endTime}`)
    .join('\n')
}

export function getPossessiveName(name) {
  const clean = String(name || '').trim()
  if (!clean) return "Student's"
  return clean.toLowerCase().endsWith('s') ? `${clean}'` : `${clean}'s`
}

/**
 * Format schedule text for one or more students (siblings share one parent chat).
 * Multiple students → named sections so subjects/timings never mix.
 */
export function formatStudentsScheduleText(students, classById) {
  const list = (students || []).filter(Boolean)
  if (list.length === 0) return ''

  if (list.length === 1) {
    return formatScheduleEntries(getStudentScheduleEntries(list[0], classById))
  }

  return list
    .map((s) => {
      const name = s.name || 'Student'
      const body = formatScheduleEntries(getStudentScheduleEntries(s, classById))
      return `*${getPossessiveName(name)} Schedule*\n${body || '(No active class schedule)'}`
    })
    .join('\n\n')
}

export function messageUsesStudentSchedule(template) {
  return String(template || '').includes('{student_schedule}')
}

/**
 * Validate selected students when `{student_schedule}` is present.
 * Returns students with no usable schedule rows or incomplete class timings.
 */
export function findScheduleWarnings(students, classById) {
  const missing = []
  const incomplete = []

  for (const s of students || []) {
    const entries = getStudentScheduleEntries(s, classById)
    if (entries.length === 0) {
      missing.push(s)
      continue
    }
    if (entries.some((e) => e.incomplete)) {
      incomplete.push(s)
    }
  }

  return { missing, incomplete }
}
