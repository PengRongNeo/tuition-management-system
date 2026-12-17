import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import path from 'path'
import { readdirSync, readFileSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'
import admin from 'firebase-admin'
import {
  runTelegramLessonReminders,
  processTelegramWebhook
} from './telegramLessonReminders.js'
import {
  ANNOUNCEMENT_LOG_COLLECTION,
  ANNOUNCEMENT_SETTINGS_COLLECTION,
  ANNOUNCEMENT_SETTINGS_DOC,
  defaultAutomationSettings,
  getAnnouncementBotCredentials,
  loadAutomationSettings,
  previewPreLessonAnnouncement,
  regenerateAndResendLog,
  resolveClassAutomationEnabled,
  MESSAGE_TYPE_POST,
  runPreLessonAnnouncementTick,
  sendTestAnnouncementNotification,
  enqueuePostLessonAnnouncement
} from './telegramLessonAnnouncements.js'
import {
  getDateYmdInTZ
} from './telegramLessonReminders.js'
import {
  SCHEDULE_SETTINGS_COLLECTION,
  SCHEDULE_SETTINGS_DOC,
  loadScheduleSettings,
  normalizeBreakEntry,
  normalizeRescheduleEntry,
  listAffectedSessions,
  findRescheduleForOriginal,
  collectBreakYmds
} from './scheduleBreaks.js'
import {
  STUDENT_RESULTS_COLLECTION,
  normalizeResultPayload
} from './studentResults.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Resolve service account path: env var, or fallback to node_modules (e.g. serviceAccountKey.json or *firebase*adminsdk*.json)
function getServiceAccountPath() {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return path.isAbsolute(process.env.GOOGLE_APPLICATION_CREDENTIALS)
      ? process.env.GOOGLE_APPLICATION_CREDENTIALS
      : path.resolve(__dirname, process.env.GOOGLE_APPLICATION_CREDENTIALS)
  }
  const nodeModules = path.join(__dirname, 'node_modules')
  const tryFile = (name) => path.join(nodeModules, name)
  if (existsSync(tryFile('serviceAccountKey.json'))) return tryFile('serviceAccountKey.json')
  try {
    const files = readdirSync(nodeModules)
    const keyFile = files.find((f) => f.endsWith('.json') && f.toLowerCase().includes('firebase') && f.toLowerCase().includes('adminsdk'))
    if (keyFile) return path.join(nodeModules, keyFile)
  } catch (_) {}
  return null
}

/** Lazily initialize Firebase so importing this module never calls process.exit (Vercel cold start). */
let db = null
let auth = null

function initializeFirebaseAdmin () {
  if (db && auth) return
  if (admin.apps.length > 0) {
    db = admin.firestore()
    auth = admin.auth()
    return
  }
  let initialized = false
  const credPath = getServiceAccountPath()
  if (credPath && existsSync(credPath)) {
    try {
      const key = JSON.parse(readFileSync(credPath, 'utf8'))
      admin.initializeApp({ credential: admin.credential.cert(key) })
      initialized = true
    } catch (e) {
      console.warn('Could not load credentials file, trying env vars:', e.message)
    }
  }
  if (!initialized && process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
      })
    })
    initialized = true
  }
  if (!initialized) {
    throw new Error(
      'Missing Firebase Admin config. Set GOOGLE_APPLICATION_CREDENTIALS (with file present), or set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY'
    )
  }
  db = admin.firestore()
  auth = admin.auth()
}

function shouldSkipFirebaseMiddleware (req) {
  const raw = req.originalUrl || req.url || req.path || ''
  const p = String(raw).split('?')[0] || ''
  if (p === '/' || p === '/api/health') return true
  if (req.method === 'GET' && (p === '/api/public/telegram/webhook' || p === '/api/public/telegram/webhook/')) {
    return true
  }
  return false
}

const app = express()
const PORT = process.env.PORT || 4000

/** Env presence only (no values). */
function logTelegramWebhookEnvPresence () {
  console.log('[telegram webhook] env presence:', {
    TELEGRAM_BOT_TOKEN: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    TELEGRAM_WEBHOOK_SECRET: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET),
    FIREBASE_PROJECT_ID: Boolean(process.env.FIREBASE_PROJECT_ID),
    FIREBASE_CLIENT_EMAIL: Boolean(process.env.FIREBASE_CLIENT_EMAIL),
    FIREBASE_PRIVATE_KEY: Boolean(process.env.FIREBASE_PRIVATE_KEY)
  })
}

/**
 * Vercel rewrites all routes to `api/index.js`, but the Node `req.url` can be
 * `/api` or `/` instead of `/api/public/...`, so Express would miss routes and
 * return 404. Restore the client path from Vercel / proxy headers when needed.
 */
function restoreVercelRequestPath (req) {
  if (!process.env.VERCEL) return
  const pathOnly = (req.url || '/').split('?')[0]
  if (pathOnly.startsWith('/api/') && pathOnly.length > '/api/'.length) return

  const candidates = [
    req.headers['x-vercel-original-path'],
    req.headers['x-vercel-http-queue-path'],
    req.headers['x-invoke-path'],
    req.headers['x-matched-path'],
    req.headers['x-forwarded-uri'],
    req.headers['x-original-url']
  ]
  for (let c of candidates) {
    if (Array.isArray(c)) c = c[0]
    if (typeof c !== 'string') continue
    if (/^https?:\/\//i.test(c)) {
      try {
        const u = new URL(c)
        c = u.pathname + u.search
      } catch {
        continue
      }
    }
    if (!c.startsWith('/api')) continue
    const q = (req.url || '').includes('?') ? '?' + req.url.split('?').slice(1).join('?') : ''
    req.url = c.split('?')[0] + q
    if (req.originalUrl !== undefined) req.originalUrl = req.url
    return
  }
}
app.use((req, res, next) => {
  restoreVercelRequestPath(req)
  next()
})

// FRONTEND_ORIGIN accepts a comma-separated list of allowed origins so the
// same backend can serve local dev + a Vercel preview + production from one
// deployment. Use "*" to allow any origin (not recommended in prod).
//
// Local dev origins are ALWAYS allowed so forgetting to set FRONTEND_ORIGIN
// doesn't break `vite dev` or the Vue 3000 port — this is also why the
// deployed backend can safely ship without its own env override during
// first-time bring-up.
const DEFAULT_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]
const extraOrigins = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const allowedOrigins = Array.from(new Set([...DEFAULT_LOCAL_ORIGINS, ...extraOrigins]))
const allowAnyOrigin = extraOrigins.includes('*')

console.log('[cors] allowed origins:', allowAnyOrigin ? '*' : allowedOrigins)

const corsOptions = {
  origin(origin, cb) {
    // Allow non-browser clients (curl, Vercel probes) which send no Origin.
    if (!origin) return cb(null, true)
    if (allowAnyOrigin) return cb(null, true)
    if (allowedOrigins.includes(origin)) return cb(null, true)
    console.warn(`[cors] rejected origin: ${origin}`)
    return cb(new Error(`Not allowed by CORS: ${origin}`), false)
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Form-Secret',
    'X-Telegram-Bot-Api-Secret-Token',
    'X-Cron-Secret'
  ]
}

app.use(cors(corsOptions))
// Explicit preflight handler — some runtimes (incl. Vercel's serverless
// functions) don't always run the short-circuit in `cors()` for OPTIONS.
app.options('*', cors(corsOptions))

app.use(express.json())

// Lazily initialize Firebase before any route that needs Firestore/Auth (not /, /api/health, or GET telegram probe).
app.use((req, res, next) => {
  if (shouldSkipFirebaseMiddleware(req)) return next()
  try {
    initializeFirebaseAdmin()
    next()
  } catch (e) {
    console.error('[firebase] initializeFirebaseAdmin failed:', e?.stack || e)
    return res.status(503).json({
      ok: false,
      error: e?.message || String(e)
    })
  }
})

// Simple health endpoint handy for Vercel / uptime checks.
app.get('/', (_req, res) => res.json({ ok: true, service: 'tuition-management-backend' }))
app.get('/api/health', (_req, res) =>
  res.json({
    ok: true,
    // Bump when adding public / admin routes; helps verify a stale Vercel deploy
    // (e.g. 404 "Cannot POST /api/public/lesson-missed" means old build).
    build: { publicLessonMissed: true, telegramLessonReminders: true }
  })
)

// Telegram webhook (GET = health for browser; POST = Bot API updates)
app
  .route('/api/public/telegram/webhook')
  .get((_req, res) => {
    res.json({ ok: true, route: 'telegram webhook alive' })
  })
  .post(async (req, res) => {
    try {
      console.log('[telegram webhook] hit')
      logTelegramWebhookEnvPresence()

      const secret = process.env.TELEGRAM_WEBHOOK_SECRET
      if (secret) {
        const hdr = req.headers['x-telegram-bot-api-secret-token']
        const headerPresent = Boolean(hdr)
        const match = hdr === secret
        console.log('[telegram webhook] secret check:', {
          TELEGRAM_WEBHOOK_SECRET_configured: true,
          X_Telegram_Bot_Api_Secret_Token_header_present: headerPresent,
          secret_matches_header: match
        })
        if (!match) {
          return res.status(200).json({
            ok: false,
            error:
              'Webhook secret mismatch. Set TELEGRAM_WEBHOOK_SECRET to the same value as Telegram setWebhook secret_token, and ensure the header X-Telegram-Bot-Api-Secret-Token is sent.'
          })
        }
      } else {
        console.log('[telegram webhook] secret check: skipped (TELEGRAM_WEBHOOK_SECRET not set in env)')
      }

      const token = process.env.TELEGRAM_BOT_TOKEN
      if (!token) {
        console.warn('[telegram webhook] TELEGRAM_BOT_TOKEN missing in env')
        return res.status(200).json({
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN not configured on server'
        })
      }

      try {
        console.log('[telegram webhook] update body (after auth):', JSON.stringify(req.body))
      } catch (stringifyErr) {
        console.log('[telegram webhook] update body: could not stringify:', stringifyErr?.message)
      }

      console.log('[telegram webhook] processTelegramWebhook start')
      await processTelegramWebhook(req.body, { db, admin, token })
      console.log('[telegram webhook] processTelegramWebhook end')

      return res.json({ ok: true })
    } catch (err) {
      console.error('[telegram webhook] error stack:', err?.stack || err)
      return res.status(500).json({
        ok: false,
        error: err?.message || String(err)
      })
    }
  })

/**
 * Shared cron auth (existing CRON_SECRET). Used by the production ~5‑minute
 * trigger that already hits /api/cron/telegram-lesson-reminders.
 */
function assertCronAuthorized (req, res) {
  const cronSecret = process.env.CRON_SECRET
  const xCronRaw = req.headers['x-cron-secret']
  const xCronSec = Array.isArray(xCronRaw) ? xCronRaw[0] : xCronRaw
  const authHeader = req.headers.authorization || ''
  if (
    cronSecret &&
    authHeader !== `Bearer ${cronSecret}` &&
    xCronSec !== cronSecret
  ) {
    res.status(401).json({ error: 'Unauthorized' })
    return false
  }
  return true
}

/**
 * Production cron entrypoint.
 * Runs teacher submission reminders AND pre-lesson student announcements on the
 * same trigger. Each process is isolated: one failure does not skip the other.
 * Post-lesson announcements are NOT cron-driven — they fire after lesson submit.
 */
async function handleTelegramLessonRemindersCron (req, res) {
  if (!assertCronAuthorized(req, res)) return

  const dryRun =
    req.query?.dryRun === '1' ||
    req.query?.dry_run === '1' ||
    String(req.query?.dryRun || '').toLowerCase() === 'true'

  const teacherReminders = { ok: false, result: null, error: null }
  const preLessonAnnouncements = { ok: false, result: null, error: null }

  try {
    teacherReminders.result = await runTelegramLessonReminders({
      db,
      admin,
      log: console.log
    })
    teacherReminders.ok = true
  } catch (error) {
    teacherReminders.error = error?.message || 'Teacher reminder cron failed'
    console.error('[cron] teacher reminders failed:', error)
  }

  try {
    preLessonAnnouncements.result = await runPreLessonAnnouncementTick({
      db,
      admin,
      log: console.log,
      dryRunOverride: dryRun ? true : null
    })
    preLessonAnnouncements.ok = true
  } catch (error) {
    preLessonAnnouncements.error =
      error?.message || 'Pre-lesson announcement cron failed'
    console.error('[cron] pre-lesson announcements failed:', error)
  }

  const ok = teacherReminders.ok || preLessonAnnouncements.ok
  return res.status(ok ? 200 : 500).json({
    ok,
    source: 'cron',
    dryRun: Boolean(dryRun),
    teacherReminders,
    preLessonAnnouncements,
    // Backward-compatible field used by older cron monitors
    result: teacherReminders.result
  })
}

