/**
 * Student lesson announcements via a SECOND Telegram bot (admin inbox).
 *
 * Env (do not reuse teacher-bot credentials):
 *   TELEGRAM_LESSON_REMINDER_BOT_TOKEN
 *   TELEGRAM_LESSON_REMINDER_CHAT_ID
 *
 * Existing teacher reminders continue to use TELEGRAM_BOT_TOKEN.
 *
 * Each announcement is two consecutive plain-text Telegram messages:
 *   1) Administrative context
 *   2) Student-facing WhatsApp-ready copy
 */

import {
  formatLessonDateLabel,
  getDateYmdInTZ,
  getNowMinutesInTZ,
  getWeekdayLongInTZ,
  parseTimeToMinutes,
  telegramSendMessageDetailed
} from './telegramLessonReminders.js'

export const ANNOUNCEMENT_SETTINGS_COLLECTION = 'automationSettings'
export const ANNOUNCEMENT_SETTINGS_DOC = 'global'
export const ANNOUNCEMENT_LOG_COLLECTION = 'lessonAnnouncementLogs'

export const MESSAGE_TYPE_PRE = 'pre_lesson'
export const MESSAGE_TYPE_POST = 'post_lesson'

export const DEFAULT_PRE_LESSON_TEMPLATE =
  'Hi everyone! A gentle reminder that we have {subject} tuition tomorrow ({lesson_day}) from {class_time}.\n\n' +
  'Please complete the following homework before class:\n\n' +
  '{previous_homework}\n\n' +
  'See you tomorrow!'

export const DEFAULT_POST_LESSON_TEMPLATE =
  'Hi everyone! Here is the homework for this week.\n\n' +
  '*Topics covered:*\n' +
  '{topics_covered}\n\n' +
  '*Homework:*\n' +
  '{current_homework}\n\n' +
  '*Next lesson:*\n' +
  '{next_lesson_date}, {next_lesson_timing}\n\n' +
  'Please complete your homework before our next lesson. See you!'

const DAY_INDEX = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
]

const NO_HOMEWORK_RE =
  /^(none|n\/?a|no\s*homework|nil|not\s+assigned|no\s+hw|-|—|–)$/i

export function defaultAutomationSettings () {
  return {
    // On by default — no admin UI required for day-before + post-submit sends.
    preLessonEnabled: true,
    postLessonEnabled: true,
    preLessonDaysBefore: 1,
    preLessonSendTime: '08:00',
    postLessonDelayMinutes: 0,
    timezone: 'Asia/Singapore',
    dryRun: false,
    preLessonTemplate: DEFAULT_PRE_LESSON_TEMPLATE,
    postLessonTemplate: DEFAULT_POST_LESSON_TEMPLATE
  }
}

export function getAnnouncementBotCredentials () {
  const token = String(process.env.TELEGRAM_LESSON_REMINDER_BOT_TOKEN || '').trim()
  const chatId = String(process.env.TELEGRAM_LESSON_REMINDER_CHAT_ID || '').trim()
  return { token, chatId }
}

