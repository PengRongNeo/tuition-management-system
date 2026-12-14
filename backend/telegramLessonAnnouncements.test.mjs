import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_POST_LESSON_TEMPLATE,
  DEFAULT_PRE_LESSON_TEMPLATE,
  addDaysYmd,
  buildAdminContextMessage,
  buildPostLessonStudentMessage,
  buildPreLessonStudentMessage,
  classifyHomework,
  formatClassTimingFromClass,
  nextScheduleDateYmd,
  postLessonLogId,
  preLessonLogId,
  resolveClassAutomationEnabled,
  weekdayLongFromYmd
} from './telegramLessonAnnouncements.js'

describe('homework classification', () => {
  it('detects missing, none, and assigned', () => {
    assert.equal(classifyHomework('').kind, 'missing')
    assert.equal(classifyHomework('   ').kind, 'missing')
    assert.equal(classifyHomework('None').kind, 'none')
    assert.equal(classifyHomework('no homework').kind, 'none')
    assert.equal(classifyHomework('N/A').kind, 'none')
    assert.equal(classifyHomework('Ex 3.1 Q1-5').kind, 'assigned')
  })
})

describe('message builders', () => {
  it('omits homework section when explicitly none', () => {
    const msg = buildPreLessonStudentMessage(DEFAULT_PRE_LESSON_TEMPLATE, {
      subject: 'Math',
      lessonDay: 'Monday',
      classTime: '15:30-17:30',
      classTiming: 'Monday 15:30-17:30',
      previousHomework: 'None'
    })
    assert.match(msg, /Math tuition tomorrow \(Monday\) from 15:30-17:30/)
    assert.doesNotMatch(msg, /Please complete the following homework/i)
    assert.doesNotMatch(msg, /None/)
  })

  it('does not invent homework when missing', () => {
    const msg = buildPreLessonStudentMessage(DEFAULT_PRE_LESSON_TEMPLATE, {
      subject: 'Science',
      lessonDay: 'Tuesday',
      classTime: '16:00-18:00',
      classTiming: 'Tuesday 16:00-18:00',
      previousHomework: ''
    })
    assert.match(msg, /Science tuition tomorrow \(Tuesday\) from 16:00-18:00/)
    assert.doesNotMatch(msg, /invent/i)
    assert.doesNotMatch(msg, /\{previous_homework\}/)
  })

  it('includes assigned previous homework', () => {
    const msg = buildPreLessonStudentMessage(DEFAULT_PRE_LESSON_TEMPLATE, {
      subject: 'Math',
      lessonDay: 'Monday',
      classTime: '15:30-17:30',
      classTiming: 'Monday 15:30-17:30',
      previousHomework: 'Workbook p.12'
    })
    assert.match(msg, /Workbook p\.12/)
  })

  it('builds post-lesson message with topics and next lesson', () => {
    const msg = buildPostLessonStudentMessage(DEFAULT_POST_LESSON_TEMPLATE, {
      topicsCovered: 'Quadratic equations',
      currentHomework: 'Ex 4.2',
      nextLessonDateLabel: '21 Dec 2026',
      nextLessonTiming: 'Monday 15:30-17:30'
    })
    assert.match(msg, /Quadratic equations/)
    assert.match(msg, /Ex 4\.2/)
    assert.match(msg, /21 Dec 2026/)
    assert.match(msg, /\*Topics covered:\*/)
  })

  it('admin context excludes student body and includes flags', () => {
    const admin = buildAdminContextMessage({
      messageType: 'pre_lesson',
      className: 'Sec 2 Math',
      whatsappGroupName: 'S2 Math WA',
      lessonDate: '2026-12-15',
      lessonDateLabel: '15 December 2026',
      flags: ['Previous homework missing']
    })
    assert.match(admin, /Pre-Lesson Reminder/)
    assert.match(admin, /Sec 2 Math/)
    assert.match(admin, /S2 Math WA/)
    assert.match(admin, /Previous homework missing/)
    assert.doesNotMatch(admin, /Hi everyone/)
  })
})

describe('schedule helpers', () => {
  it('adds days and resolves weekdays', () => {
    assert.equal(addDaysYmd('2026-12-14', 1), '2026-12-15')
    assert.equal(weekdayLongFromYmd('2026-12-14'), 'Monday')
  })

  it('finds next schedule date skipping cancelled dates', () => {
    const next = nextScheduleDateYmd(
      'Monday',
      '2026-12-15',
      new Set(['2026-12-21'])
    )
    assert.equal(next, '2026-12-28')
  })

  it('formats class timing', () => {
    assert.equal(
      formatClassTimingFromClass({
        day_of_week: 'Monday',
        start_time: '15:30',
        end_time: '17:30'
      }),
      'Monday 15:30-17:30'
    )
  })
})

describe('idempotency ids and overrides', () => {
  it('builds deterministic log ids', () => {
    assert.equal(preLessonLogId('abc/def', '2026-12-15'), 'pre_abc_def_2026-12-15')
    assert.equal(postLessonLogId('lesson1'), 'post_lesson1')
  })

  it('resolves class overrides over global settings', () => {
    const settings = { preLessonEnabled: true, postLessonEnabled: true }
    assert.equal(
      resolveClassAutomationEnabled(
        { automation_overrides: { preLessonEnabled: false } },
        settings,
        'pre_lesson'
      ),
      false
    )
    assert.equal(
      resolveClassAutomationEnabled(
        { automation_overrides: { postLessonEnabled: false } },
        settings,
        'post_lesson'
      ),
      false
    )
    assert.equal(
      resolveClassAutomationEnabled({}, settings, 'pre_lesson'),
      true
    )
    assert.equal(
      resolveClassAutomationEnabled({}, settings, 'post_lesson'),
      true
    )
  })
})
