import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveResultScheme,
  assessmentsForLevel,
  gradeFromPercent,
  isDistinctionPercent,
  computeImprovement,
  summarizeResults,
  parsePercentScore,
  resultDocId
} from './studentResults.js'

describe('student results schemes', () => {
  it('uses sec45 scheme for Sec 4/5 only', () => {
    assert.equal(resolveResultScheme('Sec 4'), 'sec45')
    assert.equal(resolveResultScheme('Sec 5'), 'sec45')
    assert.equal(resolveResultScheme('Sec 3'), 'standard')
    assert.equal(resolveResultScheme('Pri 6'), 'standard')
    assert.deepEqual(
      assessmentsForLevel('Sec 4').map((a) => a.key),
      ['wa1', 'wa2', 'prelim', 'sec']
    )
    assert.deepEqual(
      assessmentsForLevel('Sec 2').map((a) => a.key),
      ['wa1', 'wa2', 'wa3', 'eoy']
    )
  })
})

describe('grades and distinction', () => {
  it('maps percent to A1/A2 bands', () => {
    assert.equal(gradeFromPercent(75), 'A1')
    assert.equal(gradeFromPercent(74.9), 'A2')
    assert.equal(gradeFromPercent(70), 'A2')
    assert.equal(gradeFromPercent(69.9), 'B3')
    assert.equal(isDistinctionPercent(70), true)
    assert.equal(isDistinctionPercent(69), false)
    assert.equal(parsePercentScore(''), null)
    assert.equal(parsePercentScore('88%'), 88)
  })
})

describe('improvement and summary', () => {
  it('computes improvement and distinction rate', () => {
    assert.equal(
      computeImprovement('standard', { wa1: 60, wa2: 70, wa3: null, eoy: 80 }),
      20
    )
    assert.equal(computeImprovement('standard', { wa1: 60 }), null)
    const summary = summarizeResults([
      {
        scheme: 'standard',
        scores: { wa1: 72, wa2: 78, wa3: null, eoy: null }
      },
      {
        scheme: 'sec45',
        scores: { wa1: 50, wa2: 45, prelim: null, sec: null }
      }
    ])
    assert.equal(summary.scoredCount, 4)
    assert.equal(summary.distinctionCount, 2)
    assert.equal(summary.improved, 1)
    assert.equal(summary.declined, 1)
  })

  it('builds stable result doc ids', () => {
    assert.equal(
      resultDocId('abc', 2027, 'Elementary Math'),
      'abc_2027_elementary_math'
    )
  })
})
