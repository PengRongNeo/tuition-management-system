import {
  formatAnnouncementHourlyRate,
  findNonStandardFeeArrangements,
  getStudentLevelLabel,
  isAnnouncementLevelSupported
} from '../constants/announcementRates.js'
import { STUDENT_STATUS } from '../constants/studentStatus.js'
import {
  buildClassByIdMap,
  findScheduleWarnings,
  formatScheduleEntries,
  formatStudentsScheduleText,
  getStudentScheduleEntries,
  messageUsesStudentSchedule
} from './studentSchedule.js'

export function normalizeWhatsappPhone(contact) {
  if (!contact) return ''
  let digits = String(contact).replace(/\D/g, '')
  if (!digits) return ''
  // Already internationally prefixed.
  if (digits.startsWith('65') && digits.length >= 10) return digits
  // Local SG mobile/landline (8 digits) -> prefix 65.
  if (digits.length === 8) return `65${digits}`
  return digits
}

export function studentHasWhatsappContact(student) {
  return !!normalizeWhatsappPhone(
    student?.parent_contact || student?.parentContact
  )
}

export function formatStudentNamesForMessage(names) {
  const clean = (names || []).map((n) => String(n || '').trim()).filter(Boolean)
  if (clean.length === 0) return 'your child'
  if (clean.length === 1) return clean[0]
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`
}

export function isGraduatedStudent(student) {
  if (!student) return false
  return String(student.status || '').toLowerCase() === STUDENT_STATUS.GRADUATED
}

export function messageUsesStudentLevel(template) {
  return String(template || '').includes('{student_level}')
}

export function messageUsesHourlyRate(template) {
  return String(template || '').includes('{hourly_rate}')
}

export function messageUsesPerStudentDetails(template) {
  const text = String(template || '')
  return (
    messageUsesStudentSchedule(text) ||
    messageUsesStudentLevel(text) ||
    messageUsesHourlyRate(text)
  )
}

function buildPerStudentDetailBlock(student, classById) {
  const name = student?.name || 'Student'
  const level = getStudentLevelLabel(student)
  const rateLabel = formatAnnouncementHourlyRate(student?.level)
  const schedule = formatScheduleEntries(
    getStudentScheduleEntries(student, classById)
  )
  const lines = [
    `*${name} — ${level}*`,
    `Tuition rate: ${rateLabel}/hour`
  ]
  if (schedule) lines.push(schedule)
  return lines.join('\n')
}

export function formatSiblingDetailBlocks(students, classById) {
  return (students || [])
    .filter(Boolean)
    .map((s) => buildPerStudentDetailBlock(s, classById))
    .join('\n\n')
}

/**
 * Personalize a parent message template.
 * @param {string} template
 * @param {{ parentName?: string, students?: object[], studentNames?: string[]|string, classById?: Map|object }} options
 */
export function personalizeParentMessage(template, options = {}) {
  const {
    parentName = 'Parent',
    students = [],
    studentNames,
    classById
  } = options

  const studentList = Array.isArray(students) ? students.filter(Boolean) : []
  const namesText = studentNames
    ? Array.isArray(studentNames)
      ? formatStudentNamesForMessage(studentNames)
      : String(studentNames || '').trim() || 'your child'
    : formatStudentNamesForMessage(studentList.map((s) => s.name || 'Student'))

  let text = String(template || '')
  const multi = studentList.length > 1

  if (multi && messageUsesPerStudentDetails(text)) {
    // Drop single-student progression / rate sentence — siblings get per-child blocks.
    text = text.replace(
      /\n*As \{student_name\} progresses to \{student_level\}[\s\S]*?(?=\n\n|\n(?=[A-Z*])|$)/gi,
      '\n\n'
    )
    // Drop shared schedule headers so each child is named in their own block.
    text = text.replace(
      /\*?\{student_name\}(?:'s|’s)?\s+Class\s+Schedule\*?\s*\n+/gi,
      ''
    )
    text = text.replace(
      /\*?\{student_name\}(?:'s|’s)?\s+Schedule\*?\s*\n+/gi,
      ''
    )

    const detailBlocks = formatSiblingDetailBlocks(studentList, classById)
    if (text.includes('{student_schedule}')) {
      text = text.replaceAll('{student_schedule}', detailBlocks)
    } else {
      text = `${text.trim()}\n\n${detailBlocks}`
    }
    // Any remaining per-student tokens should not invent a combined rate/level.
    text = text.replaceAll('{student_level}', 'N/A')
    text = text.replaceAll('{hourly_rate}', 'N/A')
  } else {
    const only = studentList[0]
    const levelLabel = only ? getStudentLevelLabel(only) : 'N/A'
    const rateLabel = only ? formatAnnouncementHourlyRate(only.level) : 'N/A'
    const scheduleText = formatStudentsScheduleText(studentList, classById)
    text = text
      .replaceAll('{student_level}', levelLabel)
      .replaceAll('{hourly_rate}', rateLabel)
      .replaceAll('{student_schedule}', scheduleText)
  }

  text = text
    .replaceAll('{parent_name}', parentName || 'Parent')
    .replaceAll('{student_name}', namesText)

  // Never leave known placeholders unresolved.
  text = text
    .replaceAll('{parent_name}', parentName || 'Parent')
    .replaceAll('{student_name}', namesText)
    .replaceAll('{student_level}', 'N/A')
    .replaceAll('{hourly_rate}', 'N/A')
    .replaceAll('{student_schedule}', '')

  return sanitizeWhatsappText(text.replace(/\n{3,}/g, '\n\n').trim())
}

/**
 * Group selected students by parent phone and build WhatsApp queue items.
 * @param {Array<object>} students
 * @param {string} template
 * @param {Map|Array|object} [classesOrMap]
 */
export function buildParentWhatsappQueue(students, template, classesOrMap) {
  const classById =
    classesOrMap instanceof Map
      ? classesOrMap
      : buildClassByIdMap(
          Array.isArray(classesOrMap)
            ? classesOrMap
            : Object.values(classesOrMap || {})
        )

  const byPhone = new Map()

  for (const s of students || []) {
    const phone = normalizeWhatsappPhone(s.parent_contact || s.parentContact)
    if (!phone) continue
    const parentName = s.parent_name || s.parentName || 'Parent'
    const displayContact = s.parent_contact || s.parentContact || phone
    let entry = byPhone.get(phone)
    if (!entry) {
      entry = {
        phone,
        parentName,
        displayContact,
        students: []
      }
      byPhone.set(phone, entry)
    }
    entry.students.push(s)
    if (parentName && parentName !== 'Parent') {
      entry.parentName = parentName
    }
  }

  const messageTemplate = String(template || '').trim()
  return [...byPhone.values()].map((entry) => {
    const studentNamesList = entry.students.map((s) => s.name || 'Student')
    const studentNames = formatStudentNamesForMessage(studentNamesList)
    return {
      phone: entry.phone,
      parentName: entry.parentName,
      displayContact: entry.displayContact,
      students: entry.students,
      studentNames,
      message: personalizeParentMessage(messageTemplate, {
        parentName: entry.parentName,
        students: entry.students,
        studentNames: studentNamesList,
        classById
      })
    }
  })
}

/**
 * Normalize message text before send/preview.
 * Strip Fitzpatrick skin-tone modifiers (often break in deep links).
 */
export function sanitizeWhatsappText(message) {
  return String(message || '')
    // Skin tone modifiers U+1F3FB–U+1F3FF
    .replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')
}

function stripNonBmpForUrl(message) {
  // Astral-plane chars (emoji) in wa.me ?text= frequently arrive as "�".
  return String(message || '').replace(/[\u{10000}-\u{10FFFF}]/gu, '')
}

/**
 * Open a private WhatsApp chat.
 * Emoji in wa.me ?text= often arrives as "�", so messages containing emoji are
 * copied to the clipboard and the chat is opened without a text query param.
 * @returns {Promise<{ copied: boolean, prefilled: boolean }>}
 */
export async function openWhatsappChat(phone, message) {
  if (!phone) return { copied: false, prefilled: false }
  const text = sanitizeWhatsappText(message)
  const hasEmoji = /[\u{10000}-\u{10FFFF}]/u.test(text)

  if (!hasEmoji) {
    if (typeof window !== 'undefined') {
      window.open(
        `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
        '_blank',
        'noopener'
      )
    }
    return { copied: false, prefilled: true }
  }

  let copied = false
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch (_) {
      copied = false
    }
  }

  if (typeof window !== 'undefined') {
    if (copied) {
      // Full message (with emoji) is on the clipboard — open chat for paste.
      window.open(`https://wa.me/${phone}`, '_blank', 'noopener')
    } else {
      // Clipboard blocked: fall back to URL text without emoji to avoid "�".
      const safe = stripNonBmpForUrl(text)
      window.open(
        `https://wa.me/${phone}?text=${encodeURIComponent(safe)}`,
        '_blank',
        'noopener'
      )
    }
  }

  return { copied, prefilled: false }
}

