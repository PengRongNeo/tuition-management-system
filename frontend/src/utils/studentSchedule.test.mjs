import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  findScheduleWarnings,
  formatScheduleEntries,
  formatScheduleTime12h,
  formatStudentsScheduleText,
  getStudentScheduleEntries,
  messageUsesStudentSchedule
} from './studentSchedule.js'
import {
  HOLIDAY_2027_SCHEDULE_TEMPLATE,
  buildParentWhatsappQueue,
  findAnnouncementLevelWarnings,
  personalizeParentMessage
} from './whatsapp.js'
import {
  ANNOUNCEMENT_HOURLY_RATES_2027,
  formatAnnouncementHourlyRate,
  getAnnouncementHourlyRate
} from '../constants/announcementRates.js'

const classes = [
  {
    id: 'c-math-mon',
    name: 'Sec 2 Math Mon',
    subject: 'Math',
    day_of_week: 'Monday',
    start_time: '15:30',
    end_time: '17:30',
    active: true
  },
  {
    id: 'c-sci-thu',
    name: 'Sec 2 Science Thu',
    subject: 'Science',
    day_of_week: 'Thursday',
    start_time: '17:30',
    end_time: '19:30',
    active: true
  },
  {
    id: 'c-emath',
    name: 'Sec 4 E-Math',
    subject: 'E-Math',
    day_of_week: 'Monday',
    start_time: '15:30',
    end_time: '17:30',
    active: true
  },
  {
    id: 'c-amath',
    name: 'Sec 4 A-Math',
    subject: 'A-Math',
    day_of_week: 'Wednesday',
    start_time: '17:30',
    end_time: '19:30',
    active: true
  },
  {
    id: 'c-chem',
    name: 'Sec 4 Chemistry',
    subject: 'Chemistry',
    day_of_week: 'Friday',
    start_time: '19:30',
    end_time: '21:30',
    active: true
  },
  {
    id: 'c-math-wed',
    name: 'Sec 2 Math Wed Extra',
    subject: 'Math',
    day_of_week: 'Wednesday',
    start_time: '17:30',
    end_time: '19:30',
    active: true
  },
  {
    id: 'c-inactive',
    name: 'Old Physics',
    subject: 'Physics',
    day_of_week: 'Tuesday',
    start_time: '15:30',
    end_time: '17:30',
    active: false
  },
  {
    id: 'c-incomplete',
    name: 'Broken Class',
    subject: 'History',
    day_of_week: '',
    start_time: '',
    end_time: '',
    active: true
  }
]

const classById = new Map(classes.map((c) => [c.id, c]))

describe('formatScheduleTime12h', () => {
  it('formats 24h times to lowercase 12h', () => {
    assert.equal(formatScheduleTime12h('15:30'), '3:30pm')
    assert.equal(formatScheduleTime12h('09:00'), '9:00am')
    assert.equal(formatScheduleTime12h('12:00'), '12:00pm')
    assert.equal(formatScheduleTime12h('00:30'), '12:30am')
  })
})

describe('single and multi-subject schedules', () => {
  it('formats one subject', () => {
    const student = {
      id: 's1',
      name: 'Alex',
      enrolledClasses: [{ classId: 'c-math-mon', className: 'Sec 2 Math Mon' }]
    }
    const text = formatScheduleEntries(
      getStudentScheduleEntries(student, classById)
    )
    assert.equal(text, '*Math* – Monday, 3:30pm – 5:30pm')
  })

  it('formats multiple subjects sorted Mon→Sun then start time', () => {
    const student = {
      id: 's2',
      name: 'Blair',
      enrolledClasses: [
        { classId: 'c-chem' },
        { classId: 'c-amath' },
        { classId: 'c-emath' }
      ]
    }
    const text = formatScheduleEntries(
      getStudentScheduleEntries(student, classById)
    )
    assert.equal(
      text,
      [
        '*E-Math* – Monday, 3:30pm – 5:30pm',
        '*A-Math* – Wednesday, 5:30pm – 7:30pm',
        '*Chemistry* – Friday, 7:30pm – 9:30pm'
      ].join('\n')
    )
  })

  it('includes multiple lessons for the same subject', () => {
    const student = {
      id: 's3',
      name: 'Casey',
      enrolledClasses: [{ classId: 'c-math-mon' }, { classId: 'c-math-wed' }]
    }
    const text = formatScheduleEntries(
      getStudentScheduleEntries(student, classById)
    )
    assert.equal(
      text,
      [
        '*Math* – Monday, 3:30pm – 5:30pm',
        '*Math* – Wednesday, 5:30pm – 7:30pm'
      ].join('\n')
    )
  })

  it('excludes inactive classes and dedupes duplicate enrolments', () => {
    const student = {
      id: 's4',
      name: 'Dana',
      enrolledClasses: [
        { classId: 'c-math-mon' },
        { classId: 'c-math-mon' },
        { classId: 'c-inactive' }
      ]
    }
    const entries = getStudentScheduleEntries(student, classById)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].subject, 'Math')
  })

  it('uses schedule fields embedded on enrolledClasses without class map', () => {
    const student = {
      id: 's5',
      name: 'Embedded',
      enrolledClasses: [
        {
          classId: 'c-math-mon',
          className: 'Sec 2 Math Mon',
          subject: 'Math',
          day_of_week: 'Monday',
          start_time: '15:30',
          end_time: '17:30',
          active: true
        }
      ]
    }
    const text = formatScheduleEntries(
      getStudentScheduleEntries(student, new Map())
    )
    assert.equal(text, '*Math* – Monday, 3:30pm – 5:30pm')
  })

  it('falls back to class name match when classId is missing', () => {
    const student = {
      id: 's6',
      name: 'ByName',
      enrolledClasses: [{ className: 'Sec 2 Math Mon' }]
    }
    const text = formatScheduleEntries(
      getStudentScheduleEntries(student, classById)
    )
    assert.equal(text, '*Math* – Monday, 3:30pm – 5:30pm')
  })
})

