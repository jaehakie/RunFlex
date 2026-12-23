import { isRaceGoal } from '../core/checkIn'
import { parseHM } from '../core/time'
import type { RaceGoal } from '../core/types'

export const packingItems = ['bib', 'gear', 'fuel'] as const
export type PackingItem = typeof packingItems[number]
export const RACE_NOTE_MAX = 500

export interface RaceDayRecord {
  race: RaceGoal
  start: string
  zone: string
  transport: string
  packed: PackingItem[]
  fuel: string
  fuelEvidence?: { scenarioId: string; workoutId: string }
  finish: string
  reflection: string
}

export function validRaceDay(value: unknown): value is RaceDayRecord {
  if (!value || typeof value !== 'object') return false
  const entry = value as RaceDayRecord
  if (!isRaceGoal(entry.race) || entry.race.goal !== 'finish' || typeof entry.start !== 'string' ||
      (entry.start !== '' && !Number.isFinite(parseHM(entry.start))) || !Array.isArray(entry.packed) ||
      entry.packed.length > packingItems.length || !entry.packed.every((item) => packingItems.includes(item)) ||
      typeof entry.zone !== 'string' || !entry.zone || entry.zone.length > 80) return false
  try { new Intl.DateTimeFormat('en', { timeZone: entry.zone }) } catch { return false }
  if (entry.fuelEvidence !== undefined && (!entry.fuelEvidence ||
    ![entry.fuelEvidence.scenarioId, entry.fuelEvidence.workoutId].every((part) => typeof part === 'string' && part.length > 0 && part.length <= 160))) return false
  return [entry.transport, entry.fuel, entry.reflection].every((note) => typeof note === 'string' && note.length <= RACE_NOTE_MAX) &&
    typeof entry.finish === 'string' && entry.finish.length <= 80
}
