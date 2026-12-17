import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  expandBreakToYmds,
  collectBreakYmds,
  isYmdInBreaks,
  filterDatesOutsideBreaks,
  listAffectedSessions,
  addDaysYmd
} from './scheduleBreaks.js'

describe('schedule breaks', () => {
  it('expands inclusive date ranges', () => {
    const set = expandBreakToYmds({
      mode: 'range',
      startDate: '2026-12-24',
      endDate: '2026-12-26'
    })
    assert.deepEqual([...set].sort(), [
      '2026-12-24',
      '2026-12-25',
      '2026-12-26'
    ])
  })

  it('collects discrete dates and ranges', () => {
    const set = collectBreakYmds([
      { mode: 'dates', dates: ['2026-12-25', '2027-01-01'] },
      { mode: 'range', startDate: '2026-12-31', endDate: '2027-01-01' }
    ])
    assert.equal(set.has('2026-12-25'), true)
    assert.equal(set.has('2026-12-31'), true)
    assert.equal(set.has('2027-01-01'), true)
    assert.equal(isYmdInBreaks('2026-12-26', [
      { mode: 'dates', dates: ['2026-12-25'] }
    ]), false)
  })

  it('filters scheduled Date objects on break days', () => {
    const dates = [
      new Date(2026, 11, 24),
      new Date(2026, 11, 25),
      new Date(2026, 11, 26)
    ]
    const kept = filterDatesOutsideBreaks(dates, [
      { mode: 'dates', dates: ['2026-12-25'] }
    ])
    assert.equal(kept.length, 2)
    assert.equal(kept[0].getDate(), 24)
    assert.equal(kept[1].getDate(), 26)
  })

  it('lists weekly class sessions that fall on breaks', () => {
    const classes = [
      {
        id: 'c1',
        name: 'Math Mon',
        day_of_week: 'Monday',
        start_time: '16:00',
        end_time: '18:00',
        active: true
      }
    ]
    // 2026-12-28 is a Monday
    const sessions = listAffectedSessions(
      classes,
      [{ mode: 'range', startDate: '2026-12-28', endDate: '2026-12-28' }],
      '2026-12-20',
      '2027-01-10'
    )
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].classId, 'c1')
    assert.equal(sessions[0].originalDate, '2026-12-28')
  })

  it('addDaysYmd rolls across months', () => {
    assert.equal(addDaysYmd('2026-12-31', 1), '2027-01-01')
  })
})