describe('announcement rates and levels', () => {
  it('maps all four secondary levels without promoting', () => {
    assert.equal(getAnnouncementHourlyRate('Sec 1'), 30)
    assert.equal(getAnnouncementHourlyRate('Sec 2'), 32)
    assert.equal(getAnnouncementHourlyRate('Sec 3'), 35)
    assert.equal(getAnnouncementHourlyRate('Sec 4'), 40)
    assert.equal(formatAnnouncementHourlyRate('Sec 2'), '$32')
    assert.equal(getAnnouncementHourlyRate('Pri 6'), null)
    assert.equal(getAnnouncementHourlyRate('Sec 5'), null)
    assert.equal(getAnnouncementHourlyRate(''), null)
    assert.deepEqual(Object.keys(ANNOUNCEMENT_HOURLY_RATES_2027), [
      'Sec 1',
      'Sec 2',
      'Sec 3',
      'Sec 4'
    ])
  })

  it('personalizes single-student holiday template with level and rate', () => {
    const student = {
      id: 's1',
      name: 'Ian',
      level: 'Sec 2',
      parent_name: 'Mrs Tan',
      parent_contact: '91234567',
      enrolledClasses: [
        { classId: 'c-math-mon', ratePerHour: 32 },
        { classId: 'c-sci-thu', ratePerHour: 32 }
      ]
    }
    const msg = personalizeParentMessage(HOLIDAY_2027_SCHEDULE_TEMPLATE, {
      parentName: 'Mrs Tan',
      students: [student],
      classById
    })
    assert.match(msg, /Hi Mrs Tan/)
    assert.match(msg, /As Ian progresses to Sec 2 in 2027/)
    assert.match(msg, /\*\$32\/hour\*/)
    assert.match(msg, /\*Ian's Class Schedule\*/)
    assert.match(msg, /\*Math\* – Monday, 3:30pm – 5:30pm/)
    assert.match(msg, /\*Science\* – Thursday, 5:30pm – 7:30pm/)
    assert.equal(msg.includes('{student_level}'), false)
    assert.equal(msg.includes('{hourly_rate}'), false)
    assert.equal(msg.includes('{student_schedule}'), false)
  })

  it('builds sibling blocks with separate levels, rates and schedules', () => {
    const ian = {
      id: 'ian',
      name: 'Ian',
      level: 'Sec 2',
      parent_contact: '91234567',
      parent_name: 'Mrs Tan',
      enrolledClasses: [
        { classId: 'c-math-mon', ratePerHour: 32 },
        { classId: 'c-sci-thu', ratePerHour: 32 }
      ]
    }
    const charlotte = {
      id: 'charlotte',
      name: 'Charlotte',
      level: 'Sec 3',
      parent_contact: '91234567',
      parent_name: 'Mrs Tan',
      enrolledClasses: [{ classId: 'c-math-wed', ratePerHour: 35 }]
    }
    const msg = personalizeParentMessage(HOLIDAY_2027_SCHEDULE_TEMPLATE, {
      parentName: 'Mrs Tan',
      students: [ian, charlotte],
      classById
    })
    assert.match(msg, /Hi Mrs Tan/)
    assert.equal((msg.match(/no lessons from/g) || []).length, 1)
    assert.doesNotMatch(msg, /As Ian and Charlotte progresses/)
    assert.match(msg, /\*Ian — Sec 2\*/)
    assert.match(msg, /Tuition rate: \$32\/hour/)
    assert.match(msg, /\*Charlotte — Sec 3\*/)
    assert.match(msg, /Tuition rate: \$35\/hour/)
    assert.match(msg, /\*Math\* – Monday, 3:30pm – 5:30pm/)
    assert.match(msg, /\*Science\* – Thursday, 5:30pm – 7:30pm/)
    assert.match(msg, /\*Math\* – Wednesday, 5:30pm – 7:30pm/)
    assert.equal(msg.includes('{student_level}'), false)
    assert.equal(msg.includes('{hourly_rate}'), false)
  })

  it('flags missing level, non-standard fees and graduated students', () => {
    const missing = {
      id: 'm1',
      name: 'Missing',
      level: 'Pri 6',
      enrolledClasses: [{ classId: 'c-math-mon', ratePerHour: 30 }]
    }
    const customFee = {
      id: 'c1',
      name: 'Custom',
      level: 'Sec 1',
      enrolledClasses: [{ classId: 'c-math-mon', ratePerHour: 28 }]
    }
    const graduated = {
      id: 'g1',
      name: 'Grad',
      level: 'Sec 4',
      status: 'graduated',
      enrolledClasses: []
    }
    const warnings = findAnnouncementLevelWarnings([
      missing,
      customFee,
      graduated
    ])
    assert.deepEqual(
      warnings.missingOrUnsupported.map((s) => s.id),
      ['m1']
    )
    assert.deepEqual(
      warnings.nonStandardFees.map((r) => r.student.id),
      ['c1']
    )
    assert.deepEqual(
      warnings.graduated.map((s) => s.id),
      ['g1']
    )
  })

  it('queue preview matches send text for mixed-level siblings', () => {
    const s1 = {
      id: 'a',
      name: 'Ada',
      level: 'Sec 1',
      parent_contact: '91234567',
      parent_name: 'Parent',
      enrolledClasses: [{ classId: 'c-math-mon', ratePerHour: 30 }]
    }
    const s4 = {
      id: 'b',
      name: 'Ben',
      level: 'Sec 4',
      parent_contact: '91234567',
      parent_name: 'Parent',
      enrolledClasses: [{ classId: 'c-chem', ratePerHour: 40 }]
    }
    const queue = buildParentWhatsappQueue(
      [s1, s4],
      HOLIDAY_2027_SCHEDULE_TEMPLATE,
      classById
    )
    assert.equal(queue.length, 1)
    const preview = personalizeParentMessage(HOLIDAY_2027_SCHEDULE_TEMPLATE, {
      parentName: 'Parent',
      students: [s1, s4],
      classById
    })
    assert.equal(queue[0].message, preview)
    assert.match(preview, /\*Ada — Sec 1\*/)
    assert.match(preview, /Tuition rate: \$30\/hour/)
    assert.match(preview, /\*Ben — Sec 4\*/)
    assert.match(preview, /Tuition rate: \$40\/hour/)
  })
})

describe('siblings and personalization', () => {
  it('keeps sibling schedules separate', () => {
    const ian = {
      id: 'ian',
      name: 'Ian',
      parent_contact: '91234567',
      parent_name: 'Mrs Tan',
      enrolledClasses: [{ classId: 'c-math-mon' }, { classId: 'c-sci-thu' }]
    }
    const charlotte = {
      id: 'charlotte',
      name: 'Charlotte',
      parent_contact: '91234567',
      parent_name: 'Mrs Tan',
      enrolledClasses: [{ classId: 'c-math-wed' }]
    }
    const schedule = formatStudentsScheduleText([ian, charlotte], classById)
    assert.match(schedule, /\*Ian's Schedule\*/)
    assert.match(schedule, /\*Charlotte's Schedule\*/)
  })
})

describe('missing / incomplete schedules', () => {
  it('warns for no enrolments and incomplete timings only when placeholder used', () => {
    assert.equal(messageUsesStudentSchedule('Hello'), false)
    assert.equal(messageUsesStudentSchedule('See {student_schedule}'), true)

    const none = {
      id: 'none',
      name: 'NoClass',
      enrolledClasses: []
    }
    const broken = {
      id: 'broken',
      name: 'Broken',
      enrolledClasses: [{ classId: 'c-incomplete' }]
    }
    const ok = {
      id: 'ok',
      name: 'Ok',
      enrolledClasses: [{ classId: 'c-math-mon' }]
    }
    const { missing, incomplete } = findScheduleWarnings(
      [none, broken, ok],
      classById
    )
    assert.deepEqual(
      missing.map((s) => s.id),
      ['none']
    )
    assert.deepEqual(
      incomplete.map((s) => s.id),
      ['broken']
    )
  })

  it('messages without schedule placeholder still personalize normally', () => {
    const student = {
      id: 's',
      name: 'Sam',
      level: 'Sec 2',
      parent_contact: '98765432',
      parent_name: 'Dad',
      enrolledClasses: []
    }
    const msg = personalizeParentMessage(
      'Hi {parent_name}, note for {student_name}.',
      { parentName: 'Dad', students: [student], classById }
    )
    assert.equal(msg, 'Hi Dad, note for Sam.')
    assert.equal(msg.includes('{student_schedule}'), false)
  })
})