app.get(
  ['/api/cron/telegram-lesson-reminders', '/api/cron/telegram-lesson-reminders/'],
  handleTelegramLessonRemindersCron
)

// Optional alias — same auth + pre-lesson only. Prefer the combined entrypoint above
// so production keeps a single cron-job.org (or similar) schedule.
async function handleLessonAnnouncementsCron (req, res) {
  if (!assertCronAuthorized(req, res)) return
  try {
    const dryRun =
      req.query?.dryRun === '1' ||
      req.query?.dry_run === '1' ||
      String(req.query?.dryRun || '').toLowerCase() === 'true'
    const result = await runPreLessonAnnouncementTick({
      db,
      admin,
      log: console.log,
      dryRunOverride: dryRun ? true : null
    })
    res.json({
      ok: true,
      source: 'cron',
      dryRun: Boolean(dryRun || result.dryRun),
      ...result
    })
  } catch (error) {
    console.error('Lesson announcement cron failed:', error)
    res.status(500).json({
      error: error.message || 'Cron failed'
    })
  }
}

app.get(
  ['/api/cron/lesson-announcements', '/api/cron/lesson-announcements/'],
  handleLessonAnnouncementsCron
)

// Auth middleware: verify Firebase ID token
async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  const token = authHeader.slice(7)
  try {
    req.user = await auth.verifyIdToken(token)
    next()
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }
}

// --- Auth ---
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {}
  const apiKey = process.env.FIREBASE_WEB_API_KEY
  if (!apiKey || apiKey === 'your-web-api-key') {
    console.error('Login failed: FIREBASE_WEB_API_KEY is missing or still the placeholder. Set it in backend/.env')
    return res.status(500).json({ error: 'Server auth not configured. Set FIREBASE_WEB_API_KEY in backend/.env' })
  }
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' })
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true })
      }
    )
    const data = await r.json().catch(() => ({}))
    if (data.error) {
      const msg = data.error.message || 'Invalid credentials'
      return res.status(400).json({ error: msg })
    }
    if (!data.idToken) {
      console.error('Login: Firebase did not return idToken', data)
      return res.status(500).json({ error: 'Login failed: no token received' })
    }
    res.json({ token: data.idToken })
  } catch (e) {
    console.error('Login error:', e.message || e)
    res.status(500).json({ error: e.message || 'Login failed' })
  }
})

