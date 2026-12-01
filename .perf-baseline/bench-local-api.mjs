/**
 * Local API timing (median of 3). Uses /api/auth/login then timed GETs.
 * Does NOT write to Firestore. Compares against remote baseline only with caveats.
 *
 * Usage: node bench-local-api.mjs
 * Env: ADMIN_EMAIL, ADMIN_PASSWORD (or defaults for local lab), API_BASE
 */
import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import path from 'path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_BASE = process.env.API_BASE || 'http://127.0.0.1:4000'
const EMAIL = process.env.ADMIN_EMAIL || 'admin1@gmail.com'
const PASSWORD = process.env.ADMIN_PASSWORD
if (!PASSWORD) {
  console.error('Set ADMIN_PASSWORD env var')
  process.exit(1)
}

function median (arr) {
  const a = [...arr].sort((x, y) => x - y)
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2)
}

async function login () {
  const r = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  })
  const data = await r.json()
  if (!r.ok || !data.token) throw new Error(data.error || `login ${r.status}`)
  return data.token
}

async function timedGet (token, pathName) {
  const t0 = performance.now()
  const r = await fetch(`${API_BASE}${pathName}`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  const text = await r.text()
  const ms = Math.round(performance.now() - t0)
  let json = null
  try {
    json = JSON.parse(text)
  } catch (_) {}
  if (!r.ok) throw new Error(`${pathName} ${r.status}: ${text.slice(0, 200)}`)
  return { ms, bytes: text.length, json }
}

async function medianOf3 (token, pathName) {
  const runs = []
  let sample = null
  for (let i = 0; i < 3; i++) {
    const r = await timedGet(token, pathName)
    runs.push(r.ms)
    sample = r
  }
  return {
    path: pathName,
    runs,
    medianMs: median(runs),
    bytes: sample?.bytes ?? 0,
    count: Array.isArray(sample?.json) ? sample.json.length : null
  }
}

async function main () {
  console.log(`API_BASE=${API_BASE}`)
  const token = await login()
  console.log('login ok')

  // Warm-up
  await timedGet(token, '/api/teachers')

  const students = await medianOf3(token, '/api/students')
  console.log('students', students)

  const classes = await medianOf3(token, '/api/classes')
  console.log('classes', classes)

  const teachers = await medianOf3(token, '/api/teachers')
  console.log('teachers', teachers)

  const dashboard = await medianOf3(token, '/api/dashboard')
  console.log('dashboard', dashboard)

  // Pick a class id for lessons timing
  const classesOnce = await timedGet(token, '/api/classes')
  const classId = classesOnce.json?.[0]?.id
  let lessons = null
  let classDetail = null
  if (classId) {
    classDetail = await medianOf3(token, `/api/classes/${classId}`)
    console.log('class detail', classDetail)
    lessons = await medianOf3(token, `/api/classes/${classId}/lessons`)
    console.log('class lessons', lessons)
  }

  // Shape check: students response fields
  const one = (await timedGet(token, '/api/students')).json?.[0]
  const shapeOk = one &&
    Array.isArray(one.enrolledClasses) &&
    'totalRatePerLesson' in one &&
    'monthlyFee' in one

  const out = {
    meta: {
      apiBase: API_BASE,
      measuredAt: new Date().toISOString(),
      environment: 'local Express + production Firestore',
      note:
        'Local backend timing is NOT directly comparable to remote Vercel baseline latency. Use for before/after on the same host.'
    },
    endpoints: { students, classes, teachers, dashboard, classDetail, lessons },
    responseShapeCheck: { studentsFirstHasEnrolledClasses: shapeOk }
  }

  const outPath = path.join(__dirname, 'post-opt-local-api.json')
  writeFileSync(outPath, JSON.stringify(out, null, 2))
  console.log('wrote', outPath)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
