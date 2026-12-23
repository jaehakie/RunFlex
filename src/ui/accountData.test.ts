import { describe, expect, it } from 'vitest'
import { mergeGuestData, sameAccountData, syncData } from './accountData'

const saved = (sessions: Record<string, unknown>, personalId: string) => ({
  'runflex.workspace': JSON.stringify({ version: 1, sessions, personalId }),
})

describe('account data copies', () => {
  it('trims trailing automatic clock observations while preserving replay inputs', () => {
    const actions = [{ type: 'sync-calendar', now: 1 }, { type: 'check-in', workoutId: 'long' }, { type: 'sync-calendar', now: 2 }]
    const input = saved({ first: { actions } }, 'first')
    const output = syncData(input)
    expect(JSON.parse(output['runflex.workspace']!).sessions.first.actions).toEqual(actions.slice(0, 2))
    expect(sameAccountData(input, output)).toBe(true)
  })

  it('keeps both distinct journals and refuses competing records from the same week', () => {
    const a = saved({ first: { actions: [{ type: 'apply' }] } }, 'first')
    const b = saved({ second: { actions: [{ type: 'check-in' }] } }, 'second')
    const result = mergeGuestData(a, b)
    expect(Object.keys(JSON.parse(result!['runflex.workspace']!).sessions)).toEqual(['first', 'second'])
    expect(mergeGuestData(a, saved({ first: { actions: [{ type: 'dismiss' }] } }, 'first'))).toBeNull()
  })
})
