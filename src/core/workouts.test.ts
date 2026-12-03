import { describe, expect, it } from 'vitest'
import { blockOf, bufferSplit, isHard, structureOf } from './workouts'

const at = (iso: string) => Date.parse(iso)

describe('isHard', () => {
  it('counts long runs, tempo sessions and intervals as hard', () => {
    expect(['long', 'tempo', 'intervals'].map((t) => isHard(t as never))).toEqual([true, true, true])
    expect(['easy', 'recovery'].map((t) => isHard(t as never))).toEqual([false, false])
  })
})

describe('bufferSplit', () => {
  it('puts a third of the buffer before the run and the rest after', () => {
    expect(bufferSplit(15)).toEqual({ prepMin: 5, cleanupMin: 10 })
    expect(bufferSplit(30)).toEqual({ prepMin: 10, cleanupMin: 20 })
  })

  it('handles no buffer', () => {
    expect(bufferSplit(0)).toEqual({ prepMin: 0, cleanupMin: 0 })
  })
})

describe('blockOf', () => {
  it('fits a 25-minute run and a 15-minute buffer into exactly 40 minutes', () => {
    const block = blockOf(at('2026-12-12T14:25:00+09:00'), 25, { bufferMin: 15 })
    expect(block).toEqual({ start: at('2026-12-12T14:20:00+09:00'), end: at('2026-12-12T15:00:00+09:00') })
  })
})

describe('structureOf', () => {
  const total = (type: Parameters<typeof structureOf>[0], d: number) =>
    structureOf(type, d).reduce((sum, s) => sum + s.minutes, 0)

  it('always adds up to the workout duration', () => {
    for (const type of ['easy', 'recovery', 'long', 'tempo', 'intervals'] as const) {
      for (const d of [20, 25, 30, 40, 45, 60, 100]) {
        expect(total(type, d), `${type} ${d}`).toBe(d)
      }
    }
  })

  it('wraps a tempo block in a warm-up and a cool-down', () => {
    expect(structureOf('tempo', 45).map((s) => [s.kind, s.minutes, s.effort])).toEqual([
      ['warmup', 10, 'easy'],
      ['main', 25, 'comfortably-hard'],
      ['cooldown', 10, 'easy'],
    ])
  })

  it('builds interval repeats of two minutes hard and two minutes easy', () => {
    const steps = structureOf('intervals', 45)
    expect(steps[1]).toMatchObject({ kind: 'repeats', minutes: 24, reps: { count: 6, hardMin: 2, easyMin: 2 } })
    expect(steps[2]).toMatchObject({ kind: 'cooldown', minutes: 11 })
  })

  it('keeps an easy run as one easy block', () => {
    expect(structureOf('easy', 25)).toEqual([{ kind: 'main', minutes: 25, effort: 'easy' }])
  })
})
