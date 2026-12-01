/**
 * Session-level admin cache: dependency-aware entity loads + period-scoped
 * lessons/attendance (no full-history download by default).
 */
import { ref } from 'vue'
import { api } from '../api'
import { db, auth } from '../firebase'
import { collection, getDocs, query, where } from 'firebase/firestore'

const TTL_MS = 5 * 60 * 1000
const FIRESTORE_IN_LIMIT = 30

/** @typedef {'students'|'classes'|'teachers'|'pendingStudents'} AdminEntityKey */

export const students = ref([])
export const classes = ref([])
export const teachers = ref([])
/** Merged lessons for periods explicitly loaded this session. */
export const lessons = ref([])
/** Merged attendance for periods / lesson sets explicitly loaded this session. */
export const attendance = ref([])
export const pendingStudents = ref([])

export const isLoaded = ref(false)
export const isLoading = ref(false)
export const lastLoadedAt = ref(null)
/** True while a period lessons/attendance fetch is in flight. */
export const periodLoading = ref(false)

const loadedKeys = ref(/** @type {Set<AdminEntityKey>} */ (new Set()))
/** @type {Map<string, Promise<void>>} */
const inflightByKey = new Map()
/** @type {Map<string, Promise<void>>} */
const inflightPeriods = new Map()

const loadedLessonMonths = ref(/** @type {Set<string>} */ (new Set()))
const loadedAttendanceMonths = ref(/** @type {Set<string>} */ (new Set()))

let backgroundRefreshInFlight = null

const ENTITY_KEYS = /** @type {AdminEntityKey[]} */ ([
  'students',
  'classes',
  'teachers',
  'pendingStudents'
])

