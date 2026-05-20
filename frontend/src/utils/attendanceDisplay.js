/**
 * Display name for an attendance row (Firestore doc or in-memory edit row).
 *
 * Fallback order:
 * 1. attendance.studentName / student_name
 * 2. attendance.name
 * 3. attendance.displayName
 * 4. fullStudentById[studentId]?.name
 * 5. fullStudentById[studentId]?.studentName
 * 6. (optional) allStudentsList find — same as 4–5 if full map not provided
 * 7. enrolledStudentById[studentId]?.name
 * 8. enrolledStudentById[studentId]?.studentName
 * 9. "Unknown" (+ optional console.warn for lesson modals)
 *
 * Backward compat: `studentById` is treated as `fullStudentById`.
 *
 * @param {object} att
 * @param {{
 *   fullStudentById?: Record<string, { name?: string, studentName?: string }>,
 *   studentById?: Record<string, { name?: string, studentName?: string }>,
 *   enrolledStudentById?: Record<string, { name?: string, studentName?: string }>,
 *   allStudentsList?: Array<{ id?: string, name?: string, studentName?: string }>,
 *   warnOnUnknown?: boolean
 * }} [opts]
 */
export function resolveAttendanceStudentName (att, opts = {}) {
  const pick = (v) => {
    if (v == null) return ''
    const s = String(v).trim()
    return s || ''
  }

  const id = att?.student_id ?? att?.studentId ?? ''

  const fromAtt = pick(
    att?.studentName ?? att?.student_name ?? att?.name ?? att?.displayName
  )
  if (fromAtt) return fromAtt

  const {
    fullStudentById: fullOpt,
    studentById: legacyFull,
    enrolledStudentById,
    allStudentsList,
    warnOnUnknown = false
  } = opts

  const fullMap = fullOpt || legacyFull

  if (id && fullMap?.[id]) {
    const st = fullMap[id]
    const fromFull = pick(st.name ?? st.studentName)
    if (fromFull) return fromFull
  }

  if (id && Array.isArray(allStudentsList)) {
    const found = allStudentsList.find((s) => s && s.id === id)
    if (found) {
      const fromList = pick(found.name ?? found.studentName)
      if (fromList) return fromList
    }
  }

  if (id && enrolledStudentById?.[id]) {
    const en = enrolledStudentById[id]
    const fromEnr = pick(en.name ?? en.studentName)
    if (fromEnr) return fromEnr
  }

  if (warnOnUnknown) {
    console.warn('[lesson modal] Unknown student name', att)
  }
  return 'Unknown'
}

/**
 * student id → { name, studentName } for students with an active enrolment in `classId`.
 * Uses `enrolledClasses[].classId` / `class_id` from GET /api/students; falls back to
 * `className` match when an entry has no class id (legacy).
 *
 * @param {string} classId
 * @param {string} [className]
 * @param {Array<{ id: string, name?: string, enrolledClasses?: object[] }>} studentList
 */
export function buildEnrolledStudentByIdForClass (classId, className, studentList) {
  const map = {}
  if (!Array.isArray(studentList)) return map
  for (const s of studentList) {
    if (!s?.id) continue
    for (const ec of s.enrolledClasses || []) {
      const cid = ec.classId ?? ec.class_id
      const matchById = Boolean(classId && cid === classId)
      const matchByName =
        Boolean(className && ec.className === className) &&
        !cid
      if (matchById || matchByName) {
        map[s.id] = { name: s.name, studentName: s.name }
        break
      }
    }
  }
  return map
}
