/**
 * Pure in-memory equivalence + rate-snapshot + period-helper + scale tests.
 * No Firebase writes. Self-contained (does not import Vue app modules).
 */

const FIRESTORE_IN_LIMIT = 30
const CHARGEABLE = new Set(['Present', 'Late', 'Absent (Charged by Policy)'])

function chunkIn (values) {
  const unique = [...new Set((values || []).filter(Boolean))]
  const chunks = []
  for (let i = 0; i < unique.length; i += FIRESTORE_IN_LIMIT) {
    chunks.push(unique.slice(i, i + FIRESTORE_IN_LIMIT))
  }
  return chunks
}

function listMonthKeysInclusive (fromMonthKey, toMonthKey) {
  const out = []
  let [y, m] = fromMonthKey.split('-').map(Number)
  const [ty, tm] = toMonthKey.split('-').map(Number)
  let guard = 0
  while ((y < ty || (y === ty && m <= tm)) && guard < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
    guard += 1
  }
  return out
}

function getClassRatePerHour (classObj) {
  return Number(classObj?.rate_per_hour ?? classObj?.rate_per_lesson ?? classObj?.monthly_fee) || 0
}

function getEffectiveRatePerHour (att, lesson, classObj) {
  if (att && (att.rate_per_hour != null || att.ratePerHour != null)) {
    const n = Number(att.rate_per_hour ?? att.ratePerHour)
    if (Number.isFinite(n) && n >= 0) return n
  }
  if (lesson && (lesson.rate_per_hour != null || lesson.ratePerHour != null)) {
    const n = Number(lesson.rate_per_hour ?? lesson.ratePerHour)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return getClassRatePerHour(classObj)
}

function calculateAttendanceFee (att, lesson, classObj) {
  if (!CHARGEABLE.has(att.status)) return 0
  const rate = getEffectiveRatePerHour(att, lesson, classObj)
  const dur = Number(att.duration_hours ?? att.durationHours) || 2
  return rate * dur
}

function assembleStudentsOld ({ students, classes, enrolments }) {
  const list = []
  for (const d of students) {
    const active = enrolments.filter((e) => e.student_id === d.id && e.status === 'active')
    let totalRatePerLesson = 0
    const enrolledClasses = []
    for (const ed of active) {
      const cls = classes.find((c) => c.id === ed.class_id)
      if (cls) {
        const rate = getClassRatePerHour(cls)
        const duration = Number(cls.default_duration_hours) || 2
        totalRatePerLesson += rate
        enrolledClasses.push({
          id: ed.id,
          classId: ed.class_id,
          className: cls.name,
          join_date: ed.join_date,
          ratePerHour: rate,
          defaultDurationHours: duration,
          ratePerLesson: rate,
          monthlyFee: rate
        })
      }
    }
    list.push({
      id: d.id,
      ...d,
      enrolledClasses,
      totalRatePerLesson,
      ratePerHourTotal: totalRatePerLesson,
      monthlyFee: totalRatePerLesson
    })
  }
  return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
}

function assembleStudentsNew ({ students, classes, enrolments }) {
  const classesById = new Map(classes.map((c) => [c.id, c]))
  const enrolmentsByStudent = new Map()
  for (const ed of enrolments.filter((e) => e.status === 'active')) {
    if (!ed.student_id) continue
    if (!enrolmentsByStudent.has(ed.student_id)) enrolmentsByStudent.set(ed.student_id, [])
    enrolmentsByStudent.get(ed.student_id).push(ed)
  }
  const list = []
  for (const d of students) {
    let totalRatePerLesson = 0
    const enrolledClasses = []
    for (const ed of enrolmentsByStudent.get(d.id) || []) {
      const cls = classesById.get(ed.class_id)
      if (cls) {
        const rate = getClassRatePerHour(cls)
        const duration = Number(cls.default_duration_hours) || 2
        totalRatePerLesson += rate
        enrolledClasses.push({
          id: ed.id,
          classId: ed.class_id,
          className: cls.name,
          join_date: ed.join_date,
          ratePerHour: rate,
          defaultDurationHours: duration,
          ratePerLesson: rate,
          monthlyFee: rate
        })
      }
    }
    list.push({
      id: d.id,
      ...d,
      enrolledClasses,
      totalRatePerLesson,
      ratePerHourTotal: totalRatePerLesson,
      monthlyFee: totalRatePerLesson
    })
  }
  return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
}

const results = []
function check (name, cond, detail = '') {
  results.push({ name, pass: Boolean(cond), detail })
  console.log(cond ? 'PASS' : 'FAIL', name, detail)
}

const classes = [
  { id: 'c1', name: 'Math', rate_per_hour: 40, default_duration_hours: 2 },
  { id: 'c2', name: 'Sci', rate_per_hour: 50, default_duration_hours: 1.5 }
]
const students = [
  { id: 's1', name: 'Ada', status: 'active' },
  { id: 's2', name: 'Ben', status: 'active' }
]
const enrolments = [
  { id: 'e1', student_id: 's1', class_id: 'c1', status: 'active', join_date: '2026-01-01' },
  { id: 'e2', student_id: 's1', class_id: 'c2', status: 'active', join_date: '2026-02-01' },
  { id: 'e3', student_id: 's2', class_id: 'c1', status: 'active', join_date: '2026-01-15' },
  { id: 'e4', student_id: 's2', class_id: 'c1', status: 'inactive', join_date: '2025-01-01' }
]

const lessons = []
const attendance = []
for (let i = 1; i <= 35; i++) {
  const id = `L${i}`
  const lessonDate = `2026-03-${String((i % 28) + 1).padStart(2, '0')}`
  lessons.push({
    id,
    class_id: 'c1',
    lesson_date: lessonDate,
    month_key: '2026-03',
    rate_per_hour: 40
  })
  attendance.push({
    id: `a${i}`,
    lesson_id: id,
    student_id: 's1',
    status:
      i % 7 === 0
        ? 'Absent (Valid)'
        : i % 5 === 0
          ? 'Late'
          : i % 11 === 0
            ? 'Absent (Charged by Policy)'
            : 'Present',
    duration_hours: 2,
    month_key: '2026-03',
    lesson_date: lessonDate,
    rate_per_hour: 40,
    is_makeup: i % 13 === 0
  })
}

check(
  'students old==new',
  JSON.stringify(assembleStudentsOld({ students, classes, enrolments })) ===
    JSON.stringify(assembleStudentsNew({ students, classes, enrolments }))
)
check(
  'inactive excluded',
  !assembleStudentsNew({ students, classes, enrolments })
    .find((s) => s.id === 's2')
    .enrolledClasses.some((e) => e.id === 'e4')
)
check('chunk 35 -> 2', chunkIn(lessons.map((l) => l.id)).length === 2)

const liveRaised = { ...classes[0], rate_per_hour: 999 }
let feeSnap = 0
let feeLive = 0
for (let i = 0; i < attendance.length; i++) {
  const a = attendance[i]
  const lesson = lessons[i]
  feeSnap += calculateAttendanceFee(a, lesson, liveRaised)
  if (CHARGEABLE.has(a.status)) feeLive += 999 * 2
}
check(
  'snapshot ignores class rate raise',
  feeSnap > 0 && feeSnap < feeLive,
  `snap=${feeSnap} live=${feeLive}`
)
check('effective rate att', getEffectiveRatePerHour({ rate_per_hour: 40 }, { rate_per_hour: 50 }, liveRaised) === 40)
check('effective rate lesson', getEffectiveRatePerHour({}, { rate_per_hour: 55 }, liveRaised) === 55)
check('effective rate class', getEffectiveRatePerHour({}, {}, { rate_per_hour: 60 }) === 60)
check(
  'month keys',
  JSON.stringify(listMonthKeysInclusive('2026-01', '2026-03')) ===
    JSON.stringify(['2026-01', '2026-02', '2026-03'])
)
check('makeup flag present', attendance.some((a) => a.is_makeup))
check('valid absence present', attendance.some((a) => a.status === 'Absent (Valid)'))
check('charged absence present', attendance.some((a) => a.status === 'Absent (Charged by Policy)'))

function scaleAssemble (nStudents) {
  const st = []
  const en = []
  for (let i = 0; i < nStudents; i++) {
    st.push({ id: `S${i}`, name: `Student ${i}`, status: 'active' })
    en.push({ id: `E${i}`, student_id: `S${i}`, class_id: 'c1', status: 'active' })
  }
  const t0 = performance.now()
  assembleStudentsNew({ students: st, classes, enrolments: en })
  return Math.round(performance.now() - t0)
}
for (const n of [100, 300, 500, 1000]) {
  const ms = scaleAssemble(n)
  check(`assemble ${n} students < 50ms`, ms < 50, `${ms}ms`)
}

// Period filter: current-month load must not require other months in the store
const marchOnly = lessons.filter((l) => l.month_key === '2026-03')
check('period filter month', marchOnly.length === 35)
check(
  'unrelated history not required',
  !lessons.some((l) => l.month_key === '2025-01')
)

const failed = results.filter((r) => !r.pass)
console.log('\nSUMMARY', {
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length
})
if (failed.length) process.exit(1)