function sortStudents (list) {
  return [...(list || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
}

function sortTeachers (list) {
  return [...(list || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
}

function mergeById (existing, incoming) {
  const map = new Map((existing || []).map((row) => [row.id, row]))
  for (const row of incoming || []) {
    if (row?.id) map.set(row.id, row)
  }
  return [...map.values()]
}

function lastDayOfMonth (monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

function monthBounds (monthKey) {
  const last = lastDayOfMonth(monthKey)
  return {
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(last).padStart(2, '0')}`
  }
}

export function listMonthKeysInclusive (fromMonthKey, toMonthKey) {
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

export function currentMonthKey (now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** Trailing N calendar months including current (for dashboard charts). */
export function trailingMonthKeys (count = 12, now = new Date()) {
  const keys = []
  let y = now.getFullYear()
  let m = now.getMonth() + 1
  for (let i = 0; i < count; i++) {
    keys.push(`${y}-${String(m).padStart(2, '0')}`)
    m -= 1
    if (m < 1) {
      m = 12
      y -= 1
    }
  }
  return keys.reverse()
}

async function fetchStudents () {
  const list = await api.get('/api/students')
  students.value = sortStudents(list)
}

async function fetchClasses () {
  const list = await api.get('/api/classes')
  classes.value = list || []
}

async function fetchTeachers () {
  const list = await api.get('/api/teachers')
  teachers.value = sortTeachers(list)
}

function toSubmittedDate (value) {
  if (!value) return null
  if (value?.toDate) return value.toDate()
  if (typeof value === 'number') return new Date(value)
  if (typeof value === 'string') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (value?.seconds != null) return new Date(value.seconds * 1000)
  return null
}

async function fetchPendingStudents () {
  await auth.authStateReady?.()
  if (!auth.currentUser) {
    pendingStudents.value = []
    return
  }
  const q = query(
    collection(db, 'pendingStudents'),
    where('status', '==', 'pending')
  )
  const snap = await getDocs(q)
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
  docs.sort(
    (a, b) =>
      (toSubmittedDate(b.submittedAt)?.getTime() ?? 0) -
      (toSubmittedDate(a.submittedAt)?.getTime() ?? 0)
  )
  pendingStudents.value = docs.map((p) => ({ ...p, officialSchool: p.officialSchool || '' }))
}

const FETCHERS = {
  students: fetchStudents,
  classes: fetchClasses,
  teachers: fetchTeachers,
  pendingStudents: fetchPendingStudents
}

async function ensureKeys (keys, { force = false } = {}) {
  await auth.authStateReady?.()
  if (!auth.currentUser) {
    clearAdminData()
    return
  }

  const needed = [...new Set(keys.filter((k) => ENTITY_KEYS.includes(k)))]
  const toFetch = force
    ? needed
    : needed.filter((k) => !loadedKeys.value.has(k))

  if (toFetch.length === 0) return

  isLoading.value = true
  try {
    await Promise.all(
      toFetch.map(async (key) => {
        if (!force && inflightByKey.has(key)) {
          await inflightByKey.get(key)
          return
        }
        if (force && inflightByKey.has(key)) {
          try {
            await inflightByKey.get(key)
          } catch (_) { /* continue */ }
        }
        const p = (async () => {
          await FETCHERS[key]()
          loadedKeys.value = new Set([...loadedKeys.value, key])
        })()
        inflightByKey.set(key, p)
        try {
          await p
        } finally {
          if (inflightByKey.get(key) === p) inflightByKey.delete(key)
        }
      })
    )
    isLoaded.value = loadedKeys.value.size > 0
    lastLoadedAt.value = new Date()
  } catch (e) {
    console.error('[useAdminData] ensureKeys failed', e)
    throw e
  } finally {
    if (inflightByKey.size === 0) isLoading.value = false
  }
}

function scheduleStaleRefresh (keys) {
  if (!lastLoadedAt.value) return
  if (Date.now() - lastLoadedAt.value.getTime() < TTL_MS) return
  if (backgroundRefreshInFlight) return
  const refreshKeys = keys?.length ? keys : [...loadedKeys.value]
  if (!refreshKeys.length) return
  backgroundRefreshInFlight = (async () => {
    try {
      await ensureKeys(refreshKeys, { force: true })
    } finally {
      backgroundRefreshInFlight = null
    }
  })()
}

/**
 * @param {{ force?: boolean, needs?: AdminEntityKey[] }=} opts
 */
export async function loadAdminData ({ force = false, needs } = {}) {
  const keys = needs?.length ? needs : ENTITY_KEYS
  const missing = keys.filter((k) => !loadedKeys.value.has(k))
  if (!force && missing.length === 0) {
    scheduleStaleRefresh(keys)
    return
  }
  return ensureKeys(keys, { force })
}

export async function refreshAll ({ background = false } = {}) {
  const keys = [...loadedKeys.value].length ? [...loadedKeys.value] : ENTITY_KEYS
  return ensureKeys(keys, { force: true })
}

export async function refreshStudents () {
  await auth.authStateReady?.()
  if (!auth.currentUser) return
  try {
    await ensureKeys(['students'], { force: true })
  } catch (e) {
    console.error('[useAdminData] refreshStudents', e)
  }
}

export async function refreshClasses () {
  await auth.authStateReady?.()
  if (!auth.currentUser) return
  try {
    await ensureKeys(['classes'], { force: true })
  } catch (e) {
    console.error('[useAdminData] refreshClasses', e)
  }
}

export async function refreshTeachers () {
  await auth.authStateReady?.()
  if (!auth.currentUser) return
  try {
    await ensureKeys(['teachers'], { force: true })
  } catch (e) {
    console.error('[useAdminData] refreshTeachers', e)
  }
}

export async function refreshPendingStudents () {
  await auth.authStateReady?.()
  if (!auth.currentUser) return
  try {
    await ensureKeys(['pendingStudents'], { force: true })
  } catch (e) {
    console.error('[useAdminData] refreshPendingStudents', e)
  }
}

async function queryLessonsForMonth (monthKey) {
  const { start, end } = monthBounds(monthKey)
  const [byMk, byDate] = await Promise.all([
    getDocs(query(collection(db, 'lessons'), where('month_key', '==', monthKey))),
    getDocs(
      query(
        collection(db, 'lessons'),
        where('lesson_date', '>=', start),
        where('lesson_date', '<=', end)
      )
    )
  ])
  const map = new Map()
  for (const d of [...byMk.docs, ...byDate.docs]) {
    map.set(d.id, { id: d.id, ...d.data() })
  }
  return [...map.values()]
}

async function queryAttendanceForMonth (monthKey, lessonIds) {
  const { start, end } = monthBounds(monthKey)
  const [byMk, byDate] = await Promise.all([
    getDocs(query(collection(db, 'attendance'), where('month_key', '==', monthKey))),
    getDocs(
      query(
        collection(db, 'attendance'),
        where('lesson_date', '>=', start),
        where('lesson_date', '<=', end)
      )
    )
  ])
  const map = new Map()
  for (const d of [...byMk.docs, ...byDate.docs]) {
    map.set(d.id, { id: d.id, ...d.data() })
  }

  // Lessons that predate denormalised attendance.lesson_date / month_key.
  const coveredLessonIds = new Set(
    [...map.values()].map((a) => a.lesson_id || a.lessonId).filter(Boolean)
  )
  const missing = (lessonIds || []).filter((id) => id && !coveredLessonIds.has(id))
  for (let i = 0; i < missing.length; i += FIRESTORE_IN_LIMIT) {
    const chunk = missing.slice(i, i + FIRESTORE_IN_LIMIT)
    if (!chunk.length) continue
    const [snake, camel] = await Promise.all([
      getDocs(query(collection(db, 'attendance'), where('lesson_id', 'in', chunk))),
      getDocs(query(collection(db, 'attendance'), where('lessonId', 'in', chunk)))
    ])
    for (const d of [...snake.docs, ...camel.docs]) {
      map.set(d.id, { id: d.id, ...d.data() })
    }
  }
  return [...map.values()]
}

/**
 * Load lessons + attendance for the given YYYY-MM keys (deduped, cached).
 * Merges into `lessons` / `attendance` refs without wiping other periods.
 * @param {string[]} monthKeys
 * @param {{ force?: boolean }=} opts
 */
export async function loadLessonsAttendanceForMonths (monthKeys, { force = false } = {}) {
  await auth.authStateReady?.()
  if (!auth.currentUser) {
    lessons.value = []
    attendance.value = []
    return
  }
  const keys = [...new Set((monthKeys || []).filter((k) => /^\d{4}-\d{2}$/.test(k)))]
  if (!keys.length) return

  const cacheKey = `months:${keys.slice().sort().join(',')}:force=${force}`
  if (!force && inflightPeriods.has(cacheKey)) {
    return inflightPeriods.get(cacheKey)
  }

  const toLoad = force
    ? keys
    : keys.filter(
        (k) =>
          !loadedLessonMonths.value.has(k) || !loadedAttendanceMonths.value.has(k)
      )

  if (!toLoad.length) return

  periodLoading.value = true
  const p = (async () => {
    try {
      for (const mk of toLoad) {
        const monthLessons = await queryLessonsForMonth(mk)
        lessons.value = mergeById(lessons.value, monthLessons)
        loadedLessonMonths.value = new Set([...loadedLessonMonths.value, mk])

        const monthAtt = await queryAttendanceForMonth(
          mk,
          monthLessons.map((l) => l.id)
        )
        attendance.value = mergeById(attendance.value, monthAtt)
        loadedAttendanceMonths.value = new Set([
          ...loadedAttendanceMonths.value,
          mk
        ])
      }
      lastLoadedAt.value = new Date()
    } catch (e) {
      console.error('[useAdminData] loadLessonsAttendanceForMonths', e)
      throw e
    } finally {
      periodLoading.value = false
      inflightPeriods.delete(cacheKey)
    }
  })()
  inflightPeriods.set(cacheKey, p)
  return p
}

/**
 * Invalidate period caches after lesson/attendance mutations.
 * @param {string[]} [monthKeys]
 */
export async function refreshLessonsAttendancePeriods (monthKeys) {
  const keys =
    monthKeys?.length > 0
      ? monthKeys
      : [...loadedLessonMonths.value]
  if (!keys.length) {
    lessons.value = []
    attendance.value = []
    return
  }
  for (const k of keys) {
    loadedLessonMonths.value.delete(k)
    loadedAttendanceMonths.value.delete(k)
  }
  loadedLessonMonths.value = new Set(loadedLessonMonths.value)
  loadedAttendanceMonths.value = new Set(loadedAttendanceMonths.value)
  // Drop rows for those months from merged stores, then reload.
  const drop = new Set(keys)
  lessons.value = lessons.value.filter((l) => {
    const mk = l.month_key || l.monthKey || String(l.lesson_date || l.lessonDate || '').slice(0, 7)
    return !drop.has(mk)
  })
  attendance.value = attendance.value.filter((a) => {
    const mk = a.month_key || a.monthKey || String(a.lesson_date || a.lessonDate || '').slice(0, 7)
    return !drop.has(mk)
  })
  await loadLessonsAttendanceForMonths(keys, { force: true })
}

/** @deprecated Prefer refreshLessonsAttendancePeriods — kept for call-site compatibility. */
export async function refreshLessons () {
  await refreshLessonsAttendancePeriods()
}

/** @deprecated Prefer refreshLessonsAttendancePeriods */
export async function refreshAttendance () {
  await refreshLessonsAttendancePeriods()
}

export function hasLoadedKeys (keys) {
  return keys.every((k) => loadedKeys.value.has(k))
}

export function hasLoadedLessonMonths (monthKeys) {
  return (monthKeys || []).every((k) => loadedLessonMonths.value.has(k))
}

export function clearAdminData () {
  students.value = []
  classes.value = []
  teachers.value = []
  lessons.value = []
  attendance.value = []
  pendingStudents.value = []
  isLoaded.value = false
  isLoading.value = false
  periodLoading.value = false
  lastLoadedAt.value = null
  loadedKeys.value = new Set()
  loadedLessonMonths.value = new Set()
  loadedAttendanceMonths.value = new Set()
  inflightByKey.clear()
  inflightPeriods.clear()
  backgroundRefreshInFlight = null
}

export function useAdminData () {
  return {
    students,
    classes,
    teachers,
    lessons,
    attendance,
    pendingStudents,
    isLoaded,
    isLoading,
    periodLoading,
    lastLoadedAt,
    loadAdminData,
    loadLessonsAttendanceForMonths,
    refreshLessonsAttendancePeriods,
    refreshAll,
    refreshStudents,
    refreshClasses,
    refreshTeachers,
    refreshLessons,
    refreshAttendance,
    refreshPendingStudents,
    hasLoadedKeys,
    hasLoadedLessonMonths,
    trailingMonthKeys,
    currentMonthKey,
    listMonthKeysInclusive,
    clearAdminData
  }
}
