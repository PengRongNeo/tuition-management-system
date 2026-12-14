import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildGroupWhatsappTargets,
  extractWhatsappInviteCode,
  formatClassTiming,
  formatNextLessonDate,
  getNextLessonDate,
  groupMessagesAreIdentical,
  normalizeWhatsappInviteLink,
  personalizeGroupMessage
} from './whatsappGroups.js'

const mondayClass = {
  id: 'c1',
  name: 'Sec 2 Math Mon',
  level: 'Sec 2',
  subject: 'Math',
  day_of_week: 'Monday',
  start_time: '15:30',
  end_time: '17:30',
  teacherName: 'Alex',
  whatsapp_group_name: 'S2 Math Group',
  whatsapp_group_invite_link: 'https://chat.whatsapp.com/AbCdEfGhIjK?mode=wwt'
}

const tuesdayClass = {
  id: 'c2',
  name: 'Sec 2 Math Tue',
  level: 'Sec 2',
  subject: 'Math',
  day_of_week: 'Tuesday',
  start_time: '16:00',
  end_time: '18:00',
  teacherName: 'Alex',
  whatsapp_group_name: 'S2 Math Group',
  // Same invite code, different query string
  whatsapp_group_invite_link: 'https://chat.whatsapp.com/AbCdEfGhIjK?foo=1'
}

const scienceClass = {
  id: 'c3',
  name: 'Sec 3 Science Wed',
  level: 'Sec 3',
  subject: 'Science',
  day_of_week: 'Wednesday',
  start_time: '14:00',
  end_time: '16:00',
  teacherName: 'Blair',
  whatsapp_group_name: 'S3 Science',
  whatsapp_group_invite_link: 'https://chat.whatsapp.com/XyZ987654321'
}

const noInviteClass = {
  id: 'c4',
  name: 'Pri 4 English',
  level: 'Primary 4',
  subject: 'English',
  day_of_week: 'Friday',
  start_time: '15:00',
  end_time: '16:30',
  teacherName: 'Casey'
}

describe('extractWhatsappInviteCode / normalizeWhatsappInviteLink', () => {
  it('extracts invite code and ignores query parameters', () => {
    assert.equal(
      extractWhatsappInviteCode(
        'https://chat.whatsapp.com/AbCdEfGhIjK?mode=wwt&x=1'
      ),
      'AbCdEfGhIjK'
    )
    assert.equal(
      normalizeWhatsappInviteLink(
        'https://chat.whatsapp.com/AbCdEfGhIjK?mode=wwt'
      ),
      'https://chat.whatsapp.com/AbCdEfGhIjK'
    )
  })

  it('handles bare host paths and rejects non-whatsapp hosts', () => {
    assert.equal(
      extractWhatsappInviteCode('chat.whatsapp.com/InviteCode99'),
      'InviteCode99'
    )
    assert.equal(extractWhatsappInviteCode('https://example.com/AbCd'), '')
    assert.equal(extractWhatsappInviteCode(''), '')
  })
})

describe('formatClassTiming / next lesson date', () => {
  it('formats class timing from day and times', () => {
    assert.equal(formatClassTiming(mondayClass), 'Monday 15:30-17:30')
  })

  it('computes next lesson date inclusive of today', () => {
    // Wednesday 2026-12-16
    const from = new Date(2026, 11, 16)
    const nextMon = getNextLessonDate('Monday', from)
    assert.ok(nextMon)
    assert.equal(nextMon.getFullYear(), 2026)
    assert.equal(nextMon.getMonth(), 11)
    assert.equal(nextMon.getDate(), 21)

    const nextWed = getNextLessonDate('Wednesday', from)
    assert.equal(nextWed.getDate(), 16)

    const label = formatNextLessonDate('Monday', from)
    assert.match(label, /21/)
    assert.match(label, /Dec/i)
  })
})

describe('personalizeGroupMessage', () => {
  it('replaces class-level placeholders', () => {
    const from = new Date(2026, 11, 14) // Monday
    const msg = personalizeGroupMessage(
      'Class {class_name} ({level} {subject}) on {class_timing}. Next: {next_lesson_date}. — {teacher_name}',
      mondayClass,
      from
    )
    assert.match(msg, /Sec 2 Math Mon/)
    assert.match(msg, /Sec 2/)
    assert.match(msg, /Math/)
    assert.match(msg, /Monday 15:30-17:30/)
    assert.match(msg, /Alex/)
    assert.match(msg, /14/)
  })
})

describe('buildGroupWhatsappTargets', () => {
  it('deduplicates classes that share the same invite code', () => {
    const targets = buildGroupWhatsappTargets(
      [mondayClass, tuesdayClass, scienceClass],
      'Hello {class_name}'
    )
    assert.equal(targets.length, 2)
    const merged = targets.find((t) => t.inviteCode === 'AbCdEfGhIjK')
    assert.ok(merged)
    assert.equal(merged.classIds.length, 2)
    assert.match(merged.message, /Sec 2 Math Mon/)
    assert.match(merged.message, /Sec 2 Math Tue/)
    assert.equal(merged.inviteLink, 'https://chat.whatsapp.com/AbCdEfGhIjK')
  })

  it('keeps classes without invite links as separate targets', () => {
    const targets = buildGroupWhatsappTargets(
      [noInviteClass, scienceClass],
      'Hi {group_name}'
    )
    assert.equal(targets.length, 2)
    const missing = targets.find((t) => t.key === 'class:c4')
    assert.ok(missing)
    assert.equal(missing.hasInvite, false)
    assert.equal(missing.inviteLink, '')
  })
})

describe('groupMessagesAreIdentical', () => {
  it('detects when personalized messages match for multi-share', () => {
    const identical = buildGroupWhatsappTargets(
      [mondayClass, tuesdayClass],
      'General announcement for all groups.'
    )
    // After dedupe there is only one target — need two distinct invites
    const two = buildGroupWhatsappTargets(
      [mondayClass, scienceClass],
      'General announcement for all groups.'
    )
    assert.equal(two.length, 2)
    assert.equal(groupMessagesAreIdentical(two), true)

    const personalized = buildGroupWhatsappTargets(
      [mondayClass, scienceClass],
      'Hello {class_name}'
    )
    assert.equal(groupMessagesAreIdentical(personalized), false)
    assert.equal(groupMessagesAreIdentical(identical), false)
  })
})
