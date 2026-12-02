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

export function personalizeParentMessage(template, { parentName, studentNames }) {
  const namesText = Array.isArray(studentNames)
    ? formatStudentNamesForMessage(studentNames)
    : String(studentNames || '').trim() || 'your child'
  return String(template || '')
    .replaceAll('{parent_name}', parentName || 'Parent')
    .replaceAll('{student_name}', namesText)
}

export function buildParentWhatsappQueue(students, template) {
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
        studentNames: []
      }
      byPhone.set(phone, entry)
    }
    entry.studentNames.push(s.name || 'Student')
    if (parentName && parentName !== 'Parent') {
      entry.parentName = parentName
    }
  }

  const messageTemplate = String(template || '').trim()
  return [...byPhone.values()].map((entry) => ({
    ...entry,
    studentNames: formatStudentNamesForMessage(entry.studentNames),
    message: personalizeParentMessage(messageTemplate, {
      parentName: entry.parentName,
      studentNames: entry.studentNames
    })
  }))
}

export function openWhatsappChat(phone, message) {
  if (!phone) return
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(message || '')}`
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener')
  }
}

export const DEFAULT_PARENT_MESSAGE =
  'Hi {parent_name},\n\n' +
  'This is a message regarding {student_name}.\n\n' +
  'Thank you!'