export function preLessonLogId (classId, lessonDate) {
  const safe = String(classId || '').replace(/\//g, '_')
  return `pre_${safe}_${lessonDate}`
}

export function postLessonLogId (lessonId) {
  const safe = String(lessonId || '').replace(/\//g, '_')
  return `post_${safe}`
}

export function classifyHomework (raw) {
  const text = String(raw ?? '').trim()
  if (!text) {
    return { kind: 'missing', text: '' }
  }
  if (NO_HOMEWORK_RE.test(text)) {
    return { kind: 'none', text }
  }
  return { kind: 'assigned', text }
}

export function formatClassTimingFromClass (cls) {
  if (!cls) return ''
  const day = String(cls.day_of_week || cls.dayOfWeek || '').trim()
  const start = String(cls.start_time || cls.startTime || '').trim()
  const end = String(cls.end_time || cls.endTime || '').trim()
  if (day && start && end) return `${day} ${start}-${end}`
  if (start && end) return `${start}-${end}`
  return day || start || ''
}

export function formatClassDayFromClass (cls) {
  return String(cls?.day_of_week || cls?.dayOfWeek || '').trim()
}

export function formatClassTimeRangeFromClass (cls) {
  const start = String(cls?.start_time || cls?.startTime || '').trim()
  const end = String(cls?.end_time || cls?.endTime || '').trim()
  if (start && end) return `${start}-${end}`
  return start || end || ''
}

export function getWhatsappGroupName (cls) {
  const named = String(
    cls?.whatsapp_group_name || cls?.whatsappGroupName || ''
  ).trim()
  if (named) return named
  return String(cls?.name || '').trim() || 'WhatsApp group'
}

/** Add calendar days to a YYYY-MM-DD string (UTC-noon arithmetic). */
export function addDaysYmd (ymd, days) {
  const [y, m, d] = String(ymd || '').split('-').map((x) => parseInt(x, 10))
  if (!y || !m || !d) return ''
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function weekdayLongFromYmd (ymd) {
  const [y, m, d] = String(ymd || '').split('-').map((x) => parseInt(x, 10))
  if (!y || !m || !d) return ''
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return WEEKDAY_NAMES[dt.getUTCDay()] || ''
}

/**
 * Next occurrence of class weekday on/after fromYmd (inclusive).
 */
export function nextScheduleDateYmd (dayOfWeek, fromYmd, skipYmds = new Set()) {
  const target = DAY_INDEX[String(dayOfWeek || '').trim()]
  if (target == null) return ''
  let cursor = String(fromYmd || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cursor)) return ''

  for (let i = 0; i < 56; i++) {
    const wd = weekdayLongFromYmd(cursor)
    if (DAY_INDEX[wd] === target && !skipYmds.has(cursor)) {
      return cursor
    }
    cursor = addDaysYmd(cursor, 1)
  }
  return ''
}

export function buildPreLessonStudentMessage (template, ctx) {
  const homework = classifyHomework(ctx.previousHomework)
  let text = String(template || DEFAULT_PRE_LESSON_TEMPLATE)

  const classTiming = ctx.classTiming || 'the usual time'
  const lessonDay = ctx.lessonDay || ''
  const classTime = ctx.classTime || ''

  text = text
    .replaceAll('{subject}', ctx.subject || 'tuition')
    .replaceAll('{class_timing}', classTiming)
    .replaceAll('{lesson_day}', lessonDay || classTiming)
    .replaceAll('{class_time}', classTime || classTiming)
    .replaceAll('{class_name}', ctx.className || 'class')
    .replaceAll('{lesson_date}', ctx.lessonDateLabel || ctx.lessonDate || '')

  if (homework.kind === 'none') {
    // Drop the homework section entirely.
    text = text.replace(
      /\n*Please complete the following homework before class:\s*\n+\{previous_homework\}\s*/gi,
      '\n\n'
    )
    text = text.replaceAll('{previous_homework}', '')
  } else if (homework.kind === 'missing') {
    text = text.replaceAll('{previous_homework}', '')
    text = text.replace(
      /\n*Please complete the following homework before class:\s*\n+/gi,
      '\n\n'
    )
  } else {
    text = text.replaceAll('{previous_homework}', homework.text)
  }

  return text.replace(/\n{3,}/g, '\n\n').trim()
}

export function buildPostLessonStudentMessage (template, ctx) {
  const homework = classifyHomework(ctx.currentHomework)
  let text = String(template || DEFAULT_POST_LESSON_TEMPLATE)

  text = text
    .replaceAll('{topics_covered}', ctx.topicsCovered || '—')
    .replaceAll('{class_name}', ctx.className || 'class')
    .replaceAll('{subject}', ctx.subject || '')
    .replaceAll('{next_lesson_date}', ctx.nextLessonDateLabel || ctx.nextLessonDate || 'TBC')
    .replaceAll('{next_lesson_timing}', ctx.nextLessonTiming || 'TBC')

  if (homework.kind === 'none') {
    text = text.replace(
      /\n*\*?Homework:?\*?\s*\n+\{current_homework\}\s*/gi,
      '\n\n'
    )
    text = text.replaceAll('{current_homework}', '')
  } else if (homework.kind === 'missing') {
    text = text.replaceAll('{current_homework}', '—')
  } else {
    text = text.replaceAll('{current_homework}', homework.text)
  }

  return text.replace(/\n{3,}/g, '\n\n').trim()
}

export function buildAdminContextMessage ({
  messageType,
  className,
  whatsappGroupName,
  lessonDate,
  lessonDateLabel,
  flags = []
}) {
  const title =
    messageType === MESSAGE_TYPE_POST
      ? 'Post-Lesson Announcement'
      : 'Pre-Lesson Reminder'
  const lines = [
    title,
    `Class: ${className || '—'}`,
    `WhatsApp group: ${whatsappGroupName || '—'}`,
    `Lesson date: ${lessonDateLabel || lessonDate || '—'}`
  ]
  if (flags.length) {
    lines.push('')
    lines.push('Review flags:')
    for (const f of flags) lines.push(`- ${f}`)
  }
  lines.push('')
  lines.push('(Next message is the student-facing copy for WhatsApp.)')
  return lines.join('\n')
}

export async function loadAutomationSettings (db) {
  const defaults = defaultAutomationSettings()
  try {
    const snap = await db
      .collection(ANNOUNCEMENT_SETTINGS_COLLECTION)
      .doc(ANNOUNCEMENT_SETTINGS_DOC)
      .get()
    if (!snap.exists) return { ...defaults }
    const data = snap.data() || {}
    return {
      ...defaults,
      ...data,
      preLessonEnabled: data.preLessonEnabled === true,
      postLessonEnabled: data.postLessonEnabled === true,
      dryRun: data.dryRun === true,
      preLessonDaysBefore: Number.isFinite(Number(data.preLessonDaysBefore))
        ? Math.max(0, Math.min(14, Number(data.preLessonDaysBefore)))
        : defaults.preLessonDaysBefore,
      postLessonDelayMinutes: Number.isFinite(Number(data.postLessonDelayMinutes))
        ? Math.max(0, Math.min(24 * 60, Number(data.postLessonDelayMinutes)))
        : defaults.postLessonDelayMinutes,
      preLessonSendTime:
        String(data.preLessonSendTime || defaults.preLessonSendTime).trim() ||
        defaults.preLessonSendTime,
      timezone:
        String(data.timezone || defaults.timezone).trim() || defaults.timezone,
      preLessonTemplate:
        String(data.preLessonTemplate || '').trim() ||
        defaults.preLessonTemplate,
      postLessonTemplate:
        String(data.postLessonTemplate || '').trim() ||
        defaults.postLessonTemplate
    }
  } catch (e) {
    console.error('[lesson announcements] load settings failed:', e?.message || e)
    return { ...defaults }
  }
}

export function resolveClassAutomationEnabled (cls, settings, type) {
  const overrides = cls?.automation_overrides || cls?.automationOverrides || {}
  if (type === MESSAGE_TYPE_PRE) {
    if (overrides.preLessonEnabled === true || overrides.pre_lesson_enabled === true) {
      return true
    }
    if (overrides.preLessonEnabled === false || overrides.pre_lesson_enabled === false) {
      return false
    }
    if (cls?.automation_pre_lesson_enabled === true) return true
    if (cls?.automation_pre_lesson_enabled === false) return false
    return settings.preLessonEnabled === true
  }
  if (overrides.postLessonEnabled === true || overrides.post_lesson_enabled === true) {
    return true
  }
  if (overrides.postLessonEnabled === false || overrides.post_lesson_enabled === false) {
    return false
  }
  if (cls?.automation_post_lesson_enabled === true) return true
  if (cls?.automation_post_lesson_enabled === false) return false
  return settings.postLessonEnabled === true
}

async function fetchMissedDatesForClass (db, classId) {
  const skipped = new Set()
  try {
    const snap = await db
      .collection('lessons')
      .where('class_id', '==', classId)
      .get()
    for (const d of snap.docs) {
      const data = d.data() || {}
      const type = String(data.lesson_type || data.lessonType || '').toLowerCase()
      const status = String(data.status || '').toLowerCase()
      const ymd = String(data.lesson_date || data.lessonDate || '').slice(0, 10)
      if (!ymd) continue
      if (
        type === 'missed' ||
        type === 'rescheduled' ||
        status === 'missed' ||
        status === 'cancelled' ||
        status === 'rescheduled'
      ) {
        skipped.add(ymd)
      }
    }
  } catch (e) {
    console.warn('[lesson announcements] missed-date query failed:', e?.message || e)
  }
  return skipped
}

async function fetchLatestCompletedLesson (db, classId, beforeYmd) {
  try {
    const snap = await db
      .collection('lessons')
      .where('class_id', '==', classId)
      .get()
    const rows = []
    for (const d of snap.docs) {
      const data = d.data() || {}
      const type = String(data.lesson_type || data.lessonType || '').toLowerCase()
      const status = String(data.status || '').toLowerCase()
      if (
        type === 'missed' ||
        type === 'rescheduled' ||
        status === 'missed' ||
        status === 'cancelled' ||
        status === 'rescheduled'
      ) {
        continue
      }
      const ymd = String(data.lesson_date || data.lessonDate || '').slice(0, 10)
      if (!ymd || (beforeYmd && ymd >= beforeYmd)) continue
      rows.push({ id: d.id, ...data, _ymd: ymd })
    }
    rows.sort((a, b) => {
      if (a._ymd !== b._ymd) return a._ymd < b._ymd ? 1 : -1
      return 0
    })
    return rows[0] || null
  } catch (e) {
    console.warn('[lesson announcements] latest lesson query failed:', e?.message || e)
    return null
  }
}

async function lessonCompletedOnDate (db, classId, ymd) {
  try {
    const snap = await db
      .collection('lessons')
      .where('class_id', '==', classId)
      .where('lesson_date', '==', ymd)
      .limit(5)
      .get()
    for (const d of snap.docs) {
      const data = d.data() || {}
      const type = String(data.lesson_type || data.lessonType || '').toLowerCase()
      const status = String(data.status || '').toLowerCase()
      if (
        type === 'missed' ||
        type === 'rescheduled' ||
        status === 'missed' ||
        status === 'cancelled' ||
        status === 'rescheduled'
      ) {
        continue
      }
      return true
    }
    return false
  } catch (_) {
    return false
  }
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Deliver admin + student Telegram pair. Retries only failed half when practical.
 * Sequential — never interleaves with other classes in the same caller loop.
 */
export async function deliverAnnouncementPair ({
  token,
  chatId,
  adminMessage,
  studentMessage,
  dryRun = false,
  existingTelegram = null
}) {
  const telegram = {
    admin: {
      messageId: existingTelegram?.admin?.messageId ?? null,
      status: existingTelegram?.admin?.status || 'pending',
      error: existingTelegram?.admin?.error || null,
      sentAt: existingTelegram?.admin?.sentAt || null
    },
    student: {
      messageId: existingTelegram?.student?.messageId ?? null,
      status: existingTelegram?.student?.status || 'pending',
      error: existingTelegram?.student?.error || null,
      sentAt: existingTelegram?.student?.sentAt || null
    }
  }

  if (dryRun) {
    telegram.admin.status = 'dry_run'
    telegram.student.status = 'dry_run'
    return { dryRun: true, telegram, overallStatus: 'dry_run' }
  }

  if (!token || !chatId) {
    const err = 'TELEGRAM_LESSON_REMINDER_BOT_TOKEN or CHAT_ID missing'
    if (telegram.admin.status !== 'sent') {
      telegram.admin.status = 'failed'
      telegram.admin.error = err
    }
    if (telegram.student.status !== 'sent') {
      telegram.student.status = 'failed'
      telegram.student.error = err
    }
    return { dryRun: false, telegram, overallStatus: 'failed' }
  }

  const needAdmin = telegram.admin.status !== 'sent'
  const needStudent = telegram.student.status !== 'sent'

  if (needAdmin) {
    const r = await telegramSendMessageDetailed(token, chatId, adminMessage)
    if (r.ok) {
      telegram.admin = {
        messageId: r.messageId,
        status: 'sent',
        error: null,
        sentAt: new Date().toISOString()
      }
    } else {
      telegram.admin = {
        messageId: null,
        status: 'failed',
        error: r.error || 'admin send failed',
        sentAt: null
      }
    }
    // Brief pause so Telegram ordering stays sequential before student copy.
    await sleep(350)
  }

  if (needStudent && telegram.admin.status === 'sent') {
    const r = await telegramSendMessageDetailed(token, chatId, studentMessage)
    if (r.ok) {
      telegram.student = {
        messageId: r.messageId,
        status: 'sent',
        error: null,
        sentAt: new Date().toISOString()
      }
    } else {
      telegram.student = {
        messageId: null,
        status: 'failed',
        error: r.error || 'student send failed',
        sentAt: null
      }
    }
  } else if (needStudent && telegram.admin.status !== 'sent') {
    telegram.student.status = 'pending'
    telegram.student.error = 'Waiting for admin message delivery'
  }

  const a = telegram.admin.status
  const s = telegram.student.status
  let overallStatus = 'failed'
  if (a === 'sent' && s === 'sent') overallStatus = 'sent'
  else if (a === 'sent' || s === 'sent') overallStatus = 'partial'
  else if (a === 'dry_run' && s === 'dry_run') overallStatus = 'dry_run'

  return { dryRun: false, telegram, overallStatus }
}

async function claimOrLoadLog (db, admin, logId, baseFields) {
  const ref = db.collection(ANNOUNCEMENT_LOG_COLLECTION).doc(logId)
  try {
    await ref.create({
      ...baseFields,
      status: 'pending',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    })
    return { ref, created: true, data: { ...baseFields, status: 'pending' } }
  } catch (e) {
    const code = e?.code
    // Already-exists → load existing (dedupe)
    if (code === 6 || code === 'already-exists' || /ALREADY_EXISTS/i.test(String(e?.message || ''))) {
      const snap = await ref.get()
      return { ref, created: false, data: snap.exists ? snap.data() : null }
    }
    throw e
  }
}

function shouldSkipExistingLog (data) {
  if (!data) return false
  const status = String(data.status || '')
  if (status === 'sent' || status === 'dry_run') return true
  // partial with both eventually handled by retry — allow retry if not fully sent
  if (status === 'sent') return true
  const adminSent = data.telegram?.admin?.status === 'sent'
  const studentSent = data.telegram?.student?.status === 'sent'
  if (adminSent && studentSent) return true
  return false
}

export async function persistLogDelivery (ref, admin, payload) {
  await ref.set(
    {
      ...payload,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      telegramDeliveredAt:
        payload.status === 'sent' || payload.status === 'partial'
          ? admin.firestore.FieldValue.serverTimestamp()
          : payload.telegramDeliveredAt ?? null
    },
    { merge: true }
  )
}

/**
 * Generate + deliver a pre-lesson announcement for one class/date.
 */
export async function sendPreLessonAnnouncement ({
  db,
  admin,
  classId,
  classData,
  lessonDate,
  settings,
  force = false,
  dryRunOverride = null
}) {
  const tz = settings.timezone || 'Asia/Singapore'
  const dryRun =
    dryRunOverride != null ? Boolean(dryRunOverride) : settings.dryRun === true
  const logId = preLessonLogId(classId, lessonDate)
  const className = classData.name || 'Class'
  const subject = classData.subject || ''
  const classTiming = formatClassTimingFromClass(classData)
  const whatsappGroupName = getWhatsappGroupName(classData)
  const lessonDateLabel = formatLessonDateLabel(lessonDate, tz)

  const todayYmd = getDateYmdInTZ(new Date(), tz)
  if (!force && lessonDate <= todayYmd) {
    return { skipped: true, reason: 'stale_lesson_date', logId }
  }

  const missed = await fetchMissedDatesForClass(db, classId)
  if (!force && missed.has(lessonDate)) {
    return { skipped: true, reason: 'cancelled_or_missed', logId }
  }

  try {
    const { loadScheduleSettings, collectBreakYmds } = await import('./scheduleBreaks.js')
    const schedule = await loadScheduleSettings(db)
    if (!force && collectBreakYmds(schedule.breaks).has(lessonDate)) {
      return { skipped: true, reason: 'schedule_break', logId }
    }
  } catch (_) {
    /* ignore break lookup failures */
  }

  if (!force && (await lessonCompletedOnDate(db, classId, lessonDate))) {
    return { skipped: true, reason: 'lesson_already_completed', logId }
  }

  const latest = await fetchLatestCompletedLesson(db, classId, lessonDate)
  const previousHomework = latest
    ? String(latest.homework || '').trim()
    : ''
  const homeworkInfo = classifyHomework(previousHomework)
  const flags = []
  if (homeworkInfo.kind === 'missing') {
    flags.push('Previous homework missing — review before sharing to WhatsApp')
  }
  if (!whatsappGroupName || whatsappGroupName === 'WhatsApp group') {
    flags.push('WhatsApp group name not configured on class')
  }

  const lessonDay = formatClassDayFromClass(classData)
  const classTime = formatClassTimeRangeFromClass(classData)
  const studentMessage = buildPreLessonStudentMessage(settings.preLessonTemplate, {
    subject,
    classTiming,
    lessonDay,
    classTime,
    className,
    lessonDate,
    lessonDateLabel,
    previousHomework
  })
  const adminMessage = buildAdminContextMessage({
    messageType: MESSAGE_TYPE_PRE,
    className,
    whatsappGroupName,
    lessonDate,
    lessonDateLabel,
    flags
  })

  const baseFields = {
    messageType: MESSAGE_TYPE_PRE,
    classId,
    className,
    lessonId: latest?.id || null,
    lessonDate,
    whatsappGroupName,
    adminMessage,
    studentMessage,
    scheduledAt: new Date().toISOString(),
    dryRun,
    flags,
    reviewRequired: flags.length > 0
  }

  const { ref, created, data } = await claimOrLoadLog(db, admin, logId, baseFields)
  if (!force && !created && shouldSkipExistingLog(data)) {
    return { skipped: true, reason: 'already_sent', logId, status: data?.status }
  }

  // Allow retry of partial/failed; regenerate content on force/regenerate.
  const existingTelegram = !created && !force ? data?.telegram : null
  const { token, chatId } = getAnnouncementBotCredentials()
  const delivery = await deliverAnnouncementPair({
    token,
    chatId,
    adminMessage: force || created ? adminMessage : data?.adminMessage || adminMessage,
    studentMessage:
      force || created ? studentMessage : data?.studentMessage || studentMessage,
    dryRun,
    existingTelegram
  })

  await persistLogDelivery(ref, admin, {
    ...baseFields,
    adminMessage: force || created ? adminMessage : data?.adminMessage || adminMessage,
    studentMessage:
      force || created ? studentMessage : data?.studentMessage || studentMessage,
    status: delivery.overallStatus,
    telegram: delivery.telegram,
    errorDetails:
      delivery.overallStatus === 'failed' || delivery.overallStatus === 'partial'
        ? {
            admin: delivery.telegram.admin.error,
            student: delivery.telegram.student.error
          }
        : null
  })

  return {
    skipped: false,
    logId,
    status: delivery.overallStatus,
    dryRun
  }
}

/**
 * Generate + deliver a post-lesson announcement for a submitted lesson.
 * Never throws to callers — logs failures only.
 */
export async function sendPostLessonAnnouncement ({
  db,
  admin,
  lessonId,
  lessonData,
  classData,
  settings,
  force = false,
  dryRunOverride = null
}) {
  try {
    const type = String(lessonData?.lesson_type || lessonData?.lessonType || '').toLowerCase()
    const status = String(lessonData?.status || '').toLowerCase()
    if (
      type === 'missed' ||
      type === 'rescheduled' ||
      status === 'missed' ||
      status === 'cancelled' ||
      status === 'rescheduled'
    ) {
      return { skipped: true, reason: 'missed_lesson' }
    }

    const tz = settings.timezone || 'Asia/Singapore'
    const dryRun =
      dryRunOverride != null ? Boolean(dryRunOverride) : settings.dryRun === true
    const logId = postLessonLogId(lessonId)
    const classId = lessonData.class_id || lessonData.classId || ''
    const className =
      classData?.name || lessonData.class_name || lessonData.className || 'Class'
    const subject = classData?.subject || ''
    const whatsappGroupName = getWhatsappGroupName(classData || {})
    const lessonDate = String(
      lessonData.lesson_date || lessonData.lessonDate || ''
    ).slice(0, 10)
    const lessonDateLabel = formatLessonDateLabel(lessonDate, tz)
    const topicsCovered = String(lessonData.description || '').trim()
    const currentHomework = String(lessonData.homework || '').trim()
    const homeworkInfo = classifyHomework(currentHomework)

    const missed = classId
      ? await fetchMissedDatesForClass(db, classId)
      : new Set()
    try {
      const { loadScheduleSettings, collectBreakYmds } = await import('./scheduleBreaks.js')
      const schedule = await loadScheduleSettings(db)
      for (const ymd of collectBreakYmds(schedule.breaks)) missed.add(ymd)
    } catch (_) {
      /* ignore */
    }
    const dayOfWeek = classData?.day_of_week || classData?.dayOfWeek || ''
    const nextFrom = addDaysYmd(lessonDate, 1) || lessonDate
    const nextLessonDate = nextScheduleDateYmd(dayOfWeek, nextFrom, missed)
    const nextLessonDateLabel = nextLessonDate
      ? formatLessonDateLabel(nextLessonDate, tz)
      : 'TBC'
    const nextLessonTiming = formatClassTimingFromClass(classData)

    const flags = []
    if (homeworkInfo.kind === 'missing') {
      flags.push('Homework missing on submitted lesson — review before sharing')
    }
    if (!topicsCovered) {
      flags.push('Topics covered (description) empty — review before sharing')
    }
    if (!nextLessonDate) {
      flags.push('Could not resolve next scheduled lesson date')
    }

    const studentMessage = buildPostLessonStudentMessage(settings.postLessonTemplate, {
      topicsCovered: topicsCovered || '—',
      currentHomework,
      nextLessonDate,
      nextLessonDateLabel,
      nextLessonTiming,
      className,
      subject
    })
    const adminMessage = buildAdminContextMessage({
      messageType: MESSAGE_TYPE_POST,
      className,
      whatsappGroupName,
      lessonDate,
      lessonDateLabel,
      flags
    })

    const baseFields = {
      messageType: MESSAGE_TYPE_POST,
      classId,
      className,
      lessonId,
      lessonDate,
      whatsappGroupName,
      adminMessage,
      studentMessage,
      scheduledAt: new Date().toISOString(),
      dryRun,
      flags,
      reviewRequired: flags.length > 0,
      nextLessonDate,
      nextLessonTiming
    }

    const { ref, created, data } = await claimOrLoadLog(db, admin, logId, baseFields)
    if (!force && !created && shouldSkipExistingLog(data)) {
      return { skipped: true, reason: 'already_sent', logId, status: data?.status }
    }

    const existingTelegram = !created && !force ? data?.telegram : null
    const { token, chatId } = getAnnouncementBotCredentials()
    const delivery = await deliverAnnouncementPair({
      token,
      chatId,
      adminMessage: force || created ? adminMessage : data?.adminMessage || adminMessage,
      studentMessage:
        force || created ? studentMessage : data?.studentMessage || studentMessage,
      dryRun,
      existingTelegram
    })

    await persistLogDelivery(ref, admin, {
      ...baseFields,
      adminMessage: force || created ? adminMessage : data?.adminMessage || adminMessage,
      studentMessage:
        force || created ? studentMessage : data?.studentMessage || studentMessage,
      status: delivery.overallStatus,
      telegram: delivery.telegram,
      errorDetails:
        delivery.overallStatus === 'failed' || delivery.overallStatus === 'partial'
          ? {
              admin: delivery.telegram.admin.error,
              student: delivery.telegram.student.error
            }
          : null
    })

    return {
      skipped: false,
      logId,
      status: delivery.overallStatus,
      dryRun
    }
  } catch (e) {
    console.error('[lesson announcements] post-lesson failed:', e?.message || e)
    return { skipped: false, error: e?.message || 'post-lesson failed' }
  }
}

/**
 * Fire-and-forget post-lesson hook. Never rejects.
 */
export function enqueuePostLessonAnnouncement (args) {
  const delayMs = Math.max(0, Number(args.delayMinutes || 0) * 60 * 1000)
  const run = () =>
    sendPostLessonAnnouncement(args).catch((e) => {
      console.error('[lesson announcements] void post failed:', e?.message || e)
    })
  setTimeout(run, delayMs)
}

/**
 * Cron/tick: send pre-lesson reminders when local time matches configured send time.
 */
export async function runPreLessonAnnouncementTick ({
  db,
  admin,
  log = () => {},
  now = new Date(),
  dryRunOverride = null
}) {
  const settings = await loadAutomationSettings(db)
  const tz = settings.timezone || 'Asia/Singapore'
  const dryRun =
    dryRunOverride != null ? Boolean(dryRunOverride) : settings.dryRun === true

  log('[lesson announcements] pre-tick env:', {
    TELEGRAM_LESSON_REMINDER_BOT_TOKEN_present: Boolean(
      process.env.TELEGRAM_LESSON_REMINDER_BOT_TOKEN
    ),
    TELEGRAM_LESSON_REMINDER_CHAT_ID_present: Boolean(
      process.env.TELEGRAM_LESSON_REMINDER_CHAT_ID
    ),
    timezone: tz,
    preLessonEnabled: settings.preLessonEnabled,
    dryRun
  })

  // Global kill-switch: still allow forced per-class overrides that are explicitly true.
  const sendTimeMinutes = parseTimeToMinutes(settings.preLessonSendTime)
  if (sendTimeMinutes == null) {
    log('[lesson announcements] invalid preLessonSendTime', settings.preLessonSendTime)
    return { sent: 0, skipped: 0, errors: 0 }
  }

  const nowMinutes = getNowMinutesInTZ(now, tz)
  // 5-minute poll window: fire when current time is within [sendTime, sendTime+5)
  if (nowMinutes < sendTimeMinutes || nowMinutes >= sendTimeMinutes + 5) {
    return { sent: 0, skipped: 0, errors: 0, outsideWindow: true }
  }

  const todayYmd = getDateYmdInTZ(now, tz)
  const targetYmd = addDaysYmd(todayYmd, settings.preLessonDaysBefore)
  const targetWeekday = weekdayLongFromYmd(targetYmd)

  let breakYmds = new Set()
  try {
    const { loadScheduleSettings, collectBreakYmds } = await import('./scheduleBreaks.js')
    const schedule = await loadScheduleSettings(db)
    breakYmds = collectBreakYmds(schedule.breaks)
  } catch (e) {
    console.warn('[lesson announcements] schedule breaks load failed:', e?.message || e)
  }

  if (breakYmds.has(targetYmd)) {
    log(`[lesson announcements] target ${targetYmd} is a schedule break — skipping pre-lesson sends`)
    return { sent: 0, skipped: 0, errors: 0, targetYmd, dryRun, onBreak: true }
  }

  const classesSnap = await db.collection('classes').get()
  let sent = 0
  let skipped = 0
  let errors = 0

  for (const doc of classesSnap.docs) {
    const c = doc.data() || {}
    if (c.active === false) {
      skipped++
      continue
    }
    const classType = String(c.class_type || c.classType || '').toLowerCase()
    if (classType === 'adhoc' || classType === 'makeup') {
      skipped++
      continue
    }
    const day = c.day_of_week || c.dayOfWeek
    if (day !== targetWeekday) continue

    if (!resolveClassAutomationEnabled(c, settings, MESSAGE_TYPE_PRE)) {
      skipped++
      continue
    }

    try {
      const result = await sendPreLessonAnnouncement({
        db,
        admin,
        classId: doc.id,
        classData: c,
        lessonDate: targetYmd,
        settings,
        dryRunOverride: dryRun
      })
      if (result.skipped) {
        skipped++
        log(`[lesson announcements] pre skip ${doc.id} ${targetYmd}: ${result.reason}`)
      } else if (result.status === 'sent' || result.status === 'dry_run' || result.status === 'partial') {
        sent++
        log(`[lesson announcements] pre ${result.status}: ${doc.id} ${targetYmd}`)
      } else {
        errors++
        log(`[lesson announcements] pre failed: ${doc.id} ${targetYmd}`)
      }
    } catch (e) {
      errors++
      console.error('[lesson announcements] pre error', doc.id, e)
    }
  }

  return { sent, skipped, errors, targetYmd, dryRun }
}

/**
 * Preview generators (no send) for admin UI / dry-run tooling.
 */
export async function previewPreLessonAnnouncement ({
  db,
  classId,
  classData,
  lessonDate,
  settings
}) {
  const tz = settings.timezone || 'Asia/Singapore'
  const latest = await fetchLatestCompletedLesson(db, classId, lessonDate)
  const previousHomework = latest ? String(latest.homework || '').trim() : ''
  const homeworkInfo = classifyHomework(previousHomework)
  const flags = []
  if (homeworkInfo.kind === 'missing') {
    flags.push('Previous homework missing — review before sharing to WhatsApp')
  }
  const className = classData.name || 'Class'
  const studentMessage = buildPreLessonStudentMessage(settings.preLessonTemplate, {
    subject: classData.subject || '',
    classTiming: formatClassTimingFromClass(classData),
    lessonDay: formatClassDayFromClass(classData),
    classTime: formatClassTimeRangeFromClass(classData),
    className,
    lessonDate,
    lessonDateLabel: formatLessonDateLabel(lessonDate, tz),
    previousHomework
  })
  const adminMessage = buildAdminContextMessage({
    messageType: MESSAGE_TYPE_PRE,
    className,
    whatsappGroupName: getWhatsappGroupName(classData),
    lessonDate,
    lessonDateLabel: formatLessonDateLabel(lessonDate, tz),
    flags
  })
  return {
    messageType: MESSAGE_TYPE_PRE,
    adminMessage,
    studentMessage,
    flags,
    previousHomeworkKind: homeworkInfo.kind,
    latestLessonId: latest?.id || null
  }
}

export async function sendTestAnnouncementNotification ({ db, admin }) {
  const { token, chatId } = getAnnouncementBotCredentials()
  const settings = await loadAutomationSettings(db)
  const adminMessage = buildAdminContextMessage({
    messageType: MESSAGE_TYPE_PRE,
    className: 'Test Class',
    whatsappGroupName: 'Test WhatsApp Group',
    lessonDate: getDateYmdInTZ(new Date(), settings.timezone),
    lessonDateLabel: formatLessonDateLabel(
      getDateYmdInTZ(new Date(), settings.timezone),
      settings.timezone
    ),
    flags: ['This is a test notification from Automation settings']
  })
  const studentMessage =
    'Hi everyone! This is a *test* student-facing announcement.\n\n' +
    'If you can read this in Telegram, copy/paste into WhatsApp should keep the asterisks for bold.\n\n' +
    'See you!'

  const delivery = await deliverAnnouncementPair({
    token,
    chatId,
    adminMessage,
    studentMessage,
    dryRun: false
  })

  // Optional audit row (non-deterministic test id)
  try {
    const id = `test_${Date.now()}`
    await db.collection(ANNOUNCEMENT_LOG_COLLECTION).doc(id).set({
      messageType: 'test',
      classId: null,
      className: 'Test Class',
      lessonId: null,
      lessonDate: getDateYmdInTZ(new Date(), settings.timezone),
      whatsappGroupName: 'Test WhatsApp Group',
      adminMessage,
      studentMessage,
      status: delivery.overallStatus,
      telegram: delivery.telegram,
      dryRun: false,
      scheduledAt: new Date().toISOString(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    })
  } catch (_) { /* non-fatal */ }

  return delivery
}

export async function regenerateAndResendLog ({
  db,
  admin,
  logId,
  dryRun = false
}) {
  const ref = db.collection(ANNOUNCEMENT_LOG_COLLECTION).doc(logId)
  const snap = await ref.get()
  if (!snap.exists) return { error: 'Not found' }
  const data = snap.data() || {}
  const settings = await loadAutomationSettings(db)

  if (data.messageType === MESSAGE_TYPE_PRE) {
    const classDoc = await db.collection('classes').doc(data.classId).get()
    if (!classDoc.exists) return { error: 'Class not found' }
    return sendPreLessonAnnouncement({
      db,
      admin,
      classId: data.classId,
      classData: classDoc.data(),
      lessonDate: data.lessonDate,
      settings,
      force: true,
      dryRunOverride: dryRun
    })
  }

  if (data.messageType === MESSAGE_TYPE_POST) {
    const lessonDoc = await db.collection('lessons').doc(data.lessonId).get()
    if (!lessonDoc.exists) return { error: 'Lesson not found' }
    const lessonData = { id: lessonDoc.id, ...lessonDoc.data() }
    const classId = lessonData.class_id || lessonData.classId
    const classDoc = classId
      ? await db.collection('classes').doc(classId).get()
      : null
    return sendPostLessonAnnouncement({
      db,
      admin,
      lessonId: lessonDoc.id,
      lessonData,
      classData: classDoc?.exists ? classDoc.data() : {},
      settings,
      force: true,
      dryRunOverride: dryRun
    })
  }

  // Retry failed halves only for generic/test logs
  const { token, chatId } = getAnnouncementBotCredentials()
  const delivery = await deliverAnnouncementPair({
    token,
    chatId,
    adminMessage: data.adminMessage || '',
    studentMessage: data.studentMessage || '',
    dryRun,
    existingTelegram: data.telegram
  })
  await persistLogDelivery(ref, admin, {
    status: delivery.overallStatus,
    telegram: delivery.telegram,
    dryRun,
    errorDetails:
      delivery.overallStatus === 'failed' || delivery.overallStatus === 'partial'
        ? {
            admin: delivery.telegram.admin.error,
            student: delivery.telegram.student.error
          }
        : null
  })
  return { skipped: false, logId, status: delivery.overallStatus, dryRun }
}
