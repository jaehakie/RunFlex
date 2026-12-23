import { describe, expect, it } from 'vitest'
import { shouldEase, weatherAdvice, type Weather } from './weatherAdvice'

const mild: Weather = { temperature: 14, rain: 10, gusts: 12, thunderstorm: false }

describe('weather advice for a run', () => {
  it('says nothing about a mild, dry and calm forecast', () => {
    expect(weatherAdvice(mild)).toEqual([])
  })

  it('puts the most serious advice first', () => {
    expect(weatherAdvice({ ...mild, rain: 90, gusts: 38, thunderstorm: true }).map((item) => item.code)).toEqual(['thunderstorm', 'wind'])
    expect(weatherAdvice({ ...mild, temperature: -10, feelsLike: -16, snowDepthCm: 30 })).toEqual([
      { code: 'ice', level: 'ease' }, { code: 'cold-high', level: 'ease' },
    ])
  })

  it('uses the feels-like temperature when the forecast has one', () => {
    expect(weatherAdvice({ ...mild, temperature: 25, feelsLike: 28 })).toEqual([{ code: 'heat', level: 'note' }])
    expect(weatherAdvice({ ...mild, temperature: 31, feelsLike: 34 })).toEqual([{ code: 'heat-high', level: 'ease' }])
    expect(weatherAdvice({ ...mild, temperature: -6 })).toEqual([{ code: 'cold', level: 'note' }])
  })

  it('treats old snow on a thawed day as clear and fresh snowfall as slippery', () => {
    expect(weatherAdvice({ ...mild, temperature: 6, snowDepthCm: 3 })).toEqual([])
    expect(weatherAdvice({ ...mild, temperature: 2, snow: true })).toEqual([{ code: 'ice', level: 'ease' }])
  })

  it('eases only tempo and interval sessions, and only for weather that calls for it', () => {
    const icy = { ...mild, temperature: -3, snow: true }
    expect(shouldEase(icy, 'tempo')).toBe(true)
    expect(shouldEase(icy, 'intervals')).toBe(true)
    expect(shouldEase(icy, 'long')).toBe(false)
    expect(shouldEase(icy, 'easy')).toBe(false)
    expect(shouldEase({ ...mild, rain: 90 }, 'tempo')).toBe(false)
    expect(shouldEase(null, 'tempo')).toBe(false)
  })
})