/**
 * Validation helpers for announcement templates (level / rate / graduated).
 */
export function findAnnouncementLevelWarnings(students) {
  const missingOrUnsupported = []
  const nonStandardFees = []
  const graduated = []

  for (const s of students || []) {
    if (isGraduatedStudent(s)) {
      graduated.push(s)
      continue
    }
    if (!isAnnouncementLevelSupported(s?.level)) {
      missingOrUnsupported.push(s)
    }
    const diffs = findNonStandardFeeArrangements(s)
    if (diffs.length) {
      nonStandardFees.push({ student: s, diffs })
    }
  }

  return { missingOrUnsupported, nonStandardFees, graduated }
}

export { messageUsesStudentSchedule, findScheduleWarnings }

export const DEFAULT_PARENT_MESSAGE =
  'Hi {parent_name},\n\n' +
  'This is a message regarding {student_name}.\n\n' +
  'Thank you!'

export const HOLIDAY_2027_SCHEDULE_TEMPLATE =
  'Hi {parent_name}, I would like to inform you that there will be no lessons from *4th Dec 2026 to 3rd Jan 2027*. This will hopefully serve as a holiday break for all students to rest and recharge for the next academic year.\n\n' +
  'As {student_name} progresses to {student_level} in 2027, the applicable group tuition rate will be *{hourly_rate}/hour*, in accordance with our tuition brochure and website (www.tuitionatpioneer.com).\n\n' +
  'The class schedule for 2027 is also ready!\n\n' +
  "*{student_name}'s Class Schedule*\n\n" +
  '{student_schedule}\n\n' +
  'We look forward to another year of learning and growth together! Please feel free to let me know if you have any questions. Thank you! 🙏'

