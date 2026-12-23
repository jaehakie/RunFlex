import { describe, expect, it } from 'vitest'
import { verifiedFacts } from './explain.mjs'

const proposal = { lang: 'ko', needsConfirmation: true, tasks: [], changes: [
  { kind: 'move', reason: 'conflict', before: { type: 'easy', minutes: 25 }, after: { type: 'easy', minutes: 25 } },
] }

describe('explanation facts', () => {
  it('whitelists consented categories and question types while stripping extraneous fields', () => {
    expect(verifiedFacts({ ...proposal, questions: ['tentative-event'], context: ['work', 'work'], note: 'personal note' }))
      .toEqual({ ...proposal, questions: ['tentative-event'], context: ['work'] })
    expect(verifiedFacts({ ...proposal, context: ['personal note'] })).toBeNull()
    expect(verifiedFacts({ ...proposal, questions: [], needsConfirmation: true })).toBeNull()
  })
})