// --- Public: create pending student from Google Form (no auth; requires X-Form-Secret header) ---
// New submissions go into `pending_students` so admins can review and select the
// official school before the record is promoted into the main `students` collection.
app.post('/api/public/student-from-form', async (req, res) => {
  const secret = process.env.FORM_SUBMIT_SECRET
  if (!secret) {
    return res.status(503).json({ error: 'Form submission not configured. Set FORM_SUBMIT_SECRET in backend/.env' })
  }
  const provided = req.headers['x-form-secret'] || req.query.secret
  if (provided !== secret) {
    return res.status(401).json({ error: 'Invalid or missing form secret' })
  }
  try {
    const body = req.body || {}
    const rawSchool = (body.submitted_school ?? body.school ?? '').toString().trim()
    const requestedClasses = (
      body.requested_classes ?? body.classes ?? body.subjects ?? ''
    ).toString().trim()
    const ref = await db.collection('pending_students').add({
      name: (body.name || '').toString().trim(),
      submitted_school: rawSchool,
      official_school: '',
      level: (body.level || '').toString().trim(),
      parent_name: (body.parent_name || '').toString().trim(),
      parent_contact: (body.parent_contact || '').toString().trim(),
      parent_email: (body.parent_email || '').toString().trim(),
      requested_classes: requestedClasses,
      status: 'pending',
      submitted_at: admin.firestore.FieldValue.serverTimestamp()
    })
    res.status(201).json({ id: ref.id, ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Pending Students (admin review queue for Google Form submissions) ---
app.get('/api/pending-students', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection('pending_students').get()
    const list = snap.docs
      .map(d => {
        const data = d.data()
        return {
          id: d.id,
          ...data,
          submitted_at: data.submitted_at?.toMillis?.() ?? data.submitted_at ?? null,
          approved_at: data.approved_at?.toMillis?.() ?? data.approved_at ?? null
        }
      })
      .filter(p => (p.status ?? 'pending') === 'pending')
      .sort((a, b) => (b.submitted_at || 0) - (a.submitted_at || 0))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/pending-students/:id/approve', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    const ref = db.collection('pending_students').doc(id)
    const snap = await ref.get()
    if (!snap.exists) return res.status(404).json({ error: 'Pending student not found' })
    const pending = snap.data()
    const body = req.body || {}

    const officialSchool = (body.official_school ?? pending.official_school ?? '').toString().trim()
    if (!officialSchool) {
      return res.status(400).json({ error: 'Please select the official school before adding this student.' })
    }

    const name = (body.name ?? pending.name ?? '').toString().trim()
    const level = (body.level ?? pending.level ?? '').toString().trim()
    const parentName = (body.parent_name ?? pending.parent_name ?? '').toString().trim()
    const parentContact = (body.parent_contact ?? pending.parent_contact ?? '').toString().trim()
    const parentEmail = (body.parent_email ?? pending.parent_email ?? '').toString().trim()

    if (!name) return res.status(400).json({ error: 'Student name is required.' })
    if (!level) return res.status(400).json({ error: 'Level is required.' })
    if (!parentName) return res.status(400).json({ error: 'Parent name is required.' })
    if (!parentContact) return res.status(400).json({ error: 'Parent contact is required.' })

    const studentRef = await db.collection('students').add({
      name,
      school: officialSchool,
      level,
      parent_name: parentName,
      parent_contact: parentContact,
      parent_email: parentEmail,
      status: 'active',
      source: 'pending_form',
      pending_id: id,
      created_at: admin.firestore.FieldValue.serverTimestamp()
    })

    await ref.update({
      status: 'approved',
      official_school: officialSchool,
      approved_at: admin.firestore.FieldValue.serverTimestamp(),
      approved_student_id: studentRef.id
    })

    res.json({ ok: true, studentId: studentRef.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/pending-students/:id', requireAuth, async (req, res) => {
  try {
    await db.collection('pending_students').doc(req.params.id).delete()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Public: list teachers (for lesson submission dropdown, no auth) ---
app.get('/api/public/teachers', async (req, res) => {
  try {
    const snap = await db.collection('teachers').get()
    const list = snap.docs.map(d => ({ id: d.id, name: d.data().name })).filter(t => t.name)
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Public: get class + students for lesson submission (no auth) ---
app.get('/api/public/class/:id', async (req, res) => {
  try {
    const classDoc = await db.collection('classes').doc(req.params.id).get()
    if (!classDoc.exists) return res.status(404).json({ error: 'Class not found' })
    const classData = classDoc.data()
    let teacherName = null
    if (classData.main_teacher_id) {
      const t = await db.collection('teachers').doc(classData.main_teacher_id).get()
      if (t.exists) teacherName = t.data().name
    }
    const enrSnap = await db.collection('enrolments').where('class_id', '==', req.params.id).get()
    const students = []
    for (const e of enrSnap.docs) {
      const ed = e.data()
      const s = await db.collection('students').doc(ed.student_id).get()
      if (s.exists) students.push({ id: ed.student_id, name: s.data().name })
    }
    const defaultDurationHours = Number(classData.default_duration_hours) > 0
      ? Number(classData.default_duration_hours)
      : 2
    const ratePerHour = Number(
      classData.rate_per_hour ?? classData.rate_per_lesson ?? classData.monthly_fee
    ) || 0
    res.json({
      id: classDoc.id,
      ...classData,
      teacherName,
      students,
      defaultDurationHours,
      ratePerHour
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Public: lesson submission (no auth) ---
app.post('/api/public/lesson-submit', async (req, res) => {
  try {
    const {
      classId,
      lessonDate,
      teacherId,
      lessonTiming,
      lesson_timing,
      description,
      homework,
      materialsLink,
      attendance
    } = req.body || {}
    const timingTrimmed = (lessonTiming ?? lesson_timing ?? '').toString().trim()
    if (!classId || !lessonDate || !teacherId || !attendance || typeof attendance !== 'object') {
      return res.status(400).json({ error: 'classId, lessonDate, teacherId, and attendance required' })
    }
    if (!timingTrimmed) {
      return res.status(400).json({ error: 'lessonTiming is required' })
    }
    if (timingTrimmed.length > 120) {
      return res.status(400).json({ error: 'lessonTiming is too long' })
    }
    // Look up class so we can snapshot name + default duration on the lesson
    // and use its default duration as a fallback when a student row doesn't
    // specify one.
    let className = ''
    let classDefaultDuration = 2
    let classRatePerHour = 0
    let classIsAdhoc = false
    try {
      const classDoc = await db.collection('classes').doc(classId).get()
      if (classDoc.exists) {
        const cd = classDoc.data()
        className = cd.name || ''
        const dur = Number(cd.default_duration_hours)
        if (Number.isFinite(dur) && dur > 0) classDefaultDuration = dur
        classRatePerHour = resolveHourlyRate(cd)
        classIsAdhoc = isAdhocClassData(cd)
      }
    } catch (_) { /* non-fatal */ }

    // Makeup/adhoc already creates the lesson on schedule — do not double-book.
    if (classIsAdhoc) {
      const existing = await db
        .collection('lessons')
        .where('class_id', '==', classId)
        .where('lesson_date', '==', String(lessonDate).slice(0, 10))
        .limit(1)
        .get()
      if (!existing.empty) {
        return res.status(409).json({
          error: 'This makeup lesson is already recorded. Edit attendance from the class page instead of submitting again.',
          id: existing.docs[0].id
        })
      }
    }

    // Per-enrolment rates for adhoc/makeup classes (mixed levels).
    const enrolmentRateByStudent = {}
    if (classIsAdhoc) {
      try {
        const enrSnap = await db
          .collection('enrolments')
          .where('class_id', '==', classId)
          .get()
        for (const d of enrSnap.docs) {
          const ed = d.data() || {}
          const sid = ed.student_id || ed.studentId
          if (!sid) continue
          const r = Number(ed.rate_per_hour ?? ed.ratePerHour)
          if (Number.isFinite(r) && r >= 0) enrolmentRateByStudent[sid] = r
        }
      } catch (_) {
        /* fall back to class rate */
      }
    }

    const rateFields = rateSnapshotFields(classRatePerHour)
    const mkFields = monthKeyFields(lessonDate)

    const lessonRef = await db.collection('lessons').add({
      // Snake_case is the canonical shape; camelCase mirrors are written for
      // robustness so any reader using either convention can find the record.
      class_id: classId,
      classId,
      class_name: className,
      className,
      teacher_id: teacherId,
      teacherId,
      lesson_date: lessonDate,
      lessonDate,
      ...mkFields,
      ...rateFields,
      lesson_timing: timingTrimmed,
      lessonTiming: timingTrimmed,
      description: description || '',
      homework: homework || '',
      materials_link: materialsLink || '',
      materialsLink: materialsLink || '',
      duration_hours: classDefaultDuration,
      durationHours: classDefaultDuration,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    })
    const batch = db.batch()
    for (const [studentId, att] of Object.entries(attendance)) {
      if (!att?.status) continue
      const rawDur = Number(att.durationHours ?? att.duration_hours)
      const duration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : classDefaultDuration
      const isMakeup = Boolean(att.isMakeup ?? att.is_makeup)
      const studentRate =
        enrolmentRateByStudent[studentId] != null
          ? enrolmentRateByStudent[studentId]
          : classRatePerHour
      const studentRateFields = rateSnapshotFields(studentRate)
      const ref = db.collection('attendance').doc()
      batch.set(ref, {
        lesson_id: lessonRef.id,
        lessonId: lessonRef.id,
        class_id: classId,
        classId,
        student_id: studentId,
        studentId,
        lesson_date: lessonDate,
        lessonDate,
        ...mkFields,
        ...studentRateFields,
        status: att.status,
        remark: att.remark || '',
        duration_hours: duration,
        durationHours: duration,
        is_makeup: isMakeup,
        isMakeup,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      })
    }
    await batch.commit()

    // Post-lesson announcement (second bot). Never block or fail the submission.
    try {
      const classDocForAnnounce = await db.collection('classes').doc(classId).get()
      const classDataForAnnounce = classDocForAnnounce.exists
        ? classDocForAnnounce.data()
        : { name: className }
      const announceSettings = await loadAutomationSettings(db)
      if (
        resolveClassAutomationEnabled(
          classDataForAnnounce,
          announceSettings,
          MESSAGE_TYPE_POST
        )
      ) {
        enqueuePostLessonAnnouncement({
          db,
          admin,
          lessonId: lessonRef.id,
          lessonData: {
            class_id: classId,
            classId,
            class_name: className,
            className,
            lesson_date: lessonDate,
            lessonDate,
            description: description || '',
            homework: homework || '',
            lesson_timing: timingTrimmed,
            lessonTiming: timingTrimmed
          },
          classData: classDataForAnnounce,
          settings: announceSettings,
          delayMinutes: announceSettings.postLessonDelayMinutes
        })
      }
    } catch (announceErr) {
      console.error(
        '[lesson announcements] post-submit hook error:',
        announceErr?.message || announceErr
      )
    }

    res.json({ id: lessonRef.id })
  } catch (e) {
    res.status(500).json({ error: e.message || 'Submit failed' })
  }
})

async function buildMissedLessonAndAttendance (body) {
  const classId = (body.classId || body.class_id || '').toString().trim()
  const lessonDate = (body.lessonDate || body.lesson_date || '')
    .toString()
    .slice(0, 10)
  const remark = (body.remark || body.remarks || '').toString().trim()
  if (!classId || !lessonDate || lessonDate.length < 10) {
    return { error: 'classId and lessonDate (YYYY-MM-DD) are required' }
  }
  if (!remark) {
    return { error: 'Please enter a reason for the missed lesson.' }
  }
  const classDoc = await db.collection('classes').doc(classId).get()
  if (!classDoc.exists) return { error: 'Class not found' }
  const cd = classDoc.data()
  const className = cd.name || ''
  const classDefaultDuration = Number(cd.default_duration_hours) > 0
    ? Number(cd.default_duration_hours)
    : 2
  const classRatePerHour = resolveHourlyRate(cd)
  const rateFields = rateSnapshotFields(classRatePerHour)
  const mkFields = monthKeyFields(lessonDate)
  const st = (body.startTime ?? body.start_time ?? cd.start_time ?? '').toString()
  const en = (body.endTime ?? body.end_time ?? cd.end_time ?? '').toString()
  const teacherId = (
    body.teacherId ??
    body.teacher_id ??
    cd.main_teacher_id ??
    ''
  ).toString()

  const enrSnap = await db
    .collection('enrolments')
    .where('class_id', '==', classId)
    .get()
  const studentIds = enrSnap.docs
    .map((d) => d.data().student_id)
    .filter(Boolean)

  const timingMissed =
    st && en ? `${String(st).trim()}-${String(en).trim()}` : ''

  const lessonRef = await db.collection('lessons').add({
    class_id: classId,
    classId,
    class_name: className,
    className,
    teacher_id: teacherId,
    teacherId,
    lesson_date: lessonDate,
    lessonDate,
    ...mkFields,
    ...rateFields,
    ...(timingMissed
      ? { lesson_timing: timingMissed, lessonTiming: timingMissed }
      : {}),
    start_time: st,
    startTime: st,
    end_time: en,
    endTime: en,
    lesson_type: 'missed',
    lessonType: 'missed',
    status: 'missed',
    remark,
    remarks: remark,
    description: '',
    homework: '',
    materials_link: '',
    materialsLink: '',
    duration_hours: classDefaultDuration,
    durationHours: classDefaultDuration,
    created_at: admin.firestore.FieldValue.serverTimestamp(),
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  })

  if (studentIds.length === 0) {
    return { id: lessonRef.id }
  }
  const batch = db.batch()
  for (const studentId of studentIds) {
    const ref = db.collection('attendance').doc()
    batch.set(ref, {
      lesson_id: lessonRef.id,
      lessonId: lessonRef.id,
      class_id: classId,
      classId,
      student_id: studentId,
      studentId,
      lesson_date: lessonDate,
      lessonDate,
      ...mkFields,
      ...rateFields,
      status: 'Missed',
      remark: '',
      duration_hours: classDefaultDuration,
      durationHours: classDefaultDuration,
      fee_charged: 0,
      feeCharged: 0,
      is_makeup: false,
      isMakeup: false,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    })
  }
  await batch.commit()
  return { id: lessonRef.id }
}

// Public: mark lesson as missed (no auth) — same trust model as lesson-submit
app.post('/api/public/lesson-missed', async (req, res) => {
  try {
    const out = await buildMissedLessonAndAttendance(req.body || {})
    if (out.error) return res.status(400).json({ error: out.error })
    res.json({ id: out.id })
  } catch (e) {
    console.error('[POST /api/public/lesson-missed] failed:', e)
    res.status(500).json({ error: e?.message || String(e) || 'Failed to save missed lesson' })
  }
})

// Admin: mark lesson as missed (auth)
app.post('/api/lessons/missed', requireAuth, async (req, res) => {
  try {
    const out = await buildMissedLessonAndAttendance(req.body || {})
    if (out.error) return res.status(400).json({ error: out.error })
    res.json({ id: out.id })
  } catch (e) {
    console.error('[POST /api/lessons/missed] failed:', e)
    res.status(500).json({ error: e?.message || String(e) || 'Failed to save missed lesson' })
  }
})

// --- Public: minimal students list for makeup student search (no auth) ---
app.get('/api/public/students-minimal', async (req, res) => {
  try {
    const snap = await db.collection('students').get()
    // Include ALL students (active and inactive) so dropped / graduated /
    // stopped students remain selectable as makeup students for a lesson.
    // The `status` and legacy `active` fields are surfaced so the UI can
    // render a status badge and sort active students first.
    const list = snap.docs.map(d => {
      const data = d.data()
      return {
        id: d.id,
        name: data.name || '',
        school: data.school || '',
        level: data.level || '',
        parent_name: data.parent_name || '',
        parent_contact: data.parent_contact || '',
        status: data.status || '',
        active: typeof data.active === 'boolean' ? data.active : undefined
      }
    })
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Classes ---
app.get('/api/classes', requireAuth, async (req, res) => {
  try {
    const [snap, teachersSnap, enrSnap] = await Promise.all([
      db.collection('classes').get(),
      db.collection('teachers').get(),
      db.collection('enrolments').where('status', '==', 'active').get()
    ])
    const teachers = Object.fromEntries(teachersSnap.docs.map(d => [d.id, d.data().name]))
    const studentCountByClass = new Map()
    for (const e of enrSnap.docs) {
      const cid = e.data().class_id
      if (!cid) continue
      studentCountByClass.set(cid, (studentCountByClass.get(cid) || 0) + 1)
    }
    const list = []
    for (const d of snap.docs) {
      const data = d.data()
      list.push({
        id: d.id,
        ...data,
        teacherName: data.main_teacher_id ? teachers[data.main_teacher_id] : null,
        studentCount: studentCountByClass.get(d.id) || 0
      })
    }
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/classes/:id', requireAuth, async (req, res) => {
  try {
    const doc = await db.collection('classes').doc(req.params.id).get()
    if (!doc.exists) return res.status(404).json({ error: 'Not found' })
    const data = doc.data()
    const enrSnap = await db.collection('enrolments').where('class_id', '==', req.params.id).get()
    const studentIds = enrSnap.docs.map((e) => e.data().student_id).filter(Boolean)
    const teacherPromise = data.main_teacher_id
      ? db.collection('teachers').doc(data.main_teacher_id).get()
      : Promise.resolve(null)
    const [t, studentsById] = await Promise.all([
      teacherPromise,
      getDocsByIds('students', studentIds)
    ])
    const teacherName = t && t.exists ? t.data().name : null
    const students = []
    for (const e of enrSnap.docs) {
      const ed = e.data()
      const sd = studentsById[ed.student_id] || {}
      const hasStudent = Boolean(studentsById[ed.student_id])
      const rateOverride = Number(ed.rate_per_hour ?? ed.ratePerHour)
      students.push({
        id: e.id,
        student_id: ed.student_id,
        studentName: hasStudent ? sd.name : 'Unknown',
        level: sd.level || '',
        school: sd.school || '',
        parent_contact: sd.parent_contact || '',
        parent_name: sd.parent_name || '',
        student_status: sd.status,
        join_date: ed.join_date,
        status: ed.status,
        rate_per_hour: Number.isFinite(rateOverride) && rateOverride >= 0 ? rateOverride : null,
        ratePerHour: Number.isFinite(rateOverride) && rateOverride >= 0 ? rateOverride : null
      })
    }
    res.json({ id: doc.id, ...data, teacherName, students })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

function resolveClassType (body) {
  const raw = String(body?.class_type ?? body?.classType ?? 'regular')
    .trim()
    .toLowerCase()
  if (raw === 'adhoc' || raw === 'makeup') return 'adhoc'
  return 'regular'
}

function resolveSessionDate (body) {
  const ymd = String(body?.session_date ?? body?.sessionDate ?? '').trim().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : ''
}

function isAdhocClassData (data) {
  const t = String(data?.class_type || data?.classType || '').toLowerCase()
  return t === 'adhoc' || t === 'makeup'
}

function resolveHourlyRate(body) {
  // Accept new (rate_per_hour) and legacy (rate_per_lesson / monthly_fee) inputs.
  const rate =
    body?.rate_per_hour ??
    body?.ratePerHour ??
    body?.rate_per_lesson ??
    body?.ratePerLesson ??
    body?.monthly_fee ??
    body?.monthlyFee ??
    0
  const n = Number(rate)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

function resolveDefaultDurationHours(body) {
  const raw =
    body?.default_duration_hours ??
    body?.defaultDurationHours
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 2
}

/** YYYY-MM from a lesson date string (YYYY-MM-DD or longer). */
function monthKeyFromLessonDate (lessonDate) {
  const s = String(lessonDate || '').trim()
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7)
  return ''
}

/**
 * Snapshot fields written on new lessons / attendance so later class rate
 * edits do not rewrite historical bills. Dual snake/camel for compatibility.
 */
function rateSnapshotFields (ratePerHour) {
  const rate = Number(ratePerHour)
  const n = Number.isFinite(rate) && rate >= 0 ? rate : 0
  return { rate_per_hour: n, ratePerHour: n }
}

function monthKeyFields (lessonDate) {
  const mk = monthKeyFromLessonDate(lessonDate)
  return mk ? { month_key: mk, monthKey: mk } : {}
}

function resolveWhatsappGroupFields(body) {
  const name = String(
    body?.whatsapp_group_name ?? body?.whatsappGroupName ?? ''
  ).trim()
  const link = String(
    body?.whatsapp_group_invite_link ?? body?.whatsappGroupInviteLink ?? ''
  ).trim()
  return {
    whatsapp_group_name: name,
    whatsapp_group_invite_link: link
  }
}

/** Optional per-class automation overrides: true | false | null (inherit). */
function resolveAutomationOverrideFields(body) {
  const raw =
    body?.automation_overrides ?? body?.automationOverrides ?? null
  if (!raw || typeof raw !== 'object') {
    return {}
  }
  const normalize = (v) => {
    if (v === true || v === 'true' || v === 'on' || v === 'enabled') return true
    if (v === false || v === 'false' || v === 'off' || v === 'disabled') return false
    return null
  }
  const pre = normalize(
    raw.preLessonEnabled ?? raw.pre_lesson_enabled
  )
  const post = normalize(
    raw.postLessonEnabled ?? raw.post_lesson_enabled
  )
  return {
    automation_overrides: {
      preLessonEnabled: pre,
      postLessonEnabled: post
    }
  }
}

app.post('/api/classes', requireAuth, async (req, res) => {
  try {
    const { name, subject, level, stream, day_of_week, start_time, end_time, main_teacher_id, active } = req.body || {}
    const rateHour = resolveHourlyRate(req.body)
    const defaultDuration = resolveDefaultDurationHours(req.body)
    const whatsappGroup = resolveWhatsappGroupFields(req.body)
    const automationOverrides = resolveAutomationOverrideFields(req.body)
    const classType = resolveClassType(req.body)
    const sessionDate = resolveSessionDate(req.body)
    if (classType === 'adhoc' && !sessionDate) {
      return res.status(400).json({ error: 'session_date is required for adhoc classes' })
    }
    const ref = await db.collection('classes').add({
      name: name || '',
      subject: subject || '',
      level: level || (classType === 'adhoc' ? 'Mixed' : ''),
      stream: stream || '',
      day_of_week: classType === 'adhoc' ? '' : (day_of_week || ''),
      start_time: start_time || '',
      end_time: end_time || '',
      main_teacher_id: main_teacher_id || '',
      rate_per_hour: rateHour,
      default_duration_hours: defaultDuration,
      active: active !== false,
      class_type: classType,
      classType,
      session_date: sessionDate,
      sessionDate,
      ...whatsappGroup,
      ...automationOverrides,
      created_at: admin.firestore.FieldValue.serverTimestamp()
    })
    res.json({ id: ref.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/** Create an adhoc/makeup class with enrolments and per-student rates in one request. */
app.post('/api/classes/adhoc', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const sessionDate = resolveSessionDate(body)
    if (!sessionDate) {
      return res.status(400).json({ error: 'session_date (makeup date) is required' })
    }
    const startTime = String(body.start_time ?? body.startTime ?? '').trim()
    const endTime = String(body.end_time ?? body.endTime ?? '').trim()
    if (!startTime || !endTime) {
      return res.status(400).json({ error: 'start_time and end_time are required' })
    }
    if (startTime >= endTime) {
      return res.status(400).json({ error: 'end_time must be after start_time' })
    }
    const teacherId = String(body.main_teacher_id ?? body.mainTeacherId ?? '').trim()
    if (!teacherId) {
      return res.status(400).json({ error: 'main_teacher_id is required' })
    }
    const studentsIn = Array.isArray(body.students) ? body.students : []
    if (!studentsIn.length) {
      return res.status(400).json({ error: 'At least one student is required' })
    }

    const studentPayloads = []
    for (const row of studentsIn) {
      const studentId = String(row.student_id || row.studentId || row.id || '').trim()
      if (!studentId) continue
      const rate = Number(row.rate_per_hour ?? row.ratePerHour)
      if (!Number.isFinite(rate) || rate < 0) {
        return res.status(400).json({
          error: `rate_per_hour required for student ${studentId}`
        })
      }
      studentPayloads.push({ studentId, rate })
    }
    if (!studentPayloads.length) {
      return res.status(400).json({ error: 'At least one student is required' })
    }

    const names = []
    for (const sp of studentPayloads) {
      try {
        const s = await db.collection('students').doc(sp.studentId).get()
        if (s.exists) names.push(s.data()?.name || 'Student')
        else names.push('Student')
      } catch (_) {
        names.push('Student')
      }
    }

    let name = String(body.name || '').trim()
    if (!name) {
      if (names.length === 1) name = `Makeup lesson for ${names[0]}`
      else if (names.length === 2) {
        name = `Makeup lesson for ${names[0]} & ${names[1]}`
      } else {
        name = `Makeup lesson for ${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`
      }
    }

    const rates = studentPayloads.map((s) => s.rate)
    const classRate = Math.max(...rates)
    const defaultDuration = resolveDefaultDurationHours(body)
    const subject = String(body.subject || 'Makeup').trim() || 'Makeup'
    const timing = `${startTime}-${endTime}`

    // Lightweight class shell so schedule/enrolment APIs work; does not repeat weekly.
    const classRef = await db.collection('classes').add({
      name,
      subject,
      level: 'Mixed',
      stream: '',
      day_of_week: '',
      start_time: startTime,
      end_time: endTime,
      main_teacher_id: teacherId,
      rate_per_hour: classRate,
      default_duration_hours: defaultDuration,
      active: body.active !== false,
      class_type: 'adhoc',
      classType: 'adhoc',
      session_date: sessionDate,
      sessionDate,
      whatsapp_group_name: '',
      whatsapp_group_invite_link: '',
      automation_overrides: {
        preLessonEnabled: false,
        postLessonEnabled: false
      },
      created_at: admin.firestore.FieldValue.serverTimestamp()
    })

    const enrolmentIds = []
    for (const sp of studentPayloads) {
      const enrRef = await db.collection('enrolments').add({
        student_id: sp.studentId,
        studentId: sp.studentId,
        class_id: classRef.id,
        classId: classRef.id,
        join_date: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
        rate_per_hour: sp.rate,
        ratePerHour: sp.rate
      })
      enrolmentIds.push(enrRef.id)
    }

    // One-off lesson record: schedule presence + chargeable attendance (fees/revenue).
    const mkFields = monthKeyFields(sessionDate)
    const classRateFields = rateSnapshotFields(classRate)
    const lessonRef = await db.collection('lessons').add({
      class_id: classRef.id,
      classId: classRef.id,
      class_name: name,
      className: name,
      teacher_id: teacherId,
      teacherId,
      lesson_date: sessionDate,
      lessonDate: sessionDate,
      ...mkFields,
      ...classRateFields,
      lesson_timing: timing,
      lessonTiming: timing,
      start_time: startTime,
      startTime,
      end_time: endTime,
      endTime,
      lesson_type: 'adhoc',
      lessonType: 'adhoc',
      description: '',
      homework: '',
      materials_link: '',
      materialsLink: '',
      duration_hours: defaultDuration,
      durationHours: defaultDuration,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    })

    const attBatch = db.batch()
    for (const sp of studentPayloads) {
      const studentRateFields = rateSnapshotFields(sp.rate)
      const ref = db.collection('attendance').doc()
      attBatch.set(ref, {
        lesson_id: lessonRef.id,
        lessonId: lessonRef.id,
        class_id: classRef.id,
        classId: classRef.id,
        student_id: sp.studentId,
        studentId: sp.studentId,
        lesson_date: sessionDate,
        lessonDate: sessionDate,
        ...mkFields,
        ...studentRateFields,
        status: ATTENDANCE_PRESENT,
        remark: 'Makeup / adhoc lesson',
        duration_hours: defaultDuration,
        durationHours: defaultDuration,
        is_makeup: true,
        isMakeup: true,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      })
    }
    await attBatch.commit()

    res.json({
      id: classRef.id,
      lessonId: lessonRef.id,
      name,
      session_date: sessionDate,
      enrolmentIds,
      studentCount: studentPayloads.length
    })
  } catch (e) {
    console.error('[POST /api/classes/adhoc] failed:', e)
    res.status(500).json({ error: e.message || 'Failed to create makeup lesson' })
  }
})

app.put('/api/classes/:id', requireAuth, async (req, res) => {
  try {
    const { name, subject, level, stream, day_of_week, start_time, end_time, main_teacher_id, active } = req.body || {}
    const rateHour = resolveHourlyRate(req.body)
    const defaultDuration = resolveDefaultDurationHours(req.body)
    const whatsappGroup = resolveWhatsappGroupFields(req.body)
    const automationOverrides = resolveAutomationOverrideFields(req.body)
    const classType = resolveClassType(req.body)
    const sessionDate = resolveSessionDate(req.body)
    if (classType === 'adhoc' && !sessionDate) {
      return res.status(400).json({ error: 'session_date is required for adhoc classes' })
    }
    const update = {
      name: name ?? '',
      subject: subject ?? '',
      level: level ?? '',
      stream: stream ?? '',
      day_of_week: classType === 'adhoc' ? '' : (day_of_week ?? ''),
      start_time: start_time ?? '',
      end_time: end_time ?? '',
      main_teacher_id: main_teacher_id ?? '',
      rate_per_hour: rateHour,
      default_duration_hours: defaultDuration,
      active: active !== false,
      class_type: classType,
      classType,
      session_date: sessionDate,
      sessionDate,
      ...whatsappGroup
    }
    if (Object.keys(automationOverrides).length) {
      Object.assign(update, automationOverrides)
    } else if (
      req.body?.automation_overrides !== undefined ||
      req.body?.automationOverrides !== undefined
    ) {
      update.automation_overrides = {
        preLessonEnabled: null,
        postLessonEnabled: null
      }
    }
    await db.collection('classes').doc(req.params.id).update(update)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/classes/:id', requireAuth, async (req, res) => {
  try {
    const classId = req.params.id
    const lessonsSnap = await db.collection('lessons').where('class_id', '==', classId).get()
    for (const lesson of lessonsSnap.docs) {
      const attSnap = await db.collection('attendance').where('lesson_id', '==', lesson.id).get()
      for (const att of attSnap.docs) await att.ref.delete()
      await lesson.ref.delete()
    }
    const enrSnap = await db.collection('enrolments').where('class_id', '==', classId).get()
    for (const e of enrSnap.docs) await e.ref.delete()
    await db.collection('classes').doc(classId).delete()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Admin: schedule breaks (holidays / no-class dates) ---
app.get('/api/schedule/breaks', requireAuth, async (req, res) => {
  try {
    const settings = await loadScheduleSettings(db)
    const fromYmd = String(req.query?.from || '').slice(0, 10)
    const toYmd = String(req.query?.to || '').slice(0, 10)
    let affected = []
    if (settings.breaks.length) {
      const classesSnap = await db.collection('classes').get()
      const classes = classesSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
      affected = listAffectedSessions(
        classes,
        settings.breaks,
        fromYmd || undefined,
        toYmd || undefined
      )

      // Mark sessions already recorded as missed/rescheduled in lessons.
      const handledKeys = new Set()
      const classIds = [...new Set(affected.map((s) => s.classId))]
      for (const classId of classIds) {
        try {
          const snap = await db
            .collection('lessons')
            .where('class_id', '==', classId)
            .get()
          for (const d of snap.docs) {
            const data = d.data() || {}
            const ymd = String(data.lesson_date || data.lessonDate || '').slice(0, 10)
            const type = String(data.lesson_type || data.lessonType || '').toLowerCase()
            const status = String(data.status || '').toLowerCase()
            if (
              type === 'missed' ||
              type === 'rescheduled' ||
              status === 'missed' ||
              status === 'rescheduled'
            ) {
              handledKeys.add(`${classId}|${ymd}|${type === 'rescheduled' || status === 'rescheduled' ? 'rescheduled' : 'missed'}`)
            }
          }
        } catch (_) {
          /* ignore per-class lookup failures */
        }
      }

      affected = affected.map((s) => {
        const existing = findRescheduleForOriginal(
          settings.reschedules,
          s.classId,
          s.originalDate
        )
        const missed = handledKeys.has(`${s.classId}|${s.originalDate}|missed`)
        const rescheduledLesson = handledKeys.has(
          `${s.classId}|${s.originalDate}|rescheduled`
        )
        return {
          ...s,
          reschedule: existing || null,
          missed,
          handled: Boolean(existing || missed || rescheduledLesson)
        }
      })
    }
    res.json({
      breaks: settings.breaks,
      reschedules: settings.reschedules,
      affectedSessions: affected,
      breakDates: [...collectBreakYmds(settings.breaks)].sort()
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/schedule/breaks', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const incoming = Array.isArray(body.breaks) ? body.breaks : null
    if (!incoming) {
      return res.status(400).json({ error: 'breaks array is required' })
    }
    const breaks = []
    for (const raw of incoming) {
      const n = normalizeBreakEntry(raw)
      if (n.error) return res.status(400).json({ error: n.error })
      breaks.push(n)
    }
    const current = await loadScheduleSettings(db)
    await db
      .collection(SCHEDULE_SETTINGS_COLLECTION)
      .doc(SCHEDULE_SETTINGS_DOC)
      .set(
        {
          breaks,
          reschedules: current.reschedules,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      )
    const settings = await loadScheduleSettings(db)
    res.json({ ok: true, breaks: settings.breaks, reschedules: settings.reschedules })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/schedule/reschedule', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const normalized = normalizeRescheduleEntry(body)
    if (normalized.error) {
      return res.status(400).json({ error: normalized.error })
    }

    const classDoc = await db.collection('classes').doc(normalized.classId).get()
    if (!classDoc.exists) return res.status(404).json({ error: 'Class not found' })
    const cd = classDoc.data() || {}
    const className = cd.name || ''

    const settings = await loadScheduleSettings(db)
    const withoutDup = settings.reschedules.filter(
      (r) =>
        !(
          r.classId === normalized.classId &&
          r.originalDate === normalized.originalDate
        )
    )
    const entry = {
      ...normalized,
      createdAt: new Date().toISOString()
    }
    withoutDup.push(entry)

    // Record original slot as rescheduled (no charge) so history + reminder guards stay consistent.
    const remark =
      normalized.remark ||
      `Rescheduled to ${normalized.newDate} ${normalized.startTime}-${normalized.endTime}`
    const existingLesson = await db
      .collection('lessons')
      .where('class_id', '==', normalized.classId)
      .where('lesson_date', '==', normalized.originalDate)
      .limit(1)
      .get()

    let lessonId = existingLesson.empty ? null : existingLesson.docs[0].id
    if (!lessonId) {
      const classDefaultDuration = Number(cd.default_duration_hours) > 0
        ? Number(cd.default_duration_hours)
        : 2
      const classRatePerHour = resolveHourlyRate(cd)
      const rateFields = rateSnapshotFields(classRatePerHour)
      const mkFields = monthKeyFields(normalized.originalDate)
      const teacherId = String(cd.main_teacher_id || cd.mainTeacherId || '')
      const timingOrig =
        cd.start_time && cd.end_time
          ? `${String(cd.start_time).trim()}-${String(cd.end_time).trim()}`
          : ''
      const enrSnap = await db
        .collection('enrolments')
        .where('class_id', '==', normalized.classId)
        .get()
      const studentIds = enrSnap.docs
        .map((d) => d.data().student_id)
        .filter(Boolean)

      const lessonRef = await db.collection('lessons').add({
        class_id: normalized.classId,
        classId: normalized.classId,
        class_name: className,
        className,
        teacher_id: teacherId,
        teacherId,
        lesson_date: normalized.originalDate,
        lessonDate: normalized.originalDate,
        ...mkFields,
        ...rateFields,
        ...(timingOrig
          ? { lesson_timing: timingOrig, lessonTiming: timingOrig }
          : {}),
        start_time: cd.start_time || '',
        startTime: cd.start_time || cd.startTime || '',
        end_time: cd.end_time || '',
        endTime: cd.end_time || cd.endTime || '',
        lesson_type: 'rescheduled',
        lessonType: 'rescheduled',
        status: 'rescheduled',
        remark,
        remarks: remark,
        rescheduled_to_date: normalized.newDate,
        rescheduledToDate: normalized.newDate,
        rescheduled_to_start: normalized.startTime,
        rescheduledToStart: normalized.startTime,
        rescheduled_to_end: normalized.endTime,
        rescheduledToEnd: normalized.endTime,
        description: '',
        homework: '',
        duration_hours: classDefaultDuration,
        durationHours: classDefaultDuration,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      })
      lessonId = lessonRef.id

      if (studentIds.length) {
        const batch = db.batch()
        for (const studentId of studentIds) {
          const ref = db.collection('attendance').doc()
          batch.set(ref, {
            lesson_id: lessonId,
            lessonId,
            class_id: normalized.classId,
            classId: normalized.classId,
            student_id: studentId,
            studentId,
            lesson_date: normalized.originalDate,
            lessonDate: normalized.originalDate,
            ...mkFields,
            ...rateFields,
            status: 'Missed',
            remark: 'Rescheduled',
            duration_hours: classDefaultDuration,
            durationHours: classDefaultDuration,
            fee_charged: 0,
            feeCharged: 0,
            is_makeup: false,
            isMakeup: false,
            created_at: admin.firestore.FieldValue.serverTimestamp(),
            createdAt: admin.firestore.FieldValue.serverTimestamp()
          })
        }
        await batch.commit()
      }
    }

    await db
      .collection(SCHEDULE_SETTINGS_COLLECTION)
      .doc(SCHEDULE_SETTINGS_DOC)
      .set(
        {
          breaks: settings.breaks,
          reschedules: withoutDup,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      )

    res.json({ ok: true, reschedule: entry, lessonId })
  } catch (e) {
    console.error('[POST /api/schedule/reschedule] failed:', e)
    res.status(500).json({ error: e.message || 'Failed to reschedule' })
  }
})

app.delete('/api/schedule/reschedule/:id', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const settings = await loadScheduleSettings(db)
    const next = settings.reschedules.filter((r) => r.id !== id)
    await db
      .collection(SCHEDULE_SETTINGS_COLLECTION)
      .doc(SCHEDULE_SETTINGS_DOC)
      .set(
        {
          breaks: settings.breaks,
          reschedules: next,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      )
    res.json({ ok: true, reschedules: next })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Admin: lesson announcement automation (second Telegram bot) ---
app.get('/api/automation/settings', requireAuth, async (req, res) => {
  try {
    const settings = await loadAutomationSettings(db)
    const creds = getAnnouncementBotCredentials()
    res.json({
      settings,
      botConfigured: Boolean(creds.token && creds.chatId),
      botTokenPresent: Boolean(creds.token),
      botChatIdPresent: Boolean(creds.chatId)
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/automation/settings', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const defaults = defaultAutomationSettings()
    const next = {
      preLessonEnabled: body.preLessonEnabled === true,
      postLessonEnabled: body.postLessonEnabled === true,
      dryRun: body.dryRun === true,
      preLessonDaysBefore: Number.isFinite(Number(body.preLessonDaysBefore))
        ? Math.max(0, Math.min(14, Number(body.preLessonDaysBefore)))
        : defaults.preLessonDaysBefore,
      preLessonSendTime:
        String(body.preLessonSendTime || defaults.preLessonSendTime).trim() ||
        defaults.preLessonSendTime,
      postLessonDelayMinutes: Number.isFinite(Number(body.postLessonDelayMinutes))
        ? Math.max(0, Math.min(24 * 60, Number(body.postLessonDelayMinutes)))
        : defaults.postLessonDelayMinutes,
      timezone:
        String(body.timezone || defaults.timezone).trim() || defaults.timezone,
      preLessonTemplate:
        String(body.preLessonTemplate || '').trim() || defaults.preLessonTemplate,
      postLessonTemplate:
        String(body.postLessonTemplate || '').trim() || defaults.postLessonTemplate,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }
    await db
      .collection(ANNOUNCEMENT_SETTINGS_COLLECTION)
      .doc(ANNOUNCEMENT_SETTINGS_DOC)
      .set(next, { merge: true })
    const settings = await loadAutomationSettings(db)
    res.json({ ok: true, settings })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/automation/test-notification', requireAuth, async (req, res) => {
  try {
    const delivery = await sendTestAnnouncementNotification({ db, admin })
    res.json({
      ok: delivery.overallStatus === 'sent' || delivery.overallStatus === 'partial',
      status: delivery.overallStatus,
      telegram: delivery.telegram
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/automation/preview/pre-lesson', requireAuth, async (req, res) => {
  try {
    const classId = String(req.body?.classId || req.body?.class_id || '').trim()
    const lessonDate = String(req.body?.lessonDate || req.body?.lesson_date || '').slice(0, 10)
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
      return res.status(400).json({ error: 'classId and lessonDate (YYYY-MM-DD) required' })
    }
    const classDoc = await db.collection('classes').doc(classId).get()
    if (!classDoc.exists) return res.status(404).json({ error: 'Class not found' })
    const settings = await loadAutomationSettings(db)
    const preview = await previewPreLessonAnnouncement({
      db,
      classId,
      classData: classDoc.data(),
      lessonDate,
      settings
    })
    res.json({ ok: true, preview, dryRunNote: 'Preview only — nothing was sent to Telegram.' })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/automation/history', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query?.limit) || 50))
    const type = String(req.query?.type || '').trim()
    // Avoid composite index requirement when filtering — filter in memory for small limits.
    const snap = await db.collection(ANNOUNCEMENT_LOG_COLLECTION).limit(300).get()
    let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    if (type) rows = rows.filter((r) => r.messageType === type)
    rows.sort((a, b) => {
      const at = a.createdAt?.toMillis?.() || a.scheduledAt || ''
      const bt = b.createdAt?.toMillis?.() || b.scheduledAt || ''
      if (typeof at === 'number' && typeof bt === 'number') return bt - at
      return String(bt).localeCompare(String(at))
    })
    res.json(rows.slice(0, limit))
  } catch (e) {
    // Fallback without order if index missing
    try {
      const snap = await db.collection(ANNOUNCEMENT_LOG_COLLECTION).limit(100).get()
      res.json(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    } catch (e2) {
      res.status(500).json({ error: e2.message || e.message })
    }
  }
})

app.get('/api/automation/history/:id', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection(ANNOUNCEMENT_LOG_COLLECTION).doc(req.params.id).get()
    if (!snap.exists) return res.status(404).json({ error: 'Not found' })
    res.json({ id: snap.id, ...snap.data() })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/automation/history/:id/resend', requireAuth, async (req, res) => {
  try {
    const dryRun =
      req.body?.dryRun === true ||
      req.query?.dryRun === '1'
    const result = await regenerateAndResendLog({
      db,
      admin,
      logId: req.params.id,
      dryRun
    })
    if (result?.error) return res.status(404).json(result)
    res.json({ ok: true, ...result })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/automation/run-pre-lesson', requireAuth, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun !== false // default dry-run for manual admin runs
    const result = await runPreLessonAnnouncementTick({
      db,
      admin,
      log: console.log,
      dryRunOverride: dryRun,
      // Allow forcing outside the time window by temporarily treating "now" as send time —
      // for manual runs we bypass window via a dedicated path:
      now: new Date()
    })
    // Manual admin trigger should ignore outsideWindow — re-run classes for target date when forced.
    if (result.outsideWindow && req.body?.force === true) {
      const settings = await loadAutomationSettings(db)
      settings.dryRun = dryRun
      // Force by calling tick with a synthetic "now" at send time today.
      const [hh, mm] = String(settings.preLessonSendTime || '18:00').split(':')
      const tz = settings.timezone || 'Asia/Singapore'
      const today = getDateYmdInTZ(new Date(), tz)
      const synthetic = new Date(`${today}T${String(hh).padStart(2, '0')}:${String(mm || '0').padStart(2, '0')}:30+08:00`)
      const forced = await runPreLessonAnnouncementTick({
        db,
        admin,
        log: console.log,
        dryRunOverride: dryRun,
        now: synthetic
      })
      return res.json({ ok: true, forced: true, dryRun, ...forced })
    }
    res.json({ ok: true, dryRun, ...result })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Teachers ---
app.get('/api/teachers', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection('teachers').get()
    const list = snap.docs.map(d => ({ id: d.id, ...d.data(), qualifications: d.data().qualifications_desc }))
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/teachers', requireAuth, async (req, res) => {
  try {
    const {
      name,
      contact,
      bank_acct,
      qualifications_desc,
      subjects,
      join_date,
      active,
      telegramHandle,
      telegramChatId
    } = req.body || {}
    const th = (telegramHandle ?? '').toString().trim()
    const tc = (telegramChatId ?? '').toString().trim()
    const ref = await db.collection('teachers').add({
      name: name || '',
      contact: contact || '',
      bank_acct: bank_acct || '',
      qualifications_desc: qualifications_desc || '',
      subjects: Array.isArray(subjects) ? subjects : [],
      join_date: join_date ? admin.firestore.Timestamp.fromDate(new Date(join_date)) : admin.firestore.FieldValue.serverTimestamp(),
      active: active !== false,
      telegramHandle: th,
      telegramChatId: tc,
      telegram_handle: th,
      telegram_chat_id: tc
    })
    res.json({ id: ref.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/teachers/:id', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    const docRef = db.collection('teachers').doc(id)
    const docSnap = await docRef.get()
    if (!docSnap.exists) {
      return res.status(404).json({ error: 'Teacher not found' })
    }
    const body = req.body || {}
    const {
      name,
      contact,
      bank_acct,
      qualifications_desc,
      subjects,
      join_date,
      active,
      telegramHandle,
      telegramChatId
    } = body
    const update = {}
    if (name !== undefined) update.name = name
    if (contact !== undefined) update.contact = contact
    if (bank_acct !== undefined) update.bank_acct = bank_acct
    if (qualifications_desc !== undefined) update.qualifications_desc = qualifications_desc
    if (subjects !== undefined) update.subjects = Array.isArray(subjects) ? subjects : []
    if (join_date !== undefined) {
      const d = new Date(join_date)
      if (!isNaN(d.getTime())) update.join_date = admin.firestore.Timestamp.fromDate(d)
    }
    if (active !== undefined) update.active = active
    if (telegramHandle !== undefined) {
      const th = (telegramHandle || '').toString().trim()
      update.telegramHandle = th
      update.telegram_handle = th
    }
    if (telegramChatId !== undefined) {
      const tc = (telegramChatId || '').toString().trim()
      update.telegramChatId = tc
      update.telegram_chat_id = tc
    }
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'No fields to update' })
    }
    await docRef.update(update)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/teachers/:id', requireAuth, async (req, res) => {
  try {
    const teacherId = req.params.id
    const classSnap = await db.collection('classes').where('main_teacher_id', '==', teacherId).get()
    for (const c of classSnap.docs) await c.ref.update({ main_teacher_id: '' })
    const lessonSnap = await db.collection('lessons').where('teacher_id', '==', teacherId).get()
    for (const l of lessonSnap.docs) await l.ref.update({ teacher_id: '' })
    await db.collection('teachers').doc(teacherId).delete()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Query helpers (bulk fetches; avoid N+1) ---
const FIRESTORE_IN_LIMIT = 30

async function getDocsByIds (collectionName, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))]
  const map = {}
  for (let i = 0; i < unique.length; i += FIRESTORE_IN_LIMIT) {
    const chunk = unique.slice(i, i + FIRESTORE_IN_LIMIT)
    const refs = chunk.map((id) => db.collection(collectionName).doc(id))
    if (!refs.length) continue
    const docs = await db.getAll(...refs)
    for (const d of docs) {
      if (d.exists) map[d.id] = d.data()
    }
  }
  return map
}

async function queryWhereIn (collectionName, field, values) {
  const unique = [...new Set((values || []).filter(Boolean))]
  const docs = []
  for (let i = 0; i < unique.length; i += FIRESTORE_IN_LIMIT) {
    const chunk = unique.slice(i, i + FIRESTORE_IN_LIMIT)
    if (!chunk.length) continue
    const snap = await db.collection(collectionName).where(field, 'in', chunk).get()
    docs.push(...snap.docs)
  }
  return docs
}

// --- Students ---
app.get('/api/students', requireAuth, async (req, res) => {
  try {
    const [classesSnap, studentsSnap, enrSnap] = await Promise.all([
      db.collection('classes').get(),
      db.collection('students').get(),
      db.collection('enrolments').where('status', '==', 'active').get()
    ])
    const classesById = new Map(
      classesSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }])
    )
    const enrolmentsByStudent = new Map()
    for (const e of enrSnap.docs) {
      const ed = e.data()
      const sid = ed.student_id
      if (!sid) continue
      if (!enrolmentsByStudent.has(sid)) enrolmentsByStudent.set(sid, [])
      enrolmentsByStudent.get(sid).push({ id: e.id, ...ed })
    }
    const list = []
    for (const d of studentsSnap.docs) {
      const data = d.data()
      let totalRatePerLesson = 0
      const enrolledClasses = []
      for (const ed of enrolmentsByStudent.get(d.id) || []) {
        const cls = classesById.get(ed.class_id)
        if (cls) {
          const rate = Number(cls.rate_per_hour ?? cls.rate_per_lesson ?? cls.monthly_fee) || 0
          const duration = Number(cls.default_duration_hours) || 2
          totalRatePerLesson += rate
          enrolledClasses.push({
            id: ed.id,
            classId: ed.class_id,
            className: cls.name,
            subject: cls.subject || '',
            day_of_week: cls.day_of_week || '',
            start_time: cls.start_time || '',
            end_time: cls.end_time || '',
            active: cls.active !== false,
            join_date: ed.join_date,
            ratePerHour: rate,
            defaultDurationHours: duration,
            ratePerLesson: rate,
            monthlyFee: rate
          })
        }
      }
      list.push({ id: d.id, ...data, enrolledClasses, totalRatePerLesson, ratePerHourTotal: totalRatePerLesson, monthlyFee: totalRatePerLesson })
    }
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/students/:id', requireAuth, async (req, res) => {
  try {
    const doc = await db.collection('students').doc(req.params.id).get()
    if (!doc.exists) return res.status(404).json({ error: 'Not found' })
    const data = doc.data()
    const enrSnap = await db.collection('enrolments').where('student_id', '==', req.params.id).get()
    const classesSnap = await db.collection('classes').get()
    const classes = Object.fromEntries(classesSnap.docs.map(d => [d.id, d.data()]))
    let totalRatePerLesson = 0
    const enrolledClasses = []
    for (const e of enrSnap.docs) {
      const ed = e.data()
      const cls = classes[ed.class_id]
      if (cls && ed.status === 'active') {
        const rate = Number(cls.rate_per_hour ?? cls.rate_per_lesson ?? cls.monthly_fee) || 0
        const duration = Number(cls.default_duration_hours) || 2
        totalRatePerLesson += rate
        enrolledClasses.push({
          id: e.id,
          classId: ed.class_id,
          className: cls.name,
          subject: cls.subject || '',
          day_of_week: cls.day_of_week || '',
          start_time: cls.start_time || '',
          end_time: cls.end_time || '',
          active: cls.active !== false,
          join_date: ed.join_date,
          ratePerHour: rate,
          defaultDurationHours: duration,
          ratePerLesson: rate,
          monthlyFee: rate
        })
      }
    }
    res.json({ id: doc.id, ...data, enrolledClasses, totalRatePerLesson, ratePerHourTotal: totalRatePerLesson, monthlyFee: totalRatePerLesson })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/students', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const ref = await db.collection('students').add({
      name: body.name || '',
      school: body.school || '',
      level: body.level || '',
      parent_name: body.parent_name || '',
      parent_contact: body.parent_contact || '',
      parent_email: body.parent_email || '',
      mobile_number: (body.mobile_number || '').toString().trim(),
      birthday: (body.birthday || '').toString().trim(),
      status: body.status || 'active',
      created_at: admin.firestore.FieldValue.serverTimestamp()
    })
    res.json({ id: ref.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/students/:id', requireAuth, async (req, res) => {
  try {
    const {
      name,
      school,
      level,
      parent_name,
      parent_contact,
      parent_email,
      mobile_number,
      birthday,
      status
    } = req.body || {}
    const update = {}
    if (name !== undefined) update.name = name
    if (school !== undefined) update.school = school
    if (level !== undefined) update.level = level
    if (parent_name !== undefined) update.parent_name = parent_name
    if (parent_contact !== undefined) update.parent_contact = parent_contact
    if (parent_email !== undefined) update.parent_email = parent_email
    if (mobile_number !== undefined) {
      update.mobile_number = (mobile_number || '').toString().trim()
    }
    if (birthday !== undefined) {
      update.birthday = (birthday || '').toString().trim()
    }
    if (status !== undefined) update.status = status
    await db.collection('students').doc(req.params.id).update(update)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/students/:id', requireAuth, async (req, res) => {
  try {
    const studentId = req.params.id
    const enrSnap = await db.collection('enrolments').where('student_id', '==', studentId).get()
    for (const e of enrSnap.docs) await e.ref.delete()
    const attSnap = await db.collection('attendance').where('student_id', '==', studentId).get()
    for (const a of attSnap.docs) await a.ref.delete()
    await db.collection('students').doc(studentId).delete()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Student academic results (yearly % scores) ---
app.get('/api/student-results', requireAuth, async (req, res) => {
  try {
    const year = Number(req.query?.year)
    const studentId = String(req.query?.student_id || req.query?.studentId || '').trim()
    let q = db.collection(STUDENT_RESULTS_COLLECTION)
    if (Number.isInteger(year) && year >= 2000 && year <= 2100) {
      q = q.where('year', '==', year)
    }
    if (studentId) q = q.where('student_id', '==', studentId)
    const snap = await q.get()
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    list.sort((a, b) => {
      const an = String(a.student_name || a.studentName || '')
      const bn = String(b.student_name || b.studentName || '')
      if (an !== bn) return an.localeCompare(bn)
      return String(a.subject || '').localeCompare(String(b.subject || ''))
    })
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/student-results', requireAuth, async (req, res) => {
  try {
    const normalized = normalizeResultPayload(req.body || {})
    if (normalized.error) return res.status(400).json({ error: normalized.error })

    let studentName = String(req.body?.studentName || req.body?.student_name || '').trim()
    if (!studentName) {
      try {
        const s = await db.collection('students').doc(normalized.studentId).get()
        if (s.exists) studentName = s.data()?.name || ''
      } catch (_) {
        /* ignore */
      }
    }

    const payload = {
      student_id: normalized.studentId,
      studentId: normalized.studentId,
      student_name: studentName,
      studentName,
      year: normalized.year,
      subject: normalized.subject,
      level: normalized.level,
      level_at_year: normalized.level,
      levelAtYear: normalized.level,
      scheme: normalized.scheme,
      scores: normalized.scores,
      class_id: normalized.classId || '',
      classId: normalized.classId || '',
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }

    await db
      .collection(STUDENT_RESULTS_COLLECTION)
      .doc(normalized.id)
      .set(payload, { merge: true })

    const saved = await db.collection(STUDENT_RESULTS_COLLECTION).doc(normalized.id).get()
    res.json({ ok: true, id: normalized.id, ...(saved.data() || payload) })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/student-results/bulk', requireAuth, async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.results)
      ? req.body.results
      : Array.isArray(req.body)
        ? req.body
        : null
    if (!rows) return res.status(400).json({ error: 'results array is required' })

    const batch = db.batch()
    const ids = []
    for (const raw of rows) {
      const normalized = normalizeResultPayload(raw)
      if (normalized.error) {
        return res.status(400).json({ error: normalized.error })
      }
      const studentName = String(raw.studentName || raw.student_name || '').trim()
      const ref = db.collection(STUDENT_RESULTS_COLLECTION).doc(normalized.id)
      batch.set(
        ref,
        {
          student_id: normalized.studentId,
          studentId: normalized.studentId,
          student_name: studentName,
          studentName,
          year: normalized.year,
          subject: normalized.subject,
          level: normalized.level,
          level_at_year: normalized.level,
          levelAtYear: normalized.level,
          scheme: normalized.scheme,
          scores: normalized.scores,
          class_id: normalized.classId || '',
          classId: normalized.classId || '',
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      )
      ids.push(normalized.id)
    }
    await batch.commit()
    res.json({ ok: true, saved: ids.length, ids })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/student-results/:id', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    await db.collection(STUDENT_RESULTS_COLLECTION).doc(id).delete()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Enrolments ---
app.get('/api/enrolments', requireAuth, async (req, res) => {
  try {
    const { student_id, class_id } = req.query
    let q = db.collection('enrolments')
    if (student_id) q = q.where('student_id', '==', student_id)
    if (class_id) q = q.where('class_id', '==', class_id)
    const snap = await q.get()
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/enrolments', requireAuth, async (req, res) => {
  try {
    const { student_id, class_id } = req.body || {}
    if (!student_id || !class_id) return res.status(400).json({ error: 'student_id and class_id required' })
    const rateRaw = req.body?.rate_per_hour ?? req.body?.ratePerHour
    const rateNum = rateRaw === undefined || rateRaw === null || rateRaw === ''
      ? null
      : Number(rateRaw)
    const rateFields =
      rateNum != null && Number.isFinite(rateNum) && rateNum >= 0
        ? { rate_per_hour: rateNum, ratePerHour: rateNum }
        : {}
    const dup = await db
      .collection('enrolments')
      .where('student_id', '==', student_id)
      .where('class_id', '==', class_id)
      .limit(1)
      .get()
    if (!dup.empty) {
      const d = dup.docs[0]
      const prev = d.data() || {}
      if (prev.status === 'active') {
        if (Object.keys(rateFields).length) {
          await d.ref.update(rateFields)
        }
        return res.json({ id: d.id, alreadyEnrolled: true })
      }
      await d.ref.update({
        status: 'active',
        join_date: admin.firestore.FieldValue.serverTimestamp(),
        ...rateFields
      })
      return res.json({ id: d.id, reactivated: true })
    }
    const ref = await db.collection('enrolments').add({
      student_id,
      studentId: student_id,
      class_id,
      classId: class_id,
      join_date: admin.firestore.FieldValue.serverTimestamp(),
      status: 'active',
      ...rateFields
    })
    res.json({ id: ref.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/enrolments/:id', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const update = {}
    if (body.status !== undefined) {
      update.status = body.status || 'inactive'
    }
    if (body.rate_per_hour !== undefined || body.ratePerHour !== undefined) {
      const rate = Number(body.rate_per_hour ?? body.ratePerHour)
      if (!Number.isFinite(rate) || rate < 0) {
        return res.status(400).json({ error: 'rate_per_hour must be a non-negative number' })
      }
      update.rate_per_hour = rate
      update.ratePerHour = rate
    }
    if (!Object.keys(update).length) {
      return res.status(400).json({ error: 'No enrolment fields to update' })
    }
    await db.collection('enrolments').doc(req.params.id).update(update)
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Lessons ---
app.get('/api/lessons', requireAuth, async (req, res) => {
  try {
    const { class_id, from, limit } = req.query
    let q = db.collection('lessons').orderBy('created_at', 'desc')
    if (class_id) q = q.where('class_id', '==', class_id)
    if (from) q = q.where('created_at', '>=', new Date(from))
    if (limit) q = q.limit(Number(limit) || 50)
    const snap = await q.get()
    const list = snap.docs.map(d => {
      const data = d.data()
      return { id: d.id, ...data, created_at: data.created_at?.toMillis?.() ?? data.created_at }
    })
    res.json(list)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/lessons/:id', requireAuth, async (req, res) => {
  try {
    const doc = await db.collection('lessons').doc(req.params.id).get()
    if (!doc.exists) return res.status(404).json({ error: 'Not found' })
    const data = doc.data()
    const attSnap = await db.collection('attendance').where('lesson_id', '==', req.params.id).get()
    const attendance = attSnap.docs.map(d => {
      const ad = d.data()
      return {
        id: d.id,
        ...ad,
        duration_hours: ad.duration_hours ?? ad.durationHours ?? null,
        is_makeup: Boolean(ad.is_makeup ?? ad.isMakeup)
      }
    })
    res.json({ id: doc.id, ...data, attendance })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Admin: update a single attendance record (status / duration / makeup / remark) ---
app.put('/api/attendance/:id', requireAuth, async (req, res) => {
  try {
    const attRef = db.collection('attendance').doc(req.params.id)
    const snap = await attRef.get()
    if (!snap.exists) return res.status(404).json({ error: 'Attendance record not found' })

    const body = req.body || {}
    const update = {
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }

    if (body.status !== undefined) update.status = body.status

    if (body.duration_hours !== undefined || body.durationHours !== undefined) {
      const raw = Number(body.duration_hours ?? body.durationHours)
      if (Number.isFinite(raw) && raw > 0) {
        update.duration_hours = raw
        update.durationHours = raw
      }
    }

    if (body.is_makeup !== undefined || body.isMakeup !== undefined) {
      const flag = Boolean(body.is_makeup ?? body.isMakeup)
      update.is_makeup = flag
      update.isMakeup = flag
    }

    if (body.remark !== undefined) update.remark = body.remark ?? ''

    await attRef.update(update)
    const fresh = await attRef.get()
    res.json({ id: fresh.id, ...fresh.data() })
  } catch (e) {
    console.error('[PUT /api/attendance/:id] failed:', e)
    res.status(500).json({ error: e.message || 'Update failed' })
  }
})

// --- Admin: delete a single attendance record ---
app.delete('/api/attendance/:id', requireAuth, async (req, res) => {
  try {
    const attRef = db.collection('attendance').doc(req.params.id)
    const snap = await attRef.get()
    if (!snap.exists) return res.status(404).json({ error: 'Attendance record not found' })
    await attRef.delete()
    res.json({ ok: true, id: req.params.id })
  } catch (e) {
    console.error('[DELETE /api/attendance/:id] failed:', e)
    res.status(500).json({ error: e.message || 'Delete failed' })
  }
})

// --- Admin: delete a lesson record and all attendance docs tied to it ---
app.delete('/api/lessons/:id', requireAuth, async (req, res) => {
  try {
    const lessonId = req.params.id
    const lessonRef = db.collection('lessons').doc(lessonId)
    const lessonSnap = await lessonRef.get()
    if (!lessonSnap.exists) return res.status(404).json({ error: 'Lesson not found' })

    // Delete every attendance document referencing this lesson (both naming
    // conventions in case legacy rows used camelCase).
    const [snakeSnap, camelSnap] = await Promise.all([
      db.collection('attendance').where('lesson_id', '==', lessonId).get(),
      db.collection('attendance').where('lessonId', '==', lessonId).get()
    ])
    const seen = new Set()
    const batch = db.batch()
    for (const d of [...snakeSnap.docs, ...camelSnap.docs]) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      batch.delete(d.ref)
    }
    batch.delete(lessonRef)
    await batch.commit()

    res.json({ ok: true, id: lessonId, deletedAttendance: seen.size })
  } catch (e) {
    console.error('[DELETE /api/lessons/:id] failed:', e)
    res.status(500).json({ error: e.message || 'Delete failed' })
  }
})

// --- Admin: update lesson record + attendance in a single request ---
app.put('/api/lessons/:id', requireAuth, async (req, res) => {
  try {
    const lessonId = req.params.id
    const lessonRef = db.collection('lessons').doc(lessonId)
    const lessonSnap = await lessonRef.get()
    if (!lessonSnap.exists) return res.status(404).json({ error: 'Lesson not found' })

    const body = req.body || {}
    const lessonData = lessonSnap.data() || {}
    const classId = body.class_id ?? body.classId ?? lessonData.class_id ?? lessonData.classId

    // Resolve class default duration for fallback on new attendance rows.
    // Rate snapshot on the lesson is preserved unless missing (then backfill from class).
    let classDefaultDuration = 2
    let classRatePerHour = Number(lessonData.rate_per_hour ?? lessonData.ratePerHour)
    if (!Number.isFinite(classRatePerHour) || classRatePerHour < 0) classRatePerHour = 0
    if (classId) {
      try {
        const classDoc = await db.collection('classes').doc(classId).get()
        if (classDoc.exists) {
          const cd = classDoc.data()
          const dur = Number(cd.default_duration_hours)
          if (Number.isFinite(dur) && dur > 0) classDefaultDuration = dur
          if (!(Number(lessonData.rate_per_hour ?? lessonData.ratePerHour) >= 0) ||
              (lessonData.rate_per_hour == null && lessonData.ratePerHour == null)) {
            classRatePerHour = resolveHourlyRate(cd)
          }
        }
      } catch (_) { /* non-fatal */ }
    }

    const update = {}
    const assignBoth = (snake, camel, value) => {
      update[snake] = value
      update[camel] = value
    }
    if (body.lesson_date !== undefined || body.lessonDate !== undefined) {
      const ld = body.lesson_date ?? body.lessonDate ?? ''
      assignBoth('lesson_date', 'lessonDate', ld)
      const mk = monthKeyFromLessonDate(ld)
      if (mk) {
        assignBoth('month_key', 'monthKey', mk)
      }
    }
    // Never overwrite an existing rate snapshot from a live class rate edit.
    if (lessonData.rate_per_hour == null && lessonData.ratePerHour == null) {
      Object.assign(update, rateSnapshotFields(classRatePerHour))
    }
    if (body.lesson_timing !== undefined || body.lessonTiming !== undefined) {
      const t = (body.lesson_timing ?? body.lessonTiming ?? '').toString().trim()
      assignBoth('lesson_timing', 'lessonTiming', t)
    }
    if (body.start_time !== undefined || body.startTime !== undefined) {
      assignBoth('start_time', 'startTime', body.start_time ?? body.startTime ?? '')
    }
    if (body.end_time !== undefined || body.endTime !== undefined) {
      assignBoth('end_time', 'endTime', body.end_time ?? body.endTime ?? '')
    }
    if (body.teacher_id !== undefined || body.teacherId !== undefined) {
      assignBoth('teacher_id', 'teacherId', body.teacher_id ?? body.teacherId ?? '')
    }
    if (body.remark !== undefined || body.remarks !== undefined) {
      const r = String(body.remark ?? body.remarks ?? '')
      update.remark = r
      update.remarks = r
    }
    if (body.lesson_type !== undefined || body.lessonType !== undefined) {
      const lt = (body.lesson_type ?? body.lessonType ?? '').toString()
      update.lesson_type = lt
      update.lessonType = lt
    }
    if (body.status !== undefined) {
      update.status = (body.status ?? '').toString()
    }
    if (body.description !== undefined) update.description = body.description ?? ''
    if (body.homework !== undefined) update.homework = body.homework ?? ''
    if (body.materials_link !== undefined || body.materialsLink !== undefined) {
      assignBoth('materials_link', 'materialsLink', body.materials_link ?? body.materialsLink ?? '')
    }
    if (body.duration_hours !== undefined || body.durationHours !== undefined) {
      const raw = Number(body.duration_hours ?? body.durationHours)
      const duration = Number.isFinite(raw) && raw > 0 ? raw : classDefaultDuration
      assignBoth('duration_hours', 'durationHours', duration)
    }
    update.updated_at = admin.firestore.FieldValue.serverTimestamp()
    update.updatedAt = admin.firestore.FieldValue.serverTimestamp()

    const batch = db.batch()
    batch.update(lessonRef, update)

    const rows = Array.isArray(body.attendance) ? body.attendance : []
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const studentId = row.student_id ?? row.studentId
      const attId = row.id || null

      // Row-level delete flag: remove this attendance doc if it exists.
      if (row._remove || row.shouldDelete) {
        if (attId) batch.delete(db.collection('attendance').doc(attId))
        continue
      }

      if (!studentId || !row.status) continue
      const rawDur = Number(row.duration_hours ?? row.durationHours)
      const duration = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : classDefaultDuration
      const isMakeup = Boolean(row.is_makeup ?? row.isMakeup)
      const remark = row.remark ?? ''
      const nameTrimmed = String(row.student_name ?? row.studentName ?? '').trim()
      const nameFields =
        nameTrimmed.length > 0
          ? { student_name: nameTrimmed, studentName: nameTrimmed }
          : {}

      if (attId) {
        batch.update(db.collection('attendance').doc(attId), {
          lesson_id: lessonId,
          lessonId: lessonId,
          class_id: classId || null,
          classId: classId || null,
          student_id: studentId,
          studentId: studentId,
          status: row.status,
          remark,
          duration_hours: duration,
          durationHours: duration,
          is_makeup: isMakeup,
          isMakeup: isMakeup,
          ...nameFields,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        })
      } else {
        const lessonDateVal =
          update.lesson_date ??
          lessonData.lesson_date ??
          lessonData.lessonDate ??
          ''
        const rowRate = Number(row.rate_per_hour ?? row.ratePerHour)
        const snapRate = Number.isFinite(rowRate) && rowRate >= 0
          ? rowRate
          : (Number(
              lessonData.rate_per_hour ??
                lessonData.ratePerHour ??
                update.rate_per_hour ??
                classRatePerHour
            ) || 0)
        const newRef = db.collection('attendance').doc()
        batch.set(newRef, {
          lesson_id: lessonId,
          lessonId: lessonId,
          class_id: classId || null,
          classId: classId || null,
          student_id: studentId,
          studentId: studentId,
          lesson_date: lessonDateVal,
          lessonDate: lessonDateVal,
          ...monthKeyFields(lessonDateVal),
          ...rateSnapshotFields(snapRate),
          status: row.status,
          remark,
          duration_hours: duration,
          durationHours: duration,
          is_makeup: isMakeup,
          isMakeup: isMakeup,
          ...nameFields,
          created_at: admin.firestore.FieldValue.serverTimestamp(),
          createdAt: admin.firestore.FieldValue.serverTimestamp()
        })
      }
    }

    await batch.commit()
    res.json({ ok: true })
  } catch (e) {
    console.error('[PUT /api/lessons/:id] failed:', e)
    res.status(500).json({ error: e.message || 'Update failed' })
  }
})

// --- Class lessons (for ClassView) ---
app.get('/api/classes/:id/lessons', requireAuth, async (req, res) => {
  try {
    const classId = req.params.id

    // Query by both field name conventions and merge. Done WITHOUT an orderBy so
    // that no composite index is required and docs that happen to be missing
    // `created_at` are still returned. Sorting happens in memory below.
    const [snakeSnap, camelSnap, classDoc, teachersSnap, enrSnap] = await Promise.all([
      db.collection('lessons').where('class_id', '==', classId).get(),
      db.collection('lessons').where('classId', '==', classId).get(),
      db.collection('classes').doc(classId).get(),
      db.collection('teachers').get(),
      db.collection('enrolments').where('class_id', '==', classId).get()
    ])
    const lessonDocs = []
    const seen = new Set()
    for (const d of [...snakeSnap.docs, ...camelSnap.docs]) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      lessonDocs.push(d)
    }

    const className = classDoc.exists ? classDoc.data().name : 'Unknown'
    const teachers = Object.fromEntries(teachersSnap.docs.map(d => [d.id, d.data().name]))
    const enrolledStudentIds = enrSnap.docs.map(d => d.data().student_id).filter(Boolean)
    const lessonIds = lessonDocs.map((d) => d.id)

    // Bulk attendance for these lessons only (both legacy field names). Chunked by Firestore `in` limit.
    const [attSnakeDocs, attCamelDocs] = await Promise.all([
      queryWhereIn('attendance', 'lesson_id', lessonIds),
      queryWhereIn('attendance', 'lessonId', lessonIds)
    ])
    const attendanceByLesson = new Map()
    const seenAtt = new Set()
    for (const att of [...attSnakeDocs, ...attCamelDocs]) {
      if (seenAtt.has(att.id)) continue
      seenAtt.add(att.id)
      const ad = att.data()
      const lid = ad.lesson_id ?? ad.lessonId
      if (!lid) continue
      if (!attendanceByLesson.has(lid)) attendanceByLesson.set(lid, [])
      attendanceByLesson.get(lid).push(att)
    }

    const attendanceStudentIds = []
    for (const docs of attendanceByLesson.values()) {
      for (const att of docs) {
        const ad = att.data()
        const sid = ad.student_id ?? ad.studentId
        if (sid) attendanceStudentIds.push(sid)
      }
    }
    const studentsById = await getDocsByIds('students', [
      ...enrolledStudentIds,
      ...attendanceStudentIds
    ])
    const studentsMap = {}
    for (const [id, data] of Object.entries(studentsById)) {
      studentsMap[id] = data?.name || ''
    }

    const lessons = []
    for (const d of lessonDocs) {
      const data = d.data()
      const attDocs = attendanceByLesson.get(d.id) || []

      const attendance = attDocs.map(att => {
        const ad = att.data()
        const sid = ad.student_id ?? ad.studentId
        // Prefer directory name (legacy behaviour), then names stored on the attendance doc.
        const fromDoc = (ad.studentName || ad.student_name || '').trim()
        const fromMap = (studentsMap[sid] || '').trim()
        const studentName =
          fromMap ||
          fromDoc ||
          'Unknown'
        return {
          id: att.id,
          ...ad,
          student_id: sid,
          studentId: sid,
          studentName,
          duration_hours: ad.duration_hours ?? ad.durationHours ?? null,
          is_makeup: Boolean(ad.is_makeup ?? ad.isMakeup)
        }
      })
      lessons.push({
        id: d.id,
        ...data,
        // Normalize both naming conventions so the client can rely on snake_case.
        class_id: data.class_id || data.classId || classId,
        lesson_date: data.lesson_date || data.lessonDate || '',
        lesson_timing: data.lesson_timing ?? data.lessonTiming ?? '',
        lessonTiming: data.lesson_timing ?? data.lessonTiming ?? '',
        start_time: data.start_time ?? data.startTime ?? '',
        end_time: data.end_time ?? data.endTime ?? '',
        teacher_id: data.teacher_id || data.teacherId || '',
        materials_link: data.materials_link || data.materialsLink || '',
        duration_hours: data.duration_hours ?? data.durationHours ?? null,
        created_at: data.created_at || data.createdAt || null,
        className,
        teacherName: (data.teacher_id || data.teacherId) ? (teachers[data.teacher_id || data.teacherId] || 'Unknown') : 'Unknown',
        attendance
      })
    }

    // Newest first, by lesson date (fall back to created_at timestamp).
    const toMs = (value) => {
      if (!value) return 0
      if (typeof value === 'string') {
        const t = Date.parse(value)
        return Number.isNaN(t) ? 0 : t
      }
      if (value?.toDate) return value.toDate().getTime()
      if (typeof value === 'number') return value
      return 0
    }
    lessons.sort((a, b) => {
      const da = toMs(a.lesson_date) || toMs(a.created_at)
      const dbm = toMs(b.lesson_date) || toMs(b.created_at)
      return dbm - da
    })

    res.json(lessons)
  } catch (e) {
    console.error('[GET /api/classes/:id/lessons] failed:', e)
    res.status(500).json({ error: e.message })
  }
})

// --- Attendance status helpers (kept in sync with frontend/src/constants/attendance.js) ---
const ATTENDANCE_PRESENT = 'Present'
const ATTENDANCE_LATE = 'Late'
const ATTENDANCE_ABSENT_VALID = 'Absent (Valid)'
const ATTENDANCE_ABSENT_CHARGED = 'Absent (Charged by Policy)'
const ATTENDANCE_MISSED = 'Missed'

function normalizeAttendanceStatus(status) {
  if (status == null) return ''
  const raw = String(status).trim()
  const lower = raw.toLowerCase()
  if (lower === 'present') return ATTENDANCE_PRESENT
  if (lower === 'late') return ATTENDANCE_LATE
  // Legacy bare "Absent" => treat as valid absence (not chargeable).
  if (lower === 'absent' || lower === 'absent (valid)' || lower === 'absent_valid') {
    return ATTENDANCE_ABSENT_VALID
  }
  if (
    lower === 'absent (charged by policy)' ||
    lower === 'absent (charged)' ||
    lower === 'absent_charged'
  ) {
    return ATTENDANCE_ABSENT_CHARGED
  }
  if (lower === 'missed') return ATTENDANCE_MISSED
  return raw
}

function isChargeableAttendanceStatus(status) {
  const n = normalizeAttendanceStatus(status)
  if (n === ATTENDANCE_MISSED) return false
  return n === ATTENDANCE_PRESENT || n === ATTENDANCE_LATE || n === ATTENDANCE_ABSENT_CHARGED
}

function parseLessonDate(value) {
  if (!value) return null
  if (typeof value === 'string') {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    const d = new Date(value)
    return isNaN(d.getTime()) ? null : d
  }
  if (value?.toDate) return value.toDate()
  const d = new Date(value)
  return isNaN(d.getTime()) ? null : d
}

// --- Dashboard ---
// Sole consumer (DashboardView) only uses `recentLessons`. Revenue / counts /
// charts are computed on the frontend from useAdminData. Keep the previous
// response keys for compatibility; unused aggregates are stubbed.
app.get('/api/dashboard', requireAuth, async (req, res) => {
  try {
    const now = new Date()
    const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const dayOfWeek = startOfWeek.getDay()
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
    startOfWeek.setDate(startOfWeek.getDate() + diffToMonday)
    startOfWeek.setHours(0, 0, 0, 0)

    const startOfWeekTs = admin.firestore.Timestamp.fromDate(startOfWeek)
    let lessonsSnap
    try {
      lessonsSnap = await db
        .collection('lessons')
        .where('created_at', '>=', startOfWeekTs)
        .orderBy('created_at', 'desc')
        .limit(10)
        .get()
    } catch (indexErr) {
      // Fallback without composite index: scan recent docs in memory.
      console.warn('[dashboard] created_at query failed, falling back:', indexErr.message)
      const allSnap = await db.collection('lessons').get()
      const filtered = allSnap.docs
        .filter((d) => {
          const ca = d.data().created_at ?? d.data().createdAt
          if (!ca) return false
          const ms = ca?.toDate ? ca.toDate().getTime() : Date.parse(ca)
          return Number.isFinite(ms) && ms >= startOfWeek.getTime()
        })
        .sort((a, b) => {
          const toMs = (d) => {
            const ca = d.data().created_at ?? d.data().createdAt
            if (!ca) return 0
            return ca?.toDate ? ca.toDate().getTime() : (Date.parse(ca) || 0)
          }
          return toMs(b) - toMs(a)
        })
        .slice(0, 10)
      lessonsSnap = { docs: filtered }
    }

    const lessonIds = lessonsSnap.docs.map((d) => d.id)
    const classIds = [
      ...new Set(
        lessonsSnap.docs
          .map((d) => d.data().class_id ?? d.data().classId)
          .filter(Boolean)
      )
    ]
    const teacherIds = [
      ...new Set(
        lessonsSnap.docs
          .map((d) => d.data().teacher_id ?? d.data().teacherId)
          .filter(Boolean)
      )
    ]

    const [attSnakeDocs, attCamelDocs, classesById, teachersById] = await Promise.all([
      queryWhereIn('attendance', 'lesson_id', lessonIds),
      queryWhereIn('attendance', 'lessonId', lessonIds),
      getDocsByIds('classes', classIds),
      getDocsByIds('teachers', teacherIds)
    ])

    const attendanceByLesson = new Map()
    const seenAtt = new Set()
    for (const att of [...attSnakeDocs, ...attCamelDocs]) {
      if (seenAtt.has(att.id)) continue
      seenAtt.add(att.id)
      const ad = att.data()
      const lid = ad.lesson_id ?? ad.lessonId
      if (!lid) continue
      if (!attendanceByLesson.has(lid)) attendanceByLesson.set(lid, [])
      attendanceByLesson.get(lid).push(ad)
    }

    const recentLessons = []
    for (const d of lessonsSnap.docs) {
      const data = d.data()
      const cid = data.class_id ?? data.classId
      const tid = data.teacher_id ?? data.teacherId
      recentLessons.push({
        id: d.id,
        ...data,
        className: (cid && classesById[cid]?.name) || 'Unknown',
        teacherName: tid ? (teachersById[tid]?.name || 'Unknown') : 'Unknown',
        attendance: attendanceByLesson.get(d.id) || []
      })
    }

    res.json({
      totalClasses: 0,
      totalStudents: 0,
      revenueThusFar: 0,
      monthlyRevenue: 0,
      revenueByWeek: [],
      revenueByMonth: [],
      weeklyClassesCount: 0,
      recentLessons
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Telegram lesson reminders + student announcements: long-running Node polls every 5 minutes.
// On Vercel, disable polling; use cron-job.org (or similar) to hit the cron routes.
const TELEGRAM_POLL_MS = 5 * 60 * 1000
if (!process.env.VERCEL) {
  const runRemindersTick = () => {
    try {
      initializeFirebaseAdmin()
    } catch (e) {
      console.error('[telegram reminders] firebase init failed:', e?.message || e)
      return
    }
    if (process.env.TELEGRAM_BOT_TOKEN && process.env.APP_BASE_URL) {
      runTelegramLessonReminders({ db, admin, log: console.log }).catch((e) =>
        console.error('[telegram reminders]', e)
      )
    }
    if (
      process.env.TELEGRAM_LESSON_REMINDER_BOT_TOKEN &&
      process.env.TELEGRAM_LESSON_REMINDER_CHAT_ID
    ) {
      runPreLessonAnnouncementTick({ db, admin, log: console.log }).catch((e) =>
        console.error('[lesson announcements]', e)
      )
    }
  }
  setTimeout(runRemindersTick, 20_000)
  setInterval(runRemindersTick, TELEGRAM_POLL_MS)
}

// Return JSON (not HTML) for unknown paths so the SPA client can show a useful error
// and parse `error` (avoids a useless "Request failed" when the response body is HTML).
app.use((req, res) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl || req.url || ''}` })
})

// Export the Express app so serverless platforms (e.g. Vercel) can invoke it
// without a long-running HTTP server. The Vercel entry point lives at
// `backend/api/index.js`.
export default app

// Only start a real HTTP server when this file is run directly (local dev or
// a container / VPS). On Vercel the file is imported, so `app.listen` is
// skipped.
const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
if (invokedDirectly && !process.env.VERCEL) {
  app.listen(PORT, () => console.log(`Backend running on http://localhost:${PORT}`))
}