export const CANCELLATION_POLICY_TEMPLATE =
  'Hi {parent_name},\n\n' +
  'This is my cancellation policy for all lessons 😄 - cancellation of lessons should be 12 hours in advance. If the student is sick and cannot attend lesson, MC should be provided. If not, last minute cancellation of lessons will be charged full amount. Alternatively, please arrange another day to do make up lesson. Thank you for your understanding 🙏'

export const HOLIDAY_2027_TEMPLATE_ID = 'holiday-2027-schedule'

export const PARENT_MESSAGE_TEMPLATES = [
  {
    id: 'blank',
    label: 'Blank / custom',
    body: DEFAULT_PARENT_MESSAGE
  },
  {
    id: HOLIDAY_2027_TEMPLATE_ID,
    label: '2027 Holiday Break & Class Schedule',
    body: HOLIDAY_2027_SCHEDULE_TEMPLATE,
    excludeGraduated: true,
    validateAnnouncementRates: true
  },
  {
    id: 'cancellation-policy',
    label: 'Lesson Cancellation Policy',
    body: CANCELLATION_POLICY_TEMPLATE
  }
]

export const PARENT_MESSAGE_PLACEHOLDERS = [
  {
    token: '{parent_name}',
    label: "Parent's name"
  },
  {
    token: '{student_name}',
    label: "Student's name"
  },
  {
    token: '{student_level}',
    label: "Student's current academic level"
  },
  {
    token: '{hourly_rate}',
    label: 'Group tuition hourly rate for the student level'
  },
  {
    token: '{student_schedule}',
    label: "Student's enrolled classes, days and timings"
  }
]
