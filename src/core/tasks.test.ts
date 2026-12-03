import { describe, expect, it } from 'vitest'
import { taskStatus } from './tasks'
import { SAT, workout } from './testkit'
import type { PrepTask } from './types'

const fueling: PrepTask = { id: 'fueling', kind: 'fueling-rehearsal', workoutId: 'long', minDurationMin: 90 }

describe('taskStatus', () => {
  it('is scheduled while its long run is planned and long enough', () => {
    expect(taskStatus(fueling, [workout('long', 'long', SAT, '15:30', 100)])).toBe('scheduled')
  })

  it('is open when the long run was dropped', () => {
    const dropped = workout('long', 'long', SAT, '15:30', 100, { status: 'dropped', start: null, dayId: null })
    expect(taskStatus(fueling, [dropped])).toBe('open')
  })

  it('is open when the long run was shortened below what the task needs', () => {
    expect(taskStatus(fueling, [workout('long', 'long', SAT, '15:30', 75)])).toBe('open')
  })

  it('waits for an outcome once the long run is completed', () => {
    expect(taskStatus(fueling, [workout('long', 'long', SAT, '15:30', 100, { status: 'completed' })])).toBe('ran')
  })

  it('is open when its workout is missing from the plan', () => {
    expect(taskStatus(fueling, [])).toBe('open')
  })
})
