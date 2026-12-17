import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  studentLevelToRateKey,
  getDefaultRateForStudentLevel,
  buildAdhocClassName,
  isAdhocClass
} from './adhocClass.js'

describe('adhoc class helpers', () => {
  it('maps student levels to default rates', () => {
    assert.equal(studentLevelToRateKey('Pri 3'), 'Primary 3')
    assert.equal(studentLevelToRateKey('Sec 4'), 'Sec 4')
    assert.equal(getDefaultRateForStudentLevel('Sec 3'), 35)
    assert.equal(getDefaultRateForStudentLevel('Pri 1'), 22)
  })

  it('builds makeup lesson names', () => {
    assert.equal(buildAdhocClassName([]), 'Makeup lesson')
    assert.equal(buildAdhocClassName(['Amy']), 'Makeup lesson for Amy')
    assert.equal(
      buildAdhocClassName(['Amy', 'Ben']),
      'Makeup lesson for Amy & Ben'
    )
    assert.equal(
      buildAdhocClassName(['Amy', 'Ben', 'Cara']),
      'Makeup lesson for Amy, Ben & Cara'
    )
  })

  it('detects adhoc class type', () => {
    assert.equal(isAdhocClass({ class_type: 'adhoc' }), true)
    assert.equal(isAdhocClass({ classType: 'regular' }), false)
  })
})
