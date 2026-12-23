import { addDays } from './time'
import type { Availability, LocalWindow } from './types'

const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value

function isWindows(value: unknown): value is LocalWindow[] {
  return Array.isArray(value) && value.length <= 8 && value.every((item: LocalWindow) => item &&
    Number.isInteger(item.startMin) && Number.isInteger(item.endMin) && item.startMin >= 0 && item.startMin < item.endMin && item.endMin <= 1440)
}

export function isAvailability(value: unknown): value is Availability {
  if (!value || typeof value !== 'object') return false
  const { weekdays, exceptions } = value as Availability
  return Boolean(weekdays && typeof weekdays === 'object' && !Array.isArray(weekdays) &&
    Object.entries(weekdays).every(([day, windows]) => /^[0-6]$/.test(day) && isWindows(windows)) &&
    Array.isArray(exceptions) && exceptions.length <= 16 && exceptions.every((item) => item &&
      isDate(item.from) && isDate(item.to) && item.from <= item.to && isWindows(item.windows)))
}
